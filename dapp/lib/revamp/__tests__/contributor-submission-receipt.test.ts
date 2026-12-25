/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "http://localhost:9004"}
 */
import { act,renderHook } from "@testing-library/react";
import {ccc} from "@ckb-ccc/connector-react";
import {ConnectedTypeID,UserData} from "ssri-ckboost/types";
import {useContributorSubmit} from "../contributor-hooks";
import {refreshContributorFacts} from "../contributor-data";
import type {ContributorDeleteInput} from "../contributor-delete";
import {checkSubmissionAttempt,readSubmissionAttempt,saveSubmissionAttempt,submissionScope} from "../contributor-submission-receipt";
import {rewardQaFixture,h,CKB} from "./reward-qa.fixture";

let mockSigner: ccc.Signer, mockRuntime: ReturnType<typeof rewardQaFixture>["runtime"];
const mockSubmit=jest.fn(), mockPublish=jest.fn(), mockWriter=jest.fn();
jest.mock("@ckb-ccc/connector-react",()=>({
  ...jest.requireActual("@ckb-ccc/core"),
  ccc:{...jest.requireActual("@ckb-ccc/core"),useSigner:()=>mockSigner,
    ClientPublicTestnet:class {constructor(options:unknown){return mockWriter(options);}}},
  ssri:{},
}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/providers/protocol-provider",()=>({useProtocol:jest.fn()}));
jest.mock("@/lib/providers/nostr-provider",()=>({useNostr:jest.fn(),DEFAULT_NOSTR_RELAYS:[]}));
jest.mock("@/lib/providers/pending-transaction-provider",()=>({usePendingTransactions:()=>({confirmationTarget:2})}));
jest.mock("@/lib/nostr/browser-fetch",()=>({fetchNeventWithCache:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/user-cells",()=>({}));
jest.mock("@/lib/services/user-service",()=>({UserService:class {
  constructor(private signer:ccc.Signer){}
  submitQuestWithAutoCreate(){return mockSubmit(this.signer);}
}}));
jest.mock("@/lib/utils/campaign-utils",()=>({}));
jest.mock("@/lib/utils/endorser-resolver",()=>({}));
jest.mock("../contributor-stats",()=>({loadContributorStats:jest.fn()}));
jest.mock("@/hooks/use-nostr-storage",()=>({useNostrStorage:()=>({storeSubmission:{mutateAsync:mockPublish}})}));
jest.mock("../contributor-data",()=>({contributorCapabilities:()=>({canSubmitQuest:true}),refreshContributorFacts:jest.fn()}));
jest.mock("@/lib/pending-transactions",()=>({registerPendingTransaction:jest.fn()}));
jest.mock("../contributor-model",()=>({contributorTasks:()=>[],validateContributorResponses:()=>({}),buildContributorSubmission:()=>"private response"}));

const event="nevent1verified";
const previous=process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
beforeEach(()=>{
  process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA="1";
  Object.defineProperty(navigator,"locks",{configurable:true,value:{request:(_key:unknown,_options:unknown,run:(lock:object)=>unknown)=>run({})}});
  jest.clearAllMocks();localStorage.clear();
});
afterEach(()=>{
  jest.restoreAllMocks();
  if(previous===undefined)delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA=previous;
});

function setup(){
  const f=rewardQaFixture(),{signer,client,actor,campaignId,protocolCell}=f;
  mockSigner=signer;mockRuntime=f.runtime;
  const code=mockRuntime.current.testnet.ckboostUserType!,userTypeId=h(444);
  const type={codeHash:code.typeHash,hashType:"type" as const,args:ConnectedTypeID.encode({type_id:userTypeId,connected_key:mockRuntime.protocol.typeHash})};
  const data={verification_data:{telegram_personal_chat_id:123,identity_verification_data:[]},total_points_earned:7,last_activity_timestamp:1700000000,
    submission_records:[{campaign_type_id:campaignId,quest_id:1,submission_timestamp:1700000000,submission_content:event}],profile_data:["0x0102"],last_bonus_streak_at:13};
  const tx=ccc.Transaction.from({outputs:[{lock:actor,type,capacity:1300n*CKB}],outputsData:[ccc.hexFrom(UserData.encode(data))],witnesses:["0x1234"]});
  const identity={signer,protocolHash:mockRuntime.protocol.typeHash,lockHash:actor.hash(),address:"ckt1example",userTypeId:null,userCell:undefined,user:null} as ContributorDeleteInput["identity"];
  const quest={quest_id:1,metadata:{title:"Example"},sub_tasks:[]};
  const campaign={typeId:campaignId,quests:[quest]} as unknown as ContributorDeleteInput["campaign"];
  const protocol={protocol_config:{script_code_hashes:{ckb_boost_user_type_code_hash:code.typeHash}}};
  const facts={campaign,identity,protocolCell,protocol,eligibility:{eligible:true,missingVerifications:[]}};
  const input={campaign,identity,quest:campaign.quests[0],name:"Example",responses:{},editing:false};
  jest.mocked(refreshContributorFacts).mockResolvedValue(facts as unknown as Awaited<ReturnType<typeof refreshContributorFacts>>);
  mockPublish.mockResolvedValue({neventId:event,verifiedRelays:["one","two"]});
  mockSubmit.mockImplementation(async (s:ccc.Signer)=>({txHash:await s.sendTransaction(tx)}));
  const send=jest.fn().mockRejectedValue(new Error("Lost response"));
  mockWriter.mockReturnValue({sendTransactionNoCache:send});
  const tip={number:14n},block={number:10n,hash:h(10)};
  const read=jest.fn().mockResolvedValue({status:"committed",transaction:tx,blockHash:h(10),blockNumber:10n});
  Object.assign(client,{url:"https://testnet.ckbapp.dev/",getTransactionNoCache:read,getHeaderByNumberNoCache:async()=>block,
    getTipHeader:async()=>tip,waitTransaction:jest.fn().mockRejectedValue(new Error("Offline"))});
  const scope=submissionScope(input)!,confirmed=jest.fn();
  const render=()=>renderHook(()=>useContributorSubmit(confirmed,input));
  return {...f,scope,input,tx,read,tip,block,send,confirmed,render,userTypeId};
}

function pause(){
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  return {gate,release};
}

it("shows QA wallet progress at the actual prompt and checks the signature before recording any send",async()=>{
  const f=setup(),{result}=f.render();
  const prepare=pause(),prompt=pause(),check=pause();
  const refresh=jest.mocked(refreshContributorFacts),read=refresh.getMockImplementation()!;
  f.prepare.mockImplementationOnce(async tx=>{await prepare.gate;return tx;});
  f.signOnly.mockImplementationOnce(async tx=>{
    await prompt.gate;
    refresh.mockImplementationOnce(async(...args)=>{await check.gate;return read(...args);});
    return tx;
  });
  let pending!:Promise<void>;
  await act(async()=>{pending=result.current.submit(f.input);});
  expect(f.prepare).toHaveBeenCalledTimes(1);
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(result.current.transaction).toMatchObject({stage:"signing",walletStarted:false,neventId:event});
  await act(async()=>prepare.release());
  expect(f.signOnly).toHaveBeenCalledTimes(1);
  expect(result.current.transaction).toMatchObject({stage:"signing",walletStarted:true});
  expect(result.current.transaction?.signatureReceived).toBeFalsy();
  await act(async()=>prompt.release());
  expect(result.current.transaction).toMatchObject({stage:"signing",signatureReceived:true});
  expect(result.current.transaction?.txHash).toBeUndefined();
  expect(readSubmissionAttempt(f.scope)).toBeNull();
  expect(f.send).not.toHaveBeenCalled();
  await act(async()=>{check.release();await pending;});
  expect(result.current.transaction).toMatchObject({stage:"error",txHash:f.tx.hash(),error:"Lost response"});
  expect(f.send).toHaveBeenCalledTimes(1);
});

it.each(["cancel","network change","permission change"])("blocks a QA send at its final no-cache check on %s",async cause=>{
  const f=setup(),{result}=f.render(),check=pause();
  const refresh=jest.mocked(refreshContributorFacts),read=refresh.getMockImplementation()!;
  const send=f.client.sendTransaction;
  f.client.sendTransaction=async function(...args){
    refresh.mockImplementationOnce(async(...params)=>{
      await check.gate;
      if(cause==="permission change")throw Error("Results are published.");
      return read(...params);
    });
    return send.apply(this,args);
  };
  let pending!:Promise<void>;
  await act(async()=>{pending=result.current.submit(f.input);});
  expect(result.current.transaction?.signatureReceived).toBe(true);
  if(cause==="cancel")act(()=>result.current.cancel());
  if(cause==="network change")Object.assign(f.signer,{client:rewardQaFixture().client});
  await act(async()=>{check.release();await pending;});
  if(cause==="cancel")expect(result.current.transaction).toBeNull();
  else expect(result.current.transaction).toMatchObject({stage:"error",signatureReceived:true});
  expect(readSubmissionAttempt(f.scope)).toBeNull();
  expect(f.signOnly).toHaveBeenCalledTimes(1);
  expect(f.rawSend).not.toHaveBeenCalled();
  expect(f.send).not.toHaveBeenCalled();
});

it.each(["prepare","signed","retry succeeds"])("bounds QA fact reads without retrying a signature, upload or send (%s)",async phase=>{
  const f=setup(),{result}=f.render(),check=pause();
  const refresh=jest.mocked(refreshContributorFacts),read=refresh.getMockImplementation()!;
  const stall=jest.fn(async(...args:Parameters<typeof refreshContributorFacts>)=>{await check.gate;return read(...args);});
  if(phase==="prepare")refresh.mockImplementationOnce(stall);
  else f.signOnly.mockImplementationOnce(async tx=>{
    refresh.mockImplementationOnce(stall);
    if(phase==="signed")refresh.mockImplementationOnce(stall);
    return tx;
  });
  jest.useFakeTimers();
  try{
    await act(async()=>{void result.current.submit(f.input);await jest.advanceTimersByTimeAsync(20_001);});
    if(phase==="signed"){
      expect(result.current.transaction).toMatchObject({stage:"signing",signatureReceived:true});
      expect(f.send).not.toHaveBeenCalled();
      await act(async()=>jest.advanceTimersByTimeAsync(20_001));
    }
    if(phase==="retry succeeds"){
      expect(result.current.transaction).toMatchObject({stage:"error",txHash:f.tx.hash(),error:"Lost response"});
    }else{
      expect(result.current.transaction?.error).toMatch(phase==="signed"?/signed submission timed out.*nothing was sent/i:/preparing.*timed out.*nothing was signed/i);
      expect(readSubmissionAttempt(f.scope)).toBeNull();
    }
    await act(async()=>{check.release();await jest.advanceTimersByTimeAsync(1);});
    expect(stall).toHaveBeenCalledTimes(phase==="signed"?2:1);
    for(const fn of [mockPublish,f.signOnly])expect(fn).toHaveBeenCalledTimes(phase==="prepare"?0:1);
    expect(f.send).toHaveBeenCalledTimes(phase==="retry succeeds"?1:0);
    expect(f.rawSend).not.toHaveBeenCalled();
    expect(f.confirmed).not.toHaveBeenCalled();
  }finally{check.release();jest.useRealTimers();}
});

it("saves only digests and original ID before a lost response, restores on reload and checks the same transaction without replay",async()=>{
  const f=setup(),first=f.render();
  f.send.mockImplementation(async()=>{
    expect(readSubmissionAttempt(f.scope)?.txHash).toBe(f.tx.hash());
    throw Error("Lost response");
  });
  await act(async()=>first.result.current.submit(f.input));
  expect(first.result.current.transaction).toMatchObject({stage:"error",txHash:f.tx.hash(),error:"Lost response"});
  const raw=localStorage.getItem(f.scope.key)!;
  expect(Object.keys(JSON.parse(raw)).sort()).toEqual(["bodyHash","eventHash","questId","txHash"]);
  for(const secret of [event,"private response",f.actorHash,"ckt1example",f.campaignId])expect(f.scope.key+raw).not.toContain(secret);
  expect(mockWriter).toHaveBeenCalledWith({url:f.runtime.rpcUrl,fallbacks:[],timeout:12000});
  expect(f.rawSend).not.toHaveBeenCalled();
  first.unmount();
  const {result}=f.render();
  expect(result.current.transaction).toMatchObject({stage:"error",txHash:f.tx.hash()});
  await act(async()=>result.current.submit(f.input));
  expect(f.read).not.toHaveBeenCalled();
  f.read.mockRejectedValueOnce(Error("Offline"));
  await act(async()=>result.current.retry());
  expect(result.current.transaction?.error).toMatch(/Offline/);
  await act(async()=>result.current.retry());
  expect(result.current.transaction).toMatchObject({stage:"submitted",checking:false,message:expect.stringMatching(/Waiting for 6 confirmations/)});
  expect(f.confirmed).not.toHaveBeenCalled();expect(localStorage.getItem(f.scope.key)).toBe(raw);
  f.tip.number=15n;
  await act(async()=>result.current.retry());
  expect(result.current.transaction).toMatchObject({stage:"confirmed",txHash:f.tx.hash(),neventId:event});
  expect(f.confirmed).toHaveBeenCalledTimes(1);expect(localStorage.getItem(f.scope.key)).toBeNull();
  for(const fn of [mockPublish,f.signOnly,f.send])expect(fn).toHaveBeenCalledTimes(1);
});

it("keeps the original hash without inferring success when a second tab clears the receipt",async()=>{
  const f=setup(),{result}=f.render();
  f.send.mockRejectedValueOnce(Error("Lost response"));
  await act(async()=>result.current.submit(f.input));
  const oldValue=localStorage.getItem(f.scope.key);
  expect(oldValue).toBeTruthy();
  act(()=>{window.dispatchEvent(new StorageEvent("storage",{key:"other"}));});
  expect(result.current.transaction?.receiptChanged).toBeFalsy();
  localStorage.removeItem(f.scope.key);
  act(()=>{window.dispatchEvent(new StorageEvent("storage",{key:f.scope.key,oldValue}));});
  expect(result.current.transaction).toMatchObject({stage:"error",txHash:f.tx.hash(),receiptChanged:true});
  expect(f.confirmed).not.toHaveBeenCalled();
  for(const fn of [mockPublish,f.signOnly,f.send])expect(fn).toHaveBeenCalledTimes(1);
});

it("reports a stalled confirmation as a transaction timeout and ignores late success until manual retry",async()=>{
  const f=setup(),{result}=f.render();
  await act(async()=>result.current.submit(f.input));
  const saved=readSubmissionAttempt(f.scope)!;
  const read=f.read.getMockImplementation()!;
  f.tip.number=15n;
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  f.read.mockImplementationOnce(async()=>{await gate;return read();});
  jest.useFakeTimers();
  try {
    await act(async()=>{void result.current.retry();await jest.advanceTimersByTimeAsync(20_001);});
    expect(result.current.transaction).toMatchObject({stage:"error",txHash:saved.txHash,error:expect.stringMatching(/confirmation.*timed out/i)});
    await act(async()=>{release();await jest.advanceTimersByTimeAsync(1);});
    expect(readSubmissionAttempt(f.scope)).toEqual(saved);
    expect(f.confirmed).not.toHaveBeenCalled();
    await act(async()=>result.current.retry());
    expect(result.current.transaction).toMatchObject({stage:"confirmed",txHash:saved.txHash});
    expect(f.read.mock.calls).toEqual([[saved.txHash],[saved.txHash]]);
    for (const fn of [mockPublish,f.signOnly,f.send,f.confirmed])expect(fn).toHaveBeenCalledTimes(1);
  } finally {release();jest.useRealTimers();}
});

it("drops a stale callback during a wallet switch and restores the original receipt on return",async()=>{
  const f=setup(),{result,rerender}=f.render();
  await act(async()=>result.current.submit(f.input));
  f.tip.number=15n;
  let resolve!:()=>void;
  const wait=new Promise<void>(r=>{resolve=r;});
  const read=f.read.getMockImplementation()!;
  f.read.mockImplementationOnce(async()=>{await wait;return read();});
  let pending!:Promise<void>;
  await act(async()=>{pending=result.current.retry();});
  mockSigner=rewardQaFixture({codeHash:h(90),hashType:"type",args:"0x"}).signer;rerender();
  expect(result.current.transaction).toBeNull();
  await act(async()=>{resolve();await pending;});
  expect(f.confirmed).not.toHaveBeenCalled();expect(result.current.transaction).toBeNull();
  mockSigner=f.signer;rerender();
  expect(result.current.transaction?.txHash).toBe(f.tx.hash());
  await act(async()=>result.current.retry());
  expect(f.confirmed).toHaveBeenCalledTimes(1);expect(f.send).toHaveBeenCalledTimes(1);
});

it("does not reserve an unsent first request and prevents concurrent clicks and blocked writes from sending",async()=>{
  const f=setup(),{result}=f.render();
  f.signOnly.mockRejectedValueOnce(Error("Wallet declined"));
  await act(async()=>Promise.all([result.current.submit(f.input),result.current.submit(f.input)]).then(()=>{}));
  expect(f.signOnly).toHaveBeenCalledTimes(1);expect(readSubmissionAttempt(f.scope)).toBeNull();
  const spy=jest.spyOn(Storage.prototype,"setItem").mockImplementation(()=>{throw Error("Disk full");});
  await act(async()=>result.current.submit(f.input));
  expect(result.current.transaction?.error).toMatch(/Disk full/);
  expect(f.send).not.toHaveBeenCalled();expect(readSubmissionAttempt(f.scope)).toBeNull();
  spy.mockRestore();
  await act(async()=>result.current.submit(f.input));
  expect(f.send).toHaveBeenCalledTimes(1);
});

it("rejects foreign wallet, quest, profile, campaign and witness data even with a matching transaction ID",async()=>{
  const f=setup(),receipt=saveSubmissionAttempt(f.scope,1,event,f.tx);
  f.tip.number=15n;
  const check=(scope=f.scope,record=receipt)=>checkSubmissionAttempt(scope,record,()=>true,6);
  await expect(check({...f.scope,identity:{...f.input.identity,lockHash:h(900)}})).rejects.toThrow(/wallet/);
  await expect(check({...f.scope,identity:{...f.input.identity,userTypeId:h(900)}})).rejects.toThrow(/wallet/);
  await expect(check({...f.scope,campaign:h(999)})).rejects.toThrow(/wallet/);
  await expect(check(f.scope,{...receipt,questId:4})).rejects.toThrow(/quest/);
  await expect(check(f.scope,{...receipt,eventHash:h(900)})).rejects.toThrow(/response/);
  f.tx.witnesses=["0xab"];
  await expect(check()).rejects.toThrow(/original transaction/);
  expect(readSubmissionAttempt(f.scope)).toEqual(receipt);
});

it("does not clear a newer receipt or trust a stale block and never enables a shared runtime",async()=>{
  const f=setup(),receipt=saveSubmissionAttempt(f.scope,1,event,f.tx);
  f.tip.number=15n;f.block.hash=h(11);
  await expect(checkSubmissionAttempt(f.scope,receipt,()=>true,6)).rejects.toThrow(/canonical/);
  f.block.hash=h(10);
  localStorage.setItem(f.scope.key,JSON.stringify({...receipt,questId:3}));
  await expect(checkSubmissionAttempt(f.scope,receipt,()=>true,6)).rejects.toThrow(/changed/);
  expect(readSubmissionAttempt(f.scope)?.questId).toBe(3);
  expect(submissionScope({...f.input,identity:{...f.input.identity,userTypeId:f.userTypeId}})?.key).toBe(f.scope.key);
  expect(submissionScope({...f.input,identity:{...f.input.identity,protocolHash:h(700)}})).toBeNull();
  process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA="0";
  expect(submissionScope(f.input)).toBeNull();
});

it("keeps the original submission if the same signer switches clients mid-confirmation", async () => {
  const f = setup();
  const saved = saveSubmissionAttempt(f.scope, 1, event, f.tx);
  f.tip.number = 15n;
  const read = f.read.getMockImplementation()!;
  f.read.mockImplementationOnce(async () => {
    Object.assign(f.signer, {client: rewardQaFixture().client});
    return read();
  });
  await expect(checkSubmissionAttempt(f.scope, saved, () => true, 6)).rejects.toThrow(/wallet|network/i);
  expect(readSubmissionAttempt(f.scope)).toEqual(saved);
  expect(f.confirmed).not.toHaveBeenCalled();
  expect(f.send).not.toHaveBeenCalled();
});
