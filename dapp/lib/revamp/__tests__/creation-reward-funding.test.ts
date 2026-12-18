import {ccc as C} from "@ckb-ccc/connector-react";
import {CampaignData,ConnectedTypeID,ProtocolData,type CampaignDataLike} from "ssri-ckboost/types";
import config from "@/config/qa/ckboost-testnet-admin-v4.json";
import official from "./fixtures/qa-udt-official-code.json";
import {fetchProtocolCell} from "@/lib/ckb/protocol-cells";
import {prepareCreationRewardFunding,creationRewardsEnabled} from "../creation-reward-funding";
import {creationQuestRewardAssets,type CreationRewardQuest} from "../creation-rewards";
import {QA_UDT_CODE_PIN,QA_UDT_TYPE_SCRIPT,QA_UDT_TOKEN_TYPE_HASH} from "../qa-udt-setup";
import type {IsolatedRuntimeConfig} from "@/lib/ckb/isolated-runtime.mjs";
let mockRuntime:IsolatedRuntimeConfig|null=null;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core").ccc}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
const CKB=100000000n,h=(n:number)=>`0x${n.toString(16).padStart(64,"0")}`as C.Hex;
function fixture(){
  const runtime=JSON.parse(JSON.stringify(config)) as IsolatedRuntimeConfig;mockRuntime=runtime;
  const actor=C.Script.from({codeHash:h(77),hashType:"type",args:`0x12${"34".repeat(20)}00`});
  const lives=new Map<string,C.Cell>(),parents=new Map<C.Hex,C.ClientTransactionResponse>();
  const key=(p:C.OutPointLike)=>C.hexFrom(C.OutPoint.from(p).toBytes());let seq=800;
  const header=(n:C.NumLike)=>({number:C.numFrom(n),hash:h(Number(C.numFrom(n))+9000)})as C.ClientBlockHeader;
  function add(tx:C.Transaction,number=100n){const cells=tx.outputs.map((output,i)=>C.Cell.from({outPoint:{txHash:tx.hash(),index:i},cellOutput:output,outputData:tx.outputsData[i]}));cells.forEach(c=>lives.set(key(c.outPoint),c));parents.set(tx.hash(),{status:"committed",transaction:tx,blockNumber:number,blockHash:header(number).hash}as C.ClientTransactionResponse);return cells;}
  function state(output:C.CellOutputLike,data:C.Hex){return add(C.Transaction.from({inputs:[{previousOutput:{txHash:h(seq++),index:0}}],outputs:[output],outputsData:[data]}))[0];}
  for(const name of ["ckboostProtocolType","ckboostProtocolLock","ckboostCampaignType","ckboostFundingLock"]as const){const p=runtime.current.testnet[name]!,type=p.typeScript??{codeHash:"0x00000000000000000000000000000000000000000000000000545950455f4944",hashType:"type"as const,args:"0x39384ea6acfd879ce2fb268d9721313e62fd8ef1268b0f7e265b74adc23ad6cc"},bytes=C.hexFrom(new Uint8Array([127,69,76,70,seq%255])),cell=state({lock:actor,type},bytes);expect(cell.cellOutput.type!.hash()).toBe(p.typeHash);p.transactionHash=cell.outPoint.txHash;p.index="0x0";p.dataHash=C.hashCkb(bytes);p.contractSize=5;}
  const original=C.Transaction.fromBytes(official.transactionHex as C.Hex);const block=BigInt(official.blockNumber);add(original,block);
  const data=ProtocolData.decode(runtime.sources.protocolManifest.protocolDataHex as C.Hex);
  for(const [name,key]of [["ckboostProtocolType","ckb_boost_protocol_type_code_hash"],["ckboostProtocolLock","ckb_boost_protocol_lock_code_hash"],["ckboostCampaignType","ckb_boost_campaign_type_code_hash"],["ckboostFundingLock","ckb_boost_funding_lock_code_hash"]]as const)data.protocol_config.script_code_hashes[key]=runtime.current.testnet[name]!.typeHash as C.Hex;
  data.protocol_config.admin_lock_hash_vec=[actor.hash()];data.protocol_config.script_code_hashes.accepted_udt_type_scripts=[C.Script.from(QA_UDT_TYPE_SCRIPT)];
  const protocol=state({capacity:2000n*CKB,lock:runtime.sources.protocolManifest.protocolLockScript as C.ScriptLike,type:runtime.protocol.typeScript},C.hexFrom(ProtocolData.encode(data)));
  jest.mocked(fetchProtocolCell).mockResolvedValue(protocol);
  const plain=state({capacity:10000n*CKB,lock:actor},"0x");
  const tokenCells=[state({lock:actor,type:QA_UDT_TYPE_SCRIPT},C.hexFrom(C.numLeToBytes(40n,16))),state({lock:actor,type:QA_UDT_TYPE_SCRIPT},C.hexFrom(C.numLeToBytes(60n,16)))];
  const client={url:runtime.rpcUrl,addressPrefix:"ckt",getTipHeader:jest.fn(async()=>header(block+30n)),getHeaderByNumberNoCache:jest.fn(async(n:C.NumLike)=>header(n)),getCellLiveNoCache:jest.fn(async(p:C.OutPointLike)=>lives.get(key(p))),getTransactionNoCache:jest.fn(async(hash:C.Hex)=>parents.get(hash)),findCells:jest.fn(async function*(search:{script:C.ScriptLike}){for(const c of tokenCells)if(c.cellOutput.lock.eq(search.script))yield c;}),sendTransactionNoCache:jest.fn(async(t:C.TransactionLike)=>C.Transaction.from(t).hash()),sendTransaction:jest.fn(async function(this:C.Client,t:C.TransactionLike){return this.sendTransactionNoCache(t);})}as unknown as C.Client;
  const signer={client,getRecommendedAddressObj:jest.fn(async()=>C.Address.fromScript(actor,client)),signTransaction:jest.fn(async(t:C.TransactionLike)=>C.Transaction.from(t)),async sendTransaction(this:C.Signer,t:C.TransactionLike){return this.client.sendTransaction(await this.signTransaction(t));}}as unknown as C.Signer;
  const values=new Map<string,string>(),storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v);},removeItem:(k:string)=>{values.delete(k);}};
  const quests:CreationRewardQuest[]=[{id:1,rewards:[{id:1,asset:"ckb",amount:"100",count:"20"},{id:2,asset:QA_UDT_TOKEN_TYPE_HASH,amount:"3",count:"20"}]}];
  const campaignType=C.Script.from({codeHash:runtime.current.testnet.ckboostCampaignType!.typeHash,hashType:"type",args:C.hexFrom(ConnectedTypeID.encode({type_id:h(42),connected_key:runtime.protocol.typeHash}))});
  async function build(input=quests,guard=()=>true){
    const attempt=jest.fn(),p=await prepareCreationRewardFunding(signer,protocol,input,guard,attempt,storage);
    const campaign:CampaignDataLike={endorser_lock_hash:actor.hash(),staff_lock_hash_vec:[],created_at:100,starting_time:100,ending_time:200,rules:[],metadata:{title:"QA funded campaign",short_description:"QA only",long_description:"nevent1content",total_rewards:{points_amount:0,ckb_amount:0,udt_assets:[],nft_assets:[]},verification_requirements:[],last_updated:100,categories:[],difficulty:1,image_url:""},status:0,quests:input.map(q=>({quest_id:q.id,metadata:{title:`Quest ${q.id}`,short_description:"",long_description:"nevent1quest",requirements:"",difficulty:1,time_estimate:30},points:1,rewards_on_completion:creationQuestRewardAssets(q.id,p.summary,p.scripts),accepted_submission_user_type_ids:[],completion_deadline:200,status:0,completion_count:0,sub_tasks:[]})),participants_count:0,total_completions:0};
    const tx=C.Transaction.from({inputs:[{previousOutput:plain.outPoint}],outputs:[{lock:{codeHash:runtime.current.testnet.ckboostProtocolLock!.typeHash,hashType:"type",args:C.hexFrom(ConnectedTypeID.encode({type_id:actor.hash(),connected_key:runtime.protocol.typeHash}))},type:campaignType}],outputsData:[C.hexFrom(CampaignData.encode(campaign))]});
    const protectedIndices=await p.funding.addToTransaction(tx),inputCapacity=tx.inputs.reduce((sum,i)=>sum+lives.get(key(i.previousOutput))!.cellOutput.capacity,0n);
    tx.addOutput({lock:actor,capacity:inputCapacity-tx.getOutputsCapacity()-100000n},"0x");
    return {p,tx,protectedIndices,attempt};
  }
  return {runtime,actor,protocol,plain,tokenCells,client,signer,storage,values,lives,parents,key,header,add,quests,build};
}
beforeEach(()=>{jest.clearAllMocks();mockRuntime=null;});
test("rejects a one-shannon shortfall during preparation before building funding outputs",async()=>{
  const f=fixture(),quest={id:1,rewards:[{id:1,asset:"ckb",amount:"72.99999999",count:"1"}]};
  await expect(prepareCreationRewardFunding(f.signer,f.protocol,[quest],()=>true,undefined,f.storage)).rejects.toThrow(/73 tCKB/);
  expect(f.signer.signTransaction).not.toHaveBeenCalled();
});
test("the native minimum matches the actual untyped funding output with empty data",async()=>{
  const f=fixture(),native=f.quests[0].rewards![0];
  native.amount="73";native.count="1";
  const {tx}=await f.build(),output=tx.outputs[1];
  expect(output.lock.args).toBe(tx.outputs[0].type!.hash());
  expect(output.type).toBeUndefined();
  expect(tx.outputsData[1]).toBe("0x");
  expect(C.CellOutput.from({lock:output.lock},tx.outputsData[1]).capacity).toBe(73n*CKB);
  expect(output.capacity).toBe(73n*CKB);
  expect(tx.outputs[2].type?.hash()).toBe(QA_UDT_TOKEN_TYPE_HASH);
  expect(C.bytesFrom(tx.outputsData[2])).toHaveLength(16);
});
test("two 63 tCKB quests share one native funding output beside separate QAUDT funding",async()=>{
  const f=fixture(),native={id:1,asset:"ckb",amount:"63",count:"1"};
  const {tx,protectedIndices}=await f.build([
    {id:1,rewards:[native,f.quests[0].rewards![1]]},
    {id:2,rewards:[native]},
  ]);
  expect(protectedIndices).toEqual([1,2,3]);
  expect(tx.outputs[1].capacity).toBe(126n*CKB);
  expect(tx.outputs[1].type).toBeUndefined();
  expect(C.numLeFromBytes(tx.outputsData[2])).toBe(60n);
});
test("zero native funding preserves the 63 tCKB payout and creates only QAUDT funding and change",async()=>{
  const f=fixture(),native=f.quests[0].rewards![0];
  native.amount="63";native.count="0";
  const {tx,protectedIndices}=await f.build();
  expect(CampaignData.decode(tx.outputsData[0]).quests[0].rewards_on_completion[0].ckb_amount).toBe(63n*CKB);
  expect(protectedIndices).toEqual([1,2]);
  expect(protectedIndices.map(i=>tx.outputs[i].type?.hash())).toEqual([QA_UDT_TOKEN_TYPE_HASH,QA_UDT_TOKEN_TYPE_HASH]);
  expect(C.numLeFromBytes(tx.outputsData[1])).toBe(60n);
});
test("one campaign launch funds exact native+UDT totals and returns all tokens to the same wallet",async()=>{
  const f=fixture(),{p,tx,protectedIndices}=await f.build();expect(protectedIndices).toEqual([1,2,3]);expect(tx.outputs[1].capacity).toBe(2000n*CKB);expect(tx.outputs[1].lock.args).toBe(tx.outputs[0].type!.hash());expect(tx.outputs[2].lock.eq(tx.outputs[1].lock)).toBe(true);expect(C.numLeFromBytes(tx.outputsData[2])).toBe(60n);expect(C.numLeFromBytes(tx.outputsData[3])).toBe(40n);expect(tx.outputs[3].lock.eq(f.actor)).toBe(true);expect(tx.inputs).toHaveLength(3);expect(tx.cellDeps.some(d=>d.outPoint.eq(QA_UDT_CODE_PIN.outPoint))).toBe(true);expect(f.signer.signTransaction).not.toHaveBeenCalled();
  await p.funding.guardSigner(f.signer).sendTransaction(tx);expect(f.client.sendTransactionNoCache).toHaveBeenCalledTimes(1);
});
test("mutated funding, token change or campaign owner cannot reach a wallet signature",async()=>{
  for(const mode of ["funding","token","owner"]){const f=fixture(),{p,tx}=await f.build();if(mode==="funding")tx.outputs[1].capacity--;if(mode==="token")tx.outputsData[3]=C.hexFrom(C.numLeToBytes(41n,16));if(mode==="owner")tx.outputs[0].lock=f.actor;await expect(p.funding.guardSigner(f.signer).sendTransaction(tx)).rejects.toThrow(/changed|altered/);expect(f.signer.signTransaction).not.toHaveBeenCalled();expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();}
});
test("code mutation, spent token, revoked permissions and account switch fail before signing",async()=>{
  for(const mode of ["code","token","permission","account"]){const f=fixture(),{p,tx}=await f.build();if(mode==="code"){const pin=f.runtime.current.testnet.ckboostFundingLock!;f.lives.get(f.key({txHash:pin.transactionHash,index:pin.index}))!.outputData="0x01";}if(mode==="token")f.lives.delete(f.key(f.tokenCells[0].outPoint));if(mode==="permission"){const data=ProtocolData.decode(f.protocol.outputData);data.protocol_config.admin_lock_hash_vec=[];f.protocol.outputData=C.hexFrom(ProtocolData.encode(data));}if(mode==="account")jest.mocked(f.signer.getRecommendedAddressObj).mockResolvedValue(C.Address.fromScript({...f.actor,args:"0x01"},f.client));await expect(p.funding.guardSigner(f.signer).sendTransaction(tx)).rejects.toThrow();expect(f.signer.signTransaction).not.toHaveBeenCalled();expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();}
});
test("a scope change during the final client's await blocks raw send after wallet signing",async()=>{
  const f=fixture(),{p,tx}=await f.build();jest.mocked(f.client.sendTransaction).mockImplementation(async function(this:C.Client,t:C.TransactionLike){await Promise.resolve();mockRuntime=null;return this.sendTransactionNoCache(t);});await expect(p.funding.guardSigner(f.signer).sendTransaction(tx)).rejects.toThrow();expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();
});
test("wallet-mutated signed outputs are blocked at the final RPC boundary",async()=>{const f=fixture(),{p,tx}=await f.build();jest.mocked(f.signer.signTransaction).mockImplementation(async(t:C.TransactionLike)=>{const v=C.Transaction.from(t).clone();v.outputs[1].capacity--;return v;});await expect(p.funding.guardSigner(f.signer).sendTransaction(tx)).rejects.toThrow(/altered/);expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();});
test("lost ACK persists exact signed bytes before one send and prevents a second funded campaign",async()=>{
  const f=fixture(),{p,tx,attempt}=await f.build();jest.mocked(f.client.sendTransactionNoCache).mockImplementation(async()=>{expect(f.values.size).toBe(1);const receipt=JSON.parse([...f.values.values()][0]);expect(receipt.transactionHash).toBe(tx.hash());expect(receipt.transactionHex).toBe(C.hexFrom(tx.toBytes()));throw Error("ACK lost");});const guarded=p.funding.guardSigner(f.signer);await expect(guarded.sendTransaction(tx)).rejects.toThrow(/submission was attempted/);await expect(guarded.sendTransaction(tx)).rejects.toThrow();await expect(f.build()).rejects.toThrow(/submission is saved/);expect(f.client.sendTransactionNoCache).toHaveBeenCalledTimes(1);expect(attempt).toHaveBeenCalledWith(tx.hash());
});
test("unavailable durable storage prevents broadcast",async()=>{const f=fixture(),{p,tx}=await f.build();f.storage.setItem=()=>{throw Error("Storage full");};await expect(p.funding.guardSigner(f.signer).sendTransaction(tx)).rejects.toThrow(/Storage full/);expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();});
test("zero upfront rows store a reward definition without taking token inputs or adding funding outputs",async()=>{const f=fixture(),{p,tx,protectedIndices}=await f.build([{id:1,rewards:[{id:1,asset:QA_UDT_TOKEN_TYPE_HASH,amount:"3",count:"0"}]}]);expect(protectedIndices).toEqual([]);expect(tx.inputs).toHaveLength(1);expect(tx.outputs).toHaveLength(2);await p.funding.guardSigner(f.signer).sendTransaction(tx);expect(f.client.sendTransactionNoCache).toHaveBeenCalledTimes(1);});
test("the feature is absent by default and wrong-profile preparation cannot upload or request signatures",async()=>{expect(creationRewardsEnabled()).toBe(false);const f=fixture();f.runtime.profileHash=h(99);expect(creationRewardsEnabled()).toBe(false);await expect(f.build()).rejects.toThrow(/exact independent/);expect(f.signer.signTransaction).not.toHaveBeenCalled();expect(f.client.sendTransactionNoCache).not.toHaveBeenCalled();});
