/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "http://localhost:9004"}
 */
import { act,renderHook,waitFor } from "@testing-library/react";
import {ccc} from "@ckb-ccc/connector-react";
import {CampaignData,ConnectedTypeID,ProtocolData,TransactionRecipe,UserData} from "ssri-ckboost/types";
import {useContributorSubmit} from "../contributor-hooks";
import {refreshContributorFacts} from "../contributor-data";
import {deletionKey,readDeletion,type ContributorDeleteInput} from "../contributor-delete";
import {rewardQaFixture,h,CKB} from "./reward-qa.fixture";

let mockSigner: ccc.Signer, mockRuntime: ReturnType<typeof rewardQaFixture>["runtime"];
const mockExecutor=jest.fn(), mockPublish=jest.fn(), mockWriter=jest.fn();
jest.mock("@ckb-ccc/connector-react",()=>({
  ...jest.requireActual("@ckb-ccc/core"),
  ccc:{...jest.requireActual("@ckb-ccc/core"),useSigner:()=>mockSigner,
    ClientPublicTestnet:class {constructor(options:unknown){return mockWriter(options);}}},
  ssri:{ExecutorJsonRpc:class{runScript(...args:unknown[]){return mockExecutor(...args);}}},
}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/providers/protocol-provider",()=>({useProtocol:jest.fn()}));
jest.mock("@/lib/providers/nostr-provider",()=>({useNostr:jest.fn(),DEFAULT_NOSTR_RELAYS:[]}));
jest.mock("@/lib/providers/pending-transaction-provider",()=>({usePendingTransactions:()=>({confirmationTarget:2})}));
jest.mock("@/lib/nostr/browser-fetch",()=>({fetchNeventWithCache:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/user-cells",()=>({}));
jest.mock("@/lib/services/user-service",()=>({}));
jest.mock("@/lib/utils/campaign-utils",()=>({}));
jest.mock("@/lib/utils/endorser-resolver",()=>({}));
jest.mock("../contributor-stats",()=>({loadContributorStats:jest.fn()}));
jest.mock("@/hooks/use-nostr-storage",()=>({useNostrStorage:()=>({storeSubmission:{mutateAsync:mockPublish}})}));
jest.mock("../contributor-data",()=>({...jest.requireActual("../contributor-data"),refreshContributorFacts:jest.fn()}));
jest.mock("@/lib/pending-transactions",()=>({registerPendingTransaction:jest.fn()}));
jest.mock("../../../../packages/ssri-ckboost/dist",()=>({
  ckboost:jest.requireActual("../../../../packages/ssri-ckboost/src/user"),
  createScopedLogger:()=>({info:jest.fn(),log:jest.fn(),warn:jest.fn(),error:jest.fn()}),
}));

function setup() {
  const f=rewardQaFixture(), {actor,client,signer,campaignId,protocolCell,campaignCell}=f;
  mockSigner=signer;
  mockWriter.mockReturnValue({sendTransactionNoCache:f.rawSend});
  Object.assign(client,{sendTransactionNoCache:jest.fn(()=>{throw Error("Shared RPC can resend over fallback transports");})});
  mockRuntime={...f.runtime,schema:"ckboost-isolated-testnet-runtime/v6",revisionHash:"0x0673ed0f54bb51f7f2a0d711e30206707d2d657eabb549d23618972fa00963f7"};
  const code=mockRuntime.current.testnet.ckboostUserType!,userTypeId=h(444);
  code.dataHash=ccc.hashCkb("0xab");code.contractSize=1;
  const executable=ccc.Cell.from({outPoint:{txHash:code.transactionHash,index:code.index},
    cellOutput:{capacity:1000n*CKB,lock:actor,type:code.typeScript},outputData:"0xab"});
  const protocol=ProtocolData.decode(protocolCell.outputData);
  protocol.campaigns_approved=[campaignId];
  protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(protocol));
  const campaign={...CampaignData.decode(campaignCell.outputData),cell:campaignCell,typeId:campaignId,startDate:new Date(100000).toISOString(),endDate:new Date(2_000_000_000_000).toISOString()} as unknown as ContributorDeleteInput["campaign"];
  const record={campaign_type_id:campaignId,quest_id:1,submission_timestamp:1700000000,submission_content:"nevent1-target"};
  const data={verification_data:{telegram_personal_chat_id:123,identity_verification_data:[]},total_points_earned:7,last_activity_timestamp:1700000000,
    submission_records:[{...record,quest_id:2},record,{...record,campaign_type_id:h(555)}],profile_data:["0x0102"],last_bonus_streak_at:13};
  const userType={codeHash:code.typeHash,hashType:"type" as const,args:ConnectedTypeID.encode({type_id:userTypeId,connected_key:mockRuntime.protocol.typeHash})};
  const parent=ccc.Transaction.from({outputs:[{lock:actor,type:userType,capacity:1300n*CKB}],outputsData:[ccc.hexFrom(UserData.encode(data))]});
  const userCell=ccc.Cell.from({outPoint:{txHash:parent.hash(),index:0},cellOutput:parent.outputs[0],outputData:parent.outputsData[0]});
  f.lives.set(f.point(userCell.outPoint),userCell);
  f.lives.set(f.point(executable.outPoint),executable);
  const identity={signer,protocolHash:mockRuntime.protocol.typeHash,lockHash:actor.hash(),userTypeId,userCell,user:UserData.decode(userCell.outputData)} as ContributorDeleteInput["identity"];
  const input={campaign,identity,quest:campaign.quests[0]};
  const facts={campaign,identity,protocolCell,protocol,eligibility:{eligible:true,missingVerifications:[]}};
  jest.mocked(refreshContributorFacts).mockResolvedValue(facts);
  const transactions=new Map<string,ccc.Transaction>([[parent.hash(),parent]]);
  const tip={number:15n};
  const wait=jest.fn(async()=>({status:"committed"}));
  Object.assign(client,{
    url:"https://testnet.ckbapp.dev/",getFeeRate:async()=>1000n,
    getKnownScript:async()=>({codeHash:h(899),hashType:"type",cellDeps:[]}),getCellDeps:async()=>[],
    getCell:async(point:ccc.OutPointLike)=>f.lives.get(f.point(point)),
    estimateCycles:jest.fn(async()=>500n),waitTransaction:wait,
    getTransactionNoCache:async(hash:ccc.Hex)=>transactions.has(hash)?{transaction:transactions.get(hash),blockNumber:10n,blockHash:h(10),status:"committed"}:undefined,
    getHeaderByNumberNoCache:async()=>({hash:h(10),number:10n}),getTipHeader:async()=>tip,
  });
  const key=deletionKey(input)!;
  // Real SDK serialization, recipe decoding, CCC fee completion and change
  // calculation. Only emulate the VM, node and wallet boundaries offline.
  mockExecutor.mockImplementation(async(_code,method,[,outputData])=>{
    const recipe=TransactionRecipe.encode({method_path:ccc.hexFrom(ccc.bytesFrom(method,"utf8")),
      arguments:[{arg_type:2,data:ccc.numToBytes(0,4)}],cell_deps:null,header_deps:null});
    const tx=ccc.Transaction.from({inputs:[{previousOutput:userCell.outPoint}],
      outputs:[{lock:actor,type:userType,capacity:0n}],outputsData:[outputData],
      witnesses:[ccc.hexFrom(ccc.WitnessArgs.from({outputType:recipe}).toBytes())]});
    return {map:(convert:(raw:ccc.Hex)=>ccc.Transaction)=>({res:convert(ccc.hexFrom(tx.toBytes()))})};
  });
  f.prepare.mockImplementation(async tx=>{
    const w=ccc.WitnessArgs.fromBytes(tx.witnesses[0]);w.lock=ccc.hexFrom(new Uint8Array(65));
    tx.witnesses[0]=ccc.hexFrom(w.toBytes());
    return tx;
  });
  f.signOnly.mockImplementation(async tx=>{
    const w=ccc.WitnessArgs.fromBytes(tx.witnesses[0]);w.lock=ccc.hexFrom(new Uint8Array(65).fill(5));
    tx.witnesses[0]=ccc.hexFrom(w.toBytes());
    return tx;
  });
  const commit=async(tx:ccc.TransactionLike)=>{
    const actual=ccc.Transaction.from(tx);
    expect(readDeletion(key)).toMatchObject({txHash:actual.hash(),confirmed:false});
    transactions.set(actual.hash(),actual);return actual.hash();
  };
  f.rawSend.mockImplementation(commit);
  const confirmed=jest.fn();
  const render=()=>renderHook(()=>useContributorSubmit(confirmed,input));
  return {...f,input,identity,facts,key,transactions,commit,tip,render,confirmed,wait,userCell};
}
beforeEach(()=>{Object.defineProperty(navigator,"locks",{configurable:true,value:{request:(_key:unknown,_options:unknown,run:(lock:object)=>unknown)=>run({})}});jest.clearAllMocks();localStorage.clear();jest.spyOn(Date,"now").mockReturnValue(1_800_000_000_000);});
afterEach(()=>jest.restoreAllMocks());

function setQaOrigin(origin:string,mode:"development"|"production") {
  const {hostname,host,port,protocol}=new URL(origin);
  jest.spyOn(window,"location","get").mockReturnValue({...window.location,origin,hostname,host,port,protocol});
  jest.replaceProperty(process,"env",{...process.env,NODE_ENV:mode,NEXT_PUBLIC_CKBOOST_ISOLATED_QA:"1"});
}

it.each([
  ["http://localhost:9014","production"],
  ["http://127.0.0.1:9014","production"],
  ["http://localhost:9005","development"],
  ["http://127.0.0.1:19014","development"],
  ["http://localhost.example:9014","development"],
  ["https://localhost:9014","development"],
  ["http://[::1]:9014","development"],
] as const)("blocks deletion on %s in %s before starting a wallet action",async(origin,mode)=>{
  setQaOrigin(origin,mode);
  const f=setup(),{result}=f.render();
  expect(deletionKey(f.input)).toBeNull();
  expect(result.current.deleteEnabled).toBe(false);
  await act(async()=>result.current.deleteSubmission(f.input));
  expect(mockExecutor).not.toHaveBeenCalled();
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

it("still requires the reviewed independent Testnet executor on the development preview",()=>{
  setQaOrigin("http://localhost:9014","development");
  const f=setup();
  expect(deletionKey(f.input)).toBeTruthy();
  mockRuntime={...mockRuntime,executorUrl:"http://127.0.0.1:9090/"};
  expect(deletionKey(f.input)).toBeNull();
  expect(mockExecutor).not.toHaveBeenCalled();
});

it("deletes only the matching pending record, retains all other fields and returns storage to the owner",async()=>{
  const f=setup(), {result}=f.render();
  expect(result.current.deleteEnabled).toBe(true);
  await act(async()=>result.current.deleteSubmission(f.input));
  expect(result.current.transaction).toMatchObject({stage:"confirmed",operation:"delete",questId:1});
  expect(f.confirmed).toHaveBeenCalledTimes(1);expect(mockPublish).not.toHaveBeenCalled();
  expect(f.rawSend).toHaveBeenCalledTimes(1);expect(f.signOnly).toHaveBeenCalledTimes(1);
  expect(mockWriter).toHaveBeenCalledWith({url:mockRuntime.rpcUrl,fallbacks:[],timeout:12000});
  expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();
  const tx=ccc.Transaction.from(f.rawSend.mock.calls[0][0]);
  const user=f.identity.user!;
  expect(UserData.decode(tx.outputsData[0])).toEqual({...user,last_activity_timestamp:BigInt(Date.now()),
    submission_records:[user.submission_records[0],user.submission_records[2]]});
  expect(tx.inputs).toHaveLength(1);expect(tx.outputs).toHaveLength(2);
  expect(tx.outputs[1].lock.eq(f.actor)).toBe(true);
  expect(tx.cellDeps.some(dep=>dep.outPoint.eq(f.campaignCell.outPoint))).toBe(true);
  expect(localStorage.getItem(f.key)).not.toContain("nevent");
  act(()=>result.current.dismiss());
  expect(readDeletion(f.key)).toBeNull();
});

it.each(["foreign wallet","shared profile","mainnet","wrong RPC","other protocol","other UserType"])("hides deletion for %s",async mode=>{
  const f=setup();
  if(mode==="foreign wallet")mockSigner={...f.signer} as ccc.Signer;
  if(mode==="shared profile")mockRuntime.profileHash=h(42);
  if(mode==="mainnet")Object.assign(f.client,{addressPrefix:"ckb"});
  if(mode==="wrong RPC")Object.assign(f.client,{url:"https://testnet.ckb.dev.other.invalid"});
  if(mode==="other protocol")f.identity.protocolHash=h(800);
  if(mode==="other UserType")f.identity.userTypeId=h(801);
  const {result}=f.render();
  expect(result.current.deleteEnabled).toBe(false);
  await act(async()=>result.current.deleteSubmission(f.input));
  expect(mockExecutor).not.toHaveBeenCalled();expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});

it.each(["ineligible","accepted","deadline","quest deadline","unapproved","concluded","replaced","edited","duplicate","missing","spent","wrong owner","code changed"])("fails closed before signing if %s",async mode=>{
  const f=setup();
  if(mode==="ineligible")f.facts.eligibility.eligible=false;
  if(mode==="unapproved"){
    f.facts.protocol.campaigns_approved=[];
    f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(f.facts.protocol));
  }
  if(mode==="accepted" || mode==="deadline" || mode==="quest deadline" || mode==="concluded") {
    const data=CampaignData.decode(f.campaignCell.outputData);
    if(mode==="accepted")data.quests[0].accepted_submission_user_type_ids.push(f.identity.userTypeId!);
    if(mode==="deadline")data.ending_time=1_800_000_000n;
    if(mode==="quest deadline")data.quests[0].completion_deadline=1_800_000_000n;
    if(mode==="concluded")data.status=5;
    f.campaignCell.outputData=ccc.hexFrom(CampaignData.encode(data));
  }
  if(mode==="replaced" || mode==="edited"){
    const replacement=f.userCell.clone();
    const user=UserData.decode(replacement.outputData);
    if(mode==="replaced")replacement.outPoint.txHash=h(345);
    else user.submission_records[1].submission_content="replacement";
    replacement.outputData=ccc.hexFrom(UserData.encode(user));
    f.facts.identity={...f.identity,userCell:replacement,user};
  }
  if(mode==="duplicate" || mode==="missing"){
    const records=f.identity.user!.submission_records;
    if(mode==="duplicate")records.push({...records[1],submission_timestamp:5n});
    else records.splice(1,1);
    f.userCell.outputData=ccc.hexFrom(UserData.encode(f.identity.user!));
  }
  if(mode==="spent")f.lives.delete(f.point(f.userCell.outPoint));
  if(mode==="wrong owner")f.signer.getRecommendedAddressObj=jest.fn(async()=>ccc.Address.fromScript({...f.actor,args:h(3)},f.client));
  if(mode==="code changed")mockRuntime.current.testnet.ckboostUserType!.dataHash=h(900);
  const {result}=f.render();
  await act(async()=>result.current.deleteSubmission(f.input));
  expect(result.current.transaction).toMatchObject({operation:"delete",stage:"error"});
  expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();expect(readDeletion(f.key)).toBeNull();
});

it.each(["storage","lock","approval","recipient","extra input","other submission","fee","removed dependency"])("rechecks the prepared transaction and permissions before signing (%s)",async mode=>{
  const f=setup(),{result}=f.render();
  if(mode==="storage")jest.spyOn(Storage.prototype,"setItem").mockImplementation(()=>{throw Error("Quota");});
  if(mode==="lock")Object.defineProperty(navigator,"locks",{configurable:true,value:{request:(_key:unknown,_options:unknown,run:(lock:null)=>unknown)=>run(null)}});
  const prepare=f.prepare.getMockImplementation()!;
  f.prepare.mockImplementation(async tx=>{
    const value=await prepare(tx);
    if(mode==="approval")f.facts.eligibility.eligible=false;
    if(mode==="recipient")value.outputs[0].lock.args=h(777);
    if(mode==="extra input" && value.inputs.length===1)value.inputs.push(value.inputs[0].clone());
    if(mode==="other submission"){
      const user=UserData.decode(value.outputsData[0]);
      user.submission_records.shift();
      value.outputsData[0]=ccc.hexFrom(UserData.encode(user));
    }
    if(mode==="removed dependency")value.cellDeps=value.cellDeps.filter(d=>!d.outPoint.eq(f.campaignCell.outPoint));
    return value;
  });
  if(mode==="fee")Object.assign(f.client,{getFeeRate:async()=>1_000_000n});
  await act(async()=>result.current.deleteSubmission(f.input));
  expect(result.current.transaction?.stage).toBe("error");expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();expect(readDeletion(f.key)).toBeNull();
});

it.each(["declined","permission","campaign","timestamp","storage","profile","body","no signature","cycles","network"])("never submits when %s changes during signing",async mode=>{
  const f=setup(),{result}=f.render();
  const sign=f.signOnly.getMockImplementation()!;
  f.signOnly.mockImplementation(async tx=>{
    if(mode==="declined")throw Error("Wallet cancelled");
    if(mode==="permission")f.facts.eligibility.eligible=false;
    if(mode==="campaign")f.lives.delete(f.point(f.campaignCell.outPoint));
    if(mode==="timestamp")jest.spyOn(Date,"now").mockReturnValue(2_000_000_000_000);
    if(mode==="storage")jest.spyOn(Storage.prototype,"setItem").mockImplementation(()=>{throw Error("Quota");});
    if(mode==="profile")f.identity.user!.submission_records[0].submission_content="edited another response";
    if(mode==="body")tx.outputs[0].capacity--;
    if(mode==="no signature")return tx;
    if(mode==="cycles")jest.mocked(f.client.estimateCycles).mockRejectedValue(new Error("Cannot verify"));
    if(mode==="network")Object.assign(f.signer,{client:{...f.client,addressPrefix:"ckb"}});
    return sign(tx);
  });
  await act(async()=>result.current.deleteSubmission(f.input));
  expect(result.current.transaction).toMatchObject({stage:"error",operation:"delete"});
  expect(f.signOnly).toHaveBeenCalledTimes(1);expect(f.rawSend).not.toHaveBeenCalled();
  expect(readDeletion(f.key)).toBeNull();expect(mockPublish).not.toHaveBeenCalled();
});

it.each([
  ["http://localhost:9004","production"],
  ["http://127.0.0.1:9004","production"],
  ["http://localhost:9014","development"],
  ["http://127.0.0.1:9014","development"],
] as const)("recovers a lost broadcast response on %s in %s across reload and checks only the saved hash",async(origin,mode)=>{
  setQaOrigin(origin,mode);
  const f=setup(),first=f.render();
  expect(first.result.current.deleteEnabled).toBe(true);
  f.rawSend.mockImplementation(async tx=>{await f.commit(tx);throw Error("Lost response");});
  f.tip.number=14n;
  await act(async()=>{await Promise.all([first.result.current.deleteSubmission(f.input),first.result.current.deleteSubmission(f.input)]);});
  const saved=readDeletion(f.key)!;
  expect(saved).toMatchObject({confirmed:false,questId:1});
  expect(first.result.current.transaction).toMatchObject({stage:"error",txHash:saved.txHash});
  first.unmount();
  const second=f.render();
  await waitFor(()=>expect(second.result.current.transaction).toMatchObject({stage:"submitted",txHash:saved.txHash}));
  expect(f.confirmed).not.toHaveBeenCalled();
  await act(async()=>second.result.current.deleteSubmission(f.input));
  await act(async()=>second.result.current.submit({...f.input,editing:false,name:"",responses:{}}));
  f.tip.number=15n;
  await act(async()=>second.result.current.retry());
  expect(second.result.current.transaction).toMatchObject({stage:"confirmed",txHash:saved.txHash});
  second.unmount();
  const third=f.render();
  await waitFor(()=>expect(third.result.current.transaction).toMatchObject({stage:"confirmed",txHash:saved.txHash}));
  expect(f.confirmed).toHaveBeenCalledTimes(1);expect(mockPublish).not.toHaveBeenCalled();
  expect(mockExecutor).toHaveBeenCalledTimes(1);expect(f.signOnly).toHaveBeenCalledTimes(1);expect(f.rawSend).toHaveBeenCalledTimes(1);
  act(()=>third.result.current.dismiss());
  expect(readDeletion(f.key)).toBeNull();
});

it.each(["before signing","after signing","late success"] as const)("bounds deletion reads without repeating wallet or write actions (%s)",async mode=>{
  const f=setup(),{result}=f.render();
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const facts=jest.mocked(refreshContributorFacts);
  if(mode==="before signing") facts.mockImplementationOnce(async()=>{await gate;return f.facts;});
  else {
    const cycles=jest.mocked(f.client.estimateCycles);
    cycles.mockImplementationOnce(async()=>{await gate;return 500n;});
    if(mode==="after signing") cycles.mockImplementationOnce(async()=>{await gate;return 500n;});
  }
  jest.useFakeTimers({doNotFake:["Date"]});
  try {
    await act(async()=>{void result.current.deleteSubmission(f.input);await jest.advanceTimersByTimeAsync(1);});
    if(mode!=="before signing")expect(result.current.transaction).toMatchObject({stage:"signing",signatureReceived:true});
    await act(async()=>{await jest.advanceTimersByTimeAsync(40_001);});
    const sent=mode==="late success";
    if(sent) expect(result.current.transaction?.stage).toBe("confirmed");
    else {
      expect(result.current.transaction).toMatchObject({stage:"error",error:expect.stringMatching(
        mode==="before signing"?/deletion.*timed out.*nothing was signed/i:/signed deletion.*timed out.*nothing was sent/i)});
      expect(readDeletion(f.key)).toBeNull();
    }
    await act(async()=>{release();await jest.advanceTimersByTimeAsync(1);});
    expect(f.signOnly).toHaveBeenCalledTimes(mode==="before signing"?0:1);
    expect(f.rawSend).toHaveBeenCalledTimes(sent?1:0);
    expect(f.confirmed).toHaveBeenCalledTimes(sent?1:0);
    expect(f.client.estimateCycles).toHaveBeenCalledTimes(mode==="before signing"?0:2);
  } finally {release();jest.useRealTimers();}
});

it("unblocks a stalled deletion lookup and ignores its late success without a second send",async()=>{
  const f=setup(),{result}=f.render();
  f.rawSend.mockImplementation(async tx=>{await f.commit(tx);throw Error("Lost response");});
  await act(async()=>result.current.deleteSubmission(f.input));
  const saved=readDeletion(f.key)!;
  const read=f.client.getTransactionNoCache.bind(f.client);
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const stalled=jest.fn(async(id:ccc.Hex)=>{await gate;return read(id);});
  Object.assign(f.client,{getTransactionNoCache:stalled});
  jest.useFakeTimers({doNotFake:["Date"]});
  try {
    await act(async()=>{void result.current.retry();await jest.advanceTimersByTimeAsync(20_001);});
    expect(result.current.transaction).toMatchObject({stage:"error",txHash:saved.txHash,error:expect.stringMatching(/confirmation.*timed out/i)});
    expect(stalled).toHaveBeenCalledWith(saved.txHash);
    await act(async()=>{release();await jest.advanceTimersByTimeAsync(1);});
    expect(readDeletion(f.key)).toEqual(saved);
    expect(f.confirmed).not.toHaveBeenCalled();
    await act(async()=>result.current.retry());
    expect(result.current.transaction).toMatchObject({stage:"confirmed",txHash:saved.txHash});
    expect(f.confirmed).toHaveBeenCalledTimes(1);
    expect(f.rawSend).toHaveBeenCalledTimes(1);
    expect(f.signOnly).toHaveBeenCalledTimes(1);
  } finally {release();jest.useRealTimers();}
});

it.each(["unknown","pending","confirmed"])("does not display stale %s results after another tab replaces a deletion",async mode=>{
  const f=setup(),{result}=f.render();
  await act(async()=>result.current.deleteSubmission(f.input));
  const saved=readDeletion(f.key)!;
  const next={...saved,txHash:h(144),confirmed:false};
  const read=f.client.getTransactionNoCache.bind(f.client);
  Object.assign(f.client,{getTransactionNoCache:async(id:ccc.Hex)=>{
    localStorage.setItem(f.key,JSON.stringify(next));
    if(mode==="unknown")return undefined;
    if(mode==="pending")return {status:"pending"};
    return read(id);
  }});
  await act(async()=>result.current.retry());
  expect(result.current.transaction).toMatchObject({stage:"error",txHash:saved.txHash,error:expect.stringMatching(/receipt changed/i)});
  expect(readDeletion(f.key)).toEqual(next);
  expect(f.rawSend).toHaveBeenCalledTimes(1);
});

it.each(["not found","rejected","witness changed","reorg","parent missing"])("retains a receipt without confirming or resending for %s",async mode=>{
  const f=setup(),{result}=f.render();
  f.wait.mockRejectedValueOnce(Error("Timeout"));
  await act(async()=>result.current.deleteSubmission(f.input));
  const saved=readDeletion(f.key)!;
  if(mode==="not found")f.transactions.delete(saved.txHash);
  if(mode==="rejected")Object.assign(f.client,{getTransactionNoCache:async()=>({status:"rejected"})});
  if(mode==="witness changed")f.transactions.get(saved.txHash)!.witnesses[0]="0x";
  if(mode==="reorg")Object.assign(f.client,{getHeaderByNumberNoCache:async()=>({hash:h(998)})});
  if(mode==="parent missing")f.transactions.delete(f.userCell.outPoint.txHash);
  await act(async()=>result.current.retry());
  expect(result.current.transaction).toMatchObject({stage:mode==="not found"?"submitted":"error",txHash:saved.txHash});
  expect(result.current.transaction?.message).toContain("Submissions, edits and deletions for this campaign are paused");
  expect(readDeletion(f.key)?.confirmed).toBe(false);
  expect(f.confirmed).not.toHaveBeenCalled();expect(f.rawSend).toHaveBeenCalledTimes(1);expect(f.signOnly).toHaveBeenCalledTimes(1);
});

it("can start a new response after verification, even if a reload temporarily clears the contributor",async()=>{
  const f=setup();
  let active:ContributorDeleteInput|null=f.input;
  const {result,rerender}=renderHook(()=>useContributorSubmit(f.confirmed,active ?? {campaign:null,identity:null}));
  await act(async()=>result.current.deleteSubmission(f.input));
  const saved=readDeletion(f.key)!;
  const tx=f.transactions.get(saved.txHash)!;
  const userCell=ccc.Cell.from({outPoint:{txHash:saved.txHash,index:0},cellOutput:tx.outputs[0],outputData:tx.outputsData[0]});
  const identity={...f.identity,userCell,user:UserData.decode(userCell.outputData)};
  active=null;rerender();
  f.facts.identity=identity;
  active={...f.input,identity};rerender();
  await waitFor(()=>expect(result.current.transaction?.stage).toBe("confirmed"));
  const next={...active,editing:false,name:"",responses:{0:"new response"}};
  mockPublish.mockRejectedValueOnce(new Error("New response needs a relay"));
  await act(async()=>result.current.submit(next));
  expect(result.current.transaction?.operation).toBeUndefined();
  expect(mockPublish).toHaveBeenCalledTimes(1);expect(readDeletion(f.key)).toBeNull();
  expect(localStorage.getItem(f.key+":confirmed:"+saved.txHash)).toBe(JSON.stringify(saved));
  // A stale receipt arriving from another tab must not replace the new action.
  localStorage.setItem(f.key,JSON.stringify(saved));
  active=null;rerender();active={...f.input,identity};rerender();
  expect(result.current.transaction?.operation).toBeUndefined();
  expect(result.current.transaction?.error).toMatch(/needs a relay/);
  expect(f.confirmed).toHaveBeenCalledTimes(1);expect(f.signOnly).toHaveBeenCalledTimes(1);
});

it("aborts an open wallet action across an account switch, even when switching back",async()=>{
  const f=setup(),{result,rerender}=f.render();
  let finish!:(value:ccc.Transaction)=>void;
  const pending=new Promise<ccc.Transaction>(resolve=>{finish=resolve;});
  const sign=f.signOnly.getMockImplementation()!;
  f.signOnly.mockImplementation(()=>pending);
  let operation!:Promise<void>;
  act(()=>{operation=result.current.deleteSubmission(f.input);});
  await waitFor(()=>expect(f.signOnly).toHaveBeenCalledTimes(1));
  mockSigner={...f.signer} as ccc.Signer;rerender();
  mockSigner=f.signer;rerender();
  await act(async()=>{finish(await sign(f.signOnly.mock.calls[0][0]));await operation;});
  expect(f.rawSend).not.toHaveBeenCalled();expect(readDeletion(f.key)).toBeNull();
});

it.each(["foreign hash","wrong quest","switched and reorg","switched and timeout","recheck failed"])("does not archive an unverified local success flag (%s)",async mode=>{
  const f=setup(),{result,rerender}=f.render();
  await act(async()=>result.current.deleteSubmission(f.input));
  const saved=readDeletion(f.key)!;
  expect(saved.confirmed).toBe(true);
  if(mode==="foreign hash")localStorage.setItem(f.key,JSON.stringify({...saved,txHash:h(992)}));
  if(mode==="wrong quest")localStorage.setItem(f.key,JSON.stringify({...saved,questId:23}));
  if(mode.startsWith("switched")){
    mockSigner={...f.signer} as ccc.Signer;rerender();
    if(mode==="switched and reorg")Object.assign(f.client,{getHeaderByNumberNoCache:async()=>({hash:h(991)})});
    else Object.assign(f.client,{getTransactionNoCache:async()=>{throw Error("Read timeout");}});
    mockSigner=f.signer;rerender();
    await waitFor(()=>expect(result.current.transaction?.stage).toBe("error"));
  }
  if(mode==="recheck failed"){
    f.transactions.delete(saved.txHash);
    await act(async()=>result.current.retry());
    expect(result.current.transaction?.stage).toBe("submitted");
  }
  await act(async()=>result.current.deleteSubmission(f.input));
  expect(result.current.transaction?.stage).not.toBe("confirmed");
  expect(readDeletion(f.key)).not.toBeNull();
  expect(localStorage.getItem(f.key+":confirmed:"+saved.txHash)).toBeNull();
  expect(f.signOnly).toHaveBeenCalledTimes(1);expect(f.rawSend).toHaveBeenCalledTimes(1);
});

it("does not commit a recovered deletion across a silent account change on the same signer", async () => {
  const f = setup(), {result} = f.render();
  f.rawSend.mockImplementation(async tx=>{ await f.commit(tx); throw Error("Lost response"); });
  await act(async () => result.current.deleteSubmission(f.input));
  const saved = readDeletion(f.key)!;
  const original = f.signer.getRecommendedAddressObj;
  const tip = f.client.getTipHeader;
  f.tip.number = 15n;
  Object.assign(f.client, {getTipHeader: async () => {
    f.signer.getRecommendedAddressObj = async () => ({script:f.campaignCell.cellOutput.lock} as ccc.Address);
    return tip.call(f.client);
  }});
  await act(async () => result.current.retry());
  expect(result.current.transaction).toMatchObject({stage:"error", txHash:saved.txHash, error:expect.stringMatching(/wallet/i)});
  expect(readDeletion(f.key)).toEqual(saved);
  expect(f.confirmed).not.toHaveBeenCalled();
  f.signer.getRecommendedAddressObj = original;
  Object.assign(f.client, {getTipHeader: tip});
  await act(async () => result.current.retry());
  expect(result.current.transaction?.stage).toBe("confirmed");
  expect(f.confirmed).toHaveBeenCalledTimes(1);
  expect(f.signOnly).toHaveBeenCalledTimes(1);
  expect(f.rawSend).toHaveBeenCalledTimes(1);
});
