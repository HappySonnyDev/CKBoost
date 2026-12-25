import {ccc} from "@ckb-ccc/connector-react";
import {CampaignData,ConnectedTypeID,ProtocolData} from "ssri-ckboost/types";
import {buildRewardQaDeadlineData,reviewRewardQaDeadline,assertRewardQaDeadlineTransaction,submitRewardQaDeadline,REWARD_QA_MAX_DEADLINE_FEE} from "../reward-qa-deadline";
import {assertRewardQaRuntime,assertRewardQaScope} from "../reward-qa-scope";
import {readRewardQaDeadlineReceipt} from "../reward-qa-receipt";
import {readCreationAuthorization,getCreationCapabilities} from "../creation-authorization";
import {encodeCampaignReviewers} from "../reviewer-access";
import {createCreationCampaignService} from "../creation-service";
import {rewardQaFixture,h,CKB} from "./reward-qa.fixture";
let mockRuntime:unknown;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core"),ssri:{ExecutorJsonRpc:jest.fn()}}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("../creation-authorization",()=>({...jest.requireActual("../creation-authorization"),readCreationAuthorization:jest.fn()}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("../creation-service",()=>({createCreationCampaignService:jest.fn()}));
jest.mock("@/lib/pending-transactions",()=>({registerPendingTransaction:jest.fn()}));
jest.mock("ssri-ckboost",()=>({Campaign:jest.fn()}),{virtual:true});
jest.mock("../../../../packages/ssri-ckboost/dist",()=>({Campaign:jest.fn()}));
const next="2000003600";
beforeEach(()=>{jest.clearAllMocks();jest.spyOn(Date,"now").mockReturnValue(1_800_000_000_000);});
afterEach(()=>jest.restoreAllMocks());
function setup(){const f=rewardQaFixture();mockRuntime=f.runtime;jest.mocked(readCreationAuthorization).mockResolvedValue(f.snapshot);jest.mocked(createCreationCampaignService).mockImplementation(signer=>({updateCampaign:jest.fn(async data=>signer.sendTransaction(f.txFor(data)))} as never));return f;}

test("only the exact independent Testnet runtime and current scripts/data are accepted",()=>{
 const f=setup();expect(assertRewardQaScope(f.snapshot)).toBe(f.runtime);
 for(const value of [null,{...f.runtime,network:"mainnet"},{...f.runtime,profileHash:h(404)},{...f.runtime,protocol:{...f.runtime.protocol,typeHash:h(404)}}]){mockRuntime=value;expect(()=>assertRewardQaRuntime()).toThrow();}
 mockRuntime=f.runtime;
 expect(()=>assertRewardQaScope({...f.snapshot,client:{...f.client,addressPrefix:"ckb"} as never})).toThrow();
 const foreign=f.campaignCell.clone();foreign.cellOutput.type!.args=ccc.hexFrom(ConnectedTypeID.encode({type_id:f.campaignId,connected_key:h(404)}));
 expect(()=>assertRewardQaScope({...f.snapshot,campaignCell:foreign})).toThrow(/scope/);
 f.snapshot.campaignData={...f.data,participants_count:99};expect(()=>assertRewardQaScope(f.snapshot)).toThrow(/scope/);
});

test("patches only campaign end, update time and deadlines following the campaign",()=>{
 const f=setup();f.data.quests.push({...f.data.quests[0],quest_id:2,completion_deadline:1_999_999_000},
   {...f.data.quests[0],quest_id:3,completion_deadline:0},{...f.data.quests[0],quest_id:4,completion_deadline:2_000_010_000});
 const encoded=ccc.hexFrom(CampaignData.encode(f.data)),changed=buildRewardQaDeadlineData(f.data,next,1_800_000_000);
 expect(changed.ending_time).toBe(2_000_003_600n);expect(changed.metadata.last_updated).toBe(1_800_000_000n);
 expect(changed.quests.map(q=>ccc.numFrom(q.completion_deadline))).toEqual([2_000_003_600n,1_999_999_000n,0n,2_000_010_000n]);
 const restored={...changed,ending_time:f.data.ending_time,metadata:{...changed.metadata,last_updated:f.data.metadata.last_updated},quests:changed.quests.map((q,index)=>({...q,completion_deadline:f.data.quests[index].completion_deadline}))};
 expect(ccc.hexFrom(CampaignData.encode(restored))).toBe(encoded);expect(ccc.hexFrom(CampaignData.encode(f.data))).toBe(encoded);
});

describe("D02 extension after approval of both mixed-reward quests",()=>{
 const oldEnd=2_000_000_000n, newEnd=oldEnd+86_400n;
 let previous:string|undefined;
 beforeEach(()=>{previous=process.env.NEXT_PUBLIC_CKBOOST_ORGANIZER_AUTH_LOCK_HASHES;});
 afterEach(()=>{
  if(previous===undefined)delete process.env.NEXT_PUBLIC_CKBOOST_ORGANIZER_AUTH_LOCK_HASHES;
  else process.env.NEXT_PUBLIC_CKBOOST_ORGANIZER_AUTH_LOCK_HASHES=previous;
 });
 function mixed(){
  const f=setup(), owner=h(888), protocol=f.snapshot.protocolData;
  process.env.NEXT_PUBLIC_CKBOOST_ORGANIZER_AUTH_LOCK_HASHES=f.campaignCell.cellOutput.lock.codeHash;
  protocol.protocol_config.admin_lock_hash_vec=[owner];
  protocol.campaigns_approved=[f.campaignId];
  f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(protocol));
  f.campaignCell.cellOutput.lock.args=ccc.hexFrom(ConnectedTypeID.encode({type_id:owner,connected_key:f.runtime.protocol.typeHash}));
  f.data.endorser_lock_hash=owner;
  f.data.staff_lock_hash_vec=encodeCampaignReviewers([{lock:f.actorHash,permission:"edit",accepted:true}]) as ccc.Hex[];
  f.data.participants_count=1;
  f.data.quests=[1,2].map(id=>({
   ...f.data.quests[0],quest_id:id,points:1n,completion_count:1,completion_deadline:oldEnd,
   metadata:{...f.data.quests[0].metadata,long_description:"nevent1quest"+id},
   rewards_on_completion:[{points_amount:0n,ckb_amount:id===1?100n*CKB:0n,nft_assets:[],
    udt_assets:[{udt_script:{codeHash:h(456),hashType:"type",args:h(789)},amount:BigInt(id)}]}],
  }));
  f.campaignCell.outputData=ccc.hexFrom(CampaignData.encode(f.data));
  f.snapshot.capabilities=getCreationCapabilities(f.actorHash,f.protocolCell,protocol,{id:f.campaignId,cell:f.campaignCell,data:f.data});
  return f;
 }
 test("accepted Edit extends both by one day, preserving all other serialized fields",async()=>{
  const f=mixed(),before=f.campaignCell.outputData;
  expect(f.snapshot.capabilities).toMatchObject({isApproved:true,canEditCampaign:true,canManageStaff:false,
   roles:{owner:false,admin:false,reviewerEdit:true,reviewerPending:false}});
  const review=reviewRewardQaDeadline(f.snapshot,String(newEnd));
  expect(review.followingQuestIds).toEqual([1,2]);
  const expected=CampaignData.decode(before);
  expected.ending_time=newEnd;
  expected.metadata.last_updated=1_800_000_000n;
  for(const quest of expected.quests)quest.completion_deadline=newEnd;
  const changed=buildRewardQaDeadlineData(f.data,review.newEndSeconds);
  expect(ccc.hexFrom(CampaignData.encode(changed))).toBe(ccc.hexFrom(CampaignData.encode(expected)));
  expect(ccc.hexFrom(CampaignData.encode(f.data))).toBe(before);
  await expect(assertRewardQaDeadlineTransaction(f.signer,f.txFor(changed),f.snapshot,expected)).resolves.toBeUndefined();
 });
 test.each(["campaign nevent","quest nevent","approvals","reviewers","points","native reward","token reward","second deadline"])(
  "blocks an unreviewed change to %s before wallet preparation",async change=>{
   const f=mixed(),expected=buildRewardQaDeadlineData(f.data,String(newEnd));
   const altered=CampaignData.decode(CampaignData.encode(expected));
   const [one,two]=altered.quests;
   switch(change){
    case "campaign nevent":altered.metadata.long_description="nevent1other";break;
    case "quest nevent":two.metadata.long_description="nevent1other";break;
    case "approvals":two.accepted_submission_user_type_ids=[h(999)];break;
    case "reviewers":altered.staff_lock_hash_vec=[];break;
    case "points":two.points=2n;break;
    case "native reward":one.rewards_on_completion[0].ckb_amount=99n*CKB;break;
    case "token reward":two.rewards_on_completion[0].udt_assets[0].amount=1n;break;
    case "second deadline":two.completion_deadline=oldEnd;break;
   }
   await expect(assertRewardQaDeadlineTransaction(f.signer,f.txFor(altered),f.snapshot,expected,
    {unsignedPreparation:true})).rejects.toThrow(/unreviewed fields/);
   expect(f.signOnly).not.toHaveBeenCalled();
   expect(f.rawSend).not.toHaveBeenCalled();
  });
 test("rejects spending the released 154 tCKB funding cell even when it no longer holds a token",async()=>{
  const f=mixed(),expected=buildRewardQaDeadlineData(f.data,String(newEnd)),tx=f.txFor(expected);
  const reserve=ccc.Cell.from({outPoint:{txHash:f.campaignCell.outPoint.txHash,index:3},
   cellOutput:{capacity:154n*CKB,lock:{codeHash:h(654),hashType:"type",args:f.campaignId}},outputData:"0x"});
  f.lives.set(f.point(reserve.outPoint),reserve);
  tx.inputs.push(ccc.CellInput.from({previousOutput:reserve.outPoint}));
  tx.outputs[1].capacity+=reserve.cellOutput.capacity;
  await expect(assertRewardQaDeadlineTransaction(f.signer,tx,f.snapshot,expected)).rejects.toThrow(/plain CKB/);
 });
 test.each([[-1n,false],[0n,true],[REWARD_QA_MAX_DEADLINE_FEE,true],[REWARD_QA_MAX_DEADLINE_FEE+1n,false]] as const)(
  "fee of %s shannons is checked at the final transaction boundary",async(fee,allowed)=>{
   const f=mixed(),expected=buildRewardQaDeadlineData(f.data,String(newEnd)),tx=f.txFor(expected);
   tx.outputs[1].capacity=f.plain.cellOutput.capacity-fee;
   const result=assertRewardQaDeadlineTransaction(f.signer,tx,f.snapshot,expected);
   if(allowed)await expect(result).resolves.toBeUndefined();
   else await expect(result).rejects.toThrow(/maximum fee/);
  });
});

test.each(["2000000000","1999999999","0","-1","2000000000.5","9999999999999999"])("rejects invalid or non-extended deadline %s",value=>{const f=setup();expect(()=>buildRewardQaDeadlineData(f.data,value)).toThrow();});
test("cannot reopen concluded campaigns or grant settings rights to legacy reviewers",()=>{
 const f=setup();expect(()=>buildRewardQaDeadlineData({...f.data,status:5},next)).toThrow(/concluded/);
 f.snapshot.capabilities={...f.snapshot.capabilities,canEditCampaign:false,roles:{...f.snapshot.capabilities.roles,admin:false,owner:false,staff:true}};
 expect(()=>reviewRewardQaDeadline(f.snapshot,next)).toThrow(/accepted Edit reviewer/);expect(f.signOnly).not.toHaveBeenCalled();
});

test.each([["view",false,false],["view",true,false],["edit",false,false],["edit",true,true]] as const)("expired campaign deadline: %s accepted=%s may extend=%s",(permission,accepted,allowed)=>{
 const f=setup(),old=1_799_999_940,newEnd="1800086400",env=process.env.NEXT_PUBLIC_CKBOOST_ORGANIZER_AUTH_LOCK_HASHES;
 try{
  process.env.NEXT_PUBLIC_CKBOOST_ORGANIZER_AUTH_LOCK_HASHES=f.campaignCell.cellOutput.lock.codeHash;
  f.snapshot.protocolData.protocol_config.admin_lock_hash_vec=[h(777)];
  f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(f.snapshot.protocolData));
  f.campaignCell.cellOutput.lock.args=ccc.hexFrom(ConnectedTypeID.encode({type_id:h(888),connected_key:f.runtime.protocol.typeHash}));
  f.data.ending_time=old;f.data.quests[0].completion_deadline=old;f.data.staff_lock_hash_vec=encodeCampaignReviewers([{lock:f.actorHash,permission,accepted}]) as ccc.Hex[];
  f.campaignCell.outputData=ccc.hexFrom(CampaignData.encode(f.data));
  f.snapshot.capabilities=getCreationCapabilities(f.actorHash,f.protocolCell,f.snapshot.protocolData,{id:f.campaignId,cell:f.campaignCell,data:f.data});
  expect(f.snapshot.capabilities.roles.admin||f.snapshot.capabilities.roles.owner).toBe(false);
  expect(f.snapshot.capabilities.canEditCampaign).toBe(allowed);
  if(allowed){const review=reviewRewardQaDeadline(f.snapshot,newEnd);expect(review.followingQuestIds).toEqual([1]);const after=buildRewardQaDeadlineData(f.data,newEnd);expect(after.quests[0].completion_deadline).toBe(BigInt(newEnd));expect(after.staff_lock_hash_vec).toEqual(f.data.staff_lock_hash_vec);expect(after.participants_count).toBe(f.data.participants_count);expect(after.total_completions).toBe(f.data.total_completions);expect(after.status).toBe(f.data.status);}
  else expect(()=>reviewRewardQaDeadline(f.snapshot,newEnd)).toThrow(/accepted Edit reviewer/);
  expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
 }finally{if(env===undefined)delete process.env.NEXT_PUBLIC_CKBOOST_ORGANIZER_AUTH_LOCK_HASHES;else process.env.NEXT_PUBLIC_CKBOOST_ORGANIZER_AUTH_LOCK_HASHES=env;}
});

test.each(["campaign-capacity","campaign-funding","other-output","token-input","other-campaign","fee","duplicate-input"])("rejects an unreviewed %s transaction change",async change=>{
 const f=setup(),expected=buildRewardQaDeadlineData(f.data,next),tx=f.txFor(expected);
 if(change==="campaign-capacity")tx.outputs[0].capacity--;
 if(change==="campaign-funding"){tx.outputs[0].capacity+=CKB;tx.outputs[1].capacity-=CKB;}
 if(change==="other-output")tx.outputs[1].lock=ccc.Script.from({...f.actor,args:"0xabcd"});
 if(change==="token-input"){f.plain.cellOutput.type=ccc.Script.from({...f.actor,args:h(5)});}
 if(change==="other-campaign")tx.outputsData[0]=f.campaignCell.outputData;
 if(change==="fee")tx.outputs[1].capacity-=2n*CKB;
 if(change==="duplicate-input")tx.inputs.push(tx.inputs[1].clone());
 await expect(assertRewardQaDeadlineTransaction(f.signer,tx,f.snapshot,expected)).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();
});

test("reuses the original service with a bound campaign, signs/sends once and saves the receipt before RPC",async()=>{
 const f=setup(),review=reviewRewardQaDeadline(f.snapshot,next);expect(f.signOnly).not.toHaveBeenCalled();
 f.rawSend.mockImplementation(async tx=>{expect(readRewardQaDeadlineReceipt(f.actorHash,f.campaignId,f.storage)?.transactionHash).toBe(ccc.Transaction.from(tx).hash());return ccc.Transaction.from(tx).hash();});
 const hash=await submitRewardQaDeadline(f.signer,review,()=>true,jest.fn(),f.storage);
 expect(createCreationCampaignService).toHaveBeenCalledTimes(1);expect(f.signOnly).toHaveBeenCalledTimes(1);expect(f.rawSend).toHaveBeenCalledTimes(1);
 expect(readRewardQaDeadlineReceipt(f.actorHash,f.campaignId,f.storage)?.transactionHash).toBe(hash);
 await expect(submitRewardQaDeadline(f.signer,review,()=>true,jest.fn(),f.storage)).rejects.toThrow(/already submitted/);expect(f.signOnly).toHaveBeenCalledTimes(1);
});

test("permits original unsigned preparation before fee/change completion, then checks the final fee before signing",async()=>{
 const f=setup();
 jest.mocked(createCreationCampaignService).mockImplementation(signer=>({updateCampaign:async(data:Parameters<typeof buildRewardQaDeadlineData>[0])=>{const tx=f.txFor(data),change=tx.outputs.pop()!,changeData=tx.outputsData.pop()!;await expect(assertRewardQaDeadlineTransaction(f.signer,tx,f.snapshot,data)).rejects.toThrow(/maximum fee/);await signer.prepareTransaction(tx);expect(f.signOnly).not.toHaveBeenCalled();tx.outputs.push(change);tx.outputsData.push(changeData);return signer.sendTransaction(tx);}} as never));
 await submitRewardQaDeadline(f.signer,reviewRewardQaDeadline(f.snapshot,next),()=>true,jest.fn(),f.storage);expect(f.signOnly).toHaveBeenCalledTimes(1);expect(f.rawSend).toHaveBeenCalledTimes(1);
});

test.each(["page","permissions","outpoint","live-state","code"])("a stale %s blocks before the wallet request",async change=>{
 const f=setup(),review=reviewRewardQaDeadline(f.snapshot,next);
 if(change==="permissions")f.snapshot.capabilities.canEditCampaign=false;
 if(change==="outpoint"){f.snapshot.campaignCell=f.campaignCell.clone();f.snapshot.campaignCell.outPoint.txHash=h(99);}
 if(change==="live-state")f.lives.delete(f.point(f.campaignCell.outPoint));
 if(change==="code"){const code=f.runtime.current.testnet.ckboostCampaignType!;f.lives.get(f.point({txHash:code.transactionHash,index:code.index}))!.outputData="0xeeee";}
 await expect(submitRewardQaDeadline(f.signer,review,()=>change!=="page",jest.fn(),f.storage)).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});

test("unknown broadcast keeps a durable receipt and prevents another signature after reload",async()=>{
 const f=setup(),review=reviewRewardQaDeadline(f.snapshot,next);f.rawSend.mockRejectedValue(new Error("RPC timed out"));
 await expect(submitRewardQaDeadline(f.signer,review,()=>true,jest.fn(),f.storage)).rejects.toThrow(/timed out/);
 expect(readRewardQaDeadlineReceipt(f.actorHash,f.campaignId,f.storage)).not.toBeNull();
 await expect(submitRewardQaDeadline(f.signer,review,()=>true,jest.fn(),f.storage)).rejects.toThrow(/already submitted/);expect(f.signOnly).toHaveBeenCalledTimes(1);expect(f.rawSend).toHaveBeenCalledTimes(1);
});

test("a legacy service fee retry cannot open a second signature after the first raw send",async()=>{
 const f=setup();f.rawSend.mockRejectedValue(Error("PoolRejectedTransactionByMinFeeRate"));
 jest.mocked(createCreationCampaignService).mockImplementation(signer=>({updateCampaign:async(data:Parameters<typeof buildRewardQaDeadlineData>[0])=>{const tx=f.txFor(data);try{return await signer.sendTransaction(tx);}catch{return await signer.sendTransaction(tx);}}} as never));
 await expect(submitRewardQaDeadline(f.signer,reviewRewardQaDeadline(f.snapshot,next),()=>true,jest.fn(),f.storage)).rejects.toThrow(/No automatic retry/);
 expect(f.signOnly).toHaveBeenCalledTimes(1);expect(f.rawSend).toHaveBeenCalledTimes(1);
});

test("storage failure blocks RPC, and a permission change while signing blocks broadcast",async()=>{
 const first=setup(),review=reviewRewardQaDeadline(first.snapshot,next);
 await expect(submitRewardQaDeadline(first.signer,review,()=>true,jest.fn(),{...first.storage,setItem:()=>{throw Error("storage unavailable");}})).rejects.toThrow(/storage/);expect(first.rawSend).not.toHaveBeenCalled();
 const f=setup();f.signOnly.mockImplementation(async tx=>{f.snapshot.capabilities.canEditCampaign=false;return tx;});
 await expect(submitRewardQaDeadline(f.signer,reviewRewardQaDeadline(f.snapshot,next),()=>true,jest.fn(),f.storage)).rejects.toThrow(/accepted Edit reviewer/);expect(f.rawSend).not.toHaveBeenCalled();
});
