import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {rewardQaFixture,h,CKB} from "./reward-qa.fixture";
import {readCreationAuthorization} from "../creation-authorization";
import {readWorkflowFunding} from "../reward-workflow-funding";
import {readConfirmedRewardWorkflowCode,rewardWorkflowPoolScript,workflowOperatorLock} from "../reward-workflow-code";
import {qaCompletionTokenDependency} from "../qa-completion-token";
import {QA_UDT_CODE_PIN,QA_UDT_TYPE_SCRIPT} from "../qa-udt-setup";
import {encodeRewardWorkflow,type WorkflowState} from "../reward-workflow-codec";
import {readEmptyWorkflowTokenKind,parseWorkflowQaudt,readWorkflowQaudt,prepareWorkflowQaudt,validateWorkflowQaudt,describeWorkflowQaudtClaim,workflowQaudtAction} from "../reward-workflow-qaudt";
import {verifyOriginalClaimPins} from "../completion-claim-code";
import {workflowTokenScript,workflowTokenLabel} from "../reward-workflow-token";
jest.mock("../completion-claim-code",()=>({verifyOriginalClaimPins:jest.fn()}));
let mockRuntime:unknown;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("../creation-authorization",()=>({...jest.requireActual("../creation-authorization"),readCreationAuthorization:jest.fn()}));
jest.mock("../reward-workflow-funding",()=>({...jest.requireActual("../reward-workflow-funding"),readWorkflowFunding:jest.fn()}));
jest.mock("../reward-workflow-code",()=>({...jest.requireActual("../reward-workflow-code"),readConfirmedRewardWorkflowCode:jest.fn()}));
jest.mock("../qa-completion-token",()=>({qaCompletionTokenDependency:jest.fn()}));
jest.mock("@/lib/pending-transactions",()=>({registerPendingTransaction:jest.fn()}));
function fixture(){
 const actor=workflowOperatorLock(),f=rewardQaFixture(actor);mockRuntime=f.runtime;f.plain.cellOutput.capacity=2000n*CKB;f.snapshot.protocolData.campaigns_approved=[f.campaignId];f.snapshot.protocolData.protocol_config.script_code_hashes.accepted_udt_type_scripts=[ccc.Script.from(QA_UDT_TYPE_SCRIPT)];
 const script=rewardWorkflowPoolScript(f.campaignCell.cellOutput.type!),qaudt=ccc.Script.from(QA_UDT_TYPE_SCRIPT),state:WorkflowState={owner:actor.hash(),revision:0n,concluded:false,assets:["0x",ccc.hexFrom(qaudt.toBytes())],quotas:[{quest:1,balances:[0n,0n]}],reviewers:[],awards:[]};
 const pool=ccc.Cell.from({outPoint:{txHash:h(10),index:0},cellOutput:{lock:script,type:script},outputData:encodeRewardWorkflow(state)}),wallet=ccc.Cell.from({outPoint:{txHash:h(11),index:0},cellOutput:{lock:actor,type:qaudt},outputData:ccc.hexFrom(ccc.numToBytes(1000n,16))});
 let escrow:ccc.Cell|null=null;const known=new Map<string,unknown>();
 function sync(){f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(f.snapshot.protocolData));pool.outputData=encodeRewardWorkflow(state);pool.cellOutput.capacity=ccc.CellOutput.from({lock:script,type:script},pool.outputData).capacity;f.lives.set(f.point(pool.outPoint),pool);f.lives.set(f.point(wallet.outPoint),wallet);if(escrow){escrow.outputData=ccc.hexFrom(ccc.numToBytes(state.quotas[0].balances[1],16));f.lives.set(f.point(escrow.outPoint),escrow);}}
 function funded(n=10n){state.quotas[0].balances[1]=n;escrow=ccc.Cell.from({outPoint:{txHash:h(12),index:0},cellOutput:{lock:script,type:qaudt},outputData:ccc.hexFrom(ccc.numToBytes(n,16))});sync();}
 function ended(n=10n,reserved=0n){funded(n);state.concluded=true;if(reserved)state.awards=[{quest:1,user:h(321),lock:ccc.hexFrom(actor.toBytes()),rank:1,amounts:[0n,reserved],mainnetCkb:0n,claimed:false}];sync();}
 jest.mocked(readCreationAuthorization).mockImplementation(async()=>f.snapshot);jest.mocked(readWorkflowFunding).mockImplementation(async()=>({snapshot:f.snapshot,pool,state,sourceOutPoint:ccc.hexFrom(pool.outPoint.toBytes())} as Awaited<ReturnType<typeof readWorkflowFunding>>));
 jest.mocked(readConfirmedRewardWorkflowCode).mockResolvedValue({cell:f.plain,confirmations:6});jest.mocked(qaCompletionTokenDependency).mockResolvedValue({outPoint:QA_UDT_CODE_PIN.outPoint,depType:"code"});
 Object.assign(f.client,{getTransactionNoCache:jest.fn(async(hash:string)=>known.get(hash)),estimateCycles:jest.fn(async()=>1_000_000n),getHeaderByNumberNoCache:jest.fn(async()=>({hash:h(90)})),getTipHeader:jest.fn(async()=>({number:105n})),findCells:async function*(query:{script:ccc.ScriptLike}){if(ccc.Script.from(query.script).eq(script)){yield pool;if(escrow)yield escrow;}else{yield f.plain;yield wallet;}}});sync();
 return {...f,state,pool,wallet,script,qaudt,known,sync,funded,ended,get escrow(){return escrow;},preview:(operation:"fund"|"conclude"|"reclaim"|"claim"="fund",quest=1,amount="10")=>prepareWorkflowQaudt(f.signer,f.campaignId,operation,quest,amount)};
}
beforeEach(()=>jest.clearAllMocks());
test("the last wallet check runs after canonical confirmation and before archiving the token receipt", async () => {
  const f = fixture();
  f.ended(10n,5n);
  const preview = await f.preview("claim",0,"0");
  const saved = await workflowQaudtAction.sign(f.signer,preview,()=>true,f.storage);
  const read = () => workflowQaudtAction.read(f.campaignId,saved.actorLockHash,f.storage);
  f.known.set(saved.transactionHash,{
    status:"committed", transaction:ccc.Transaction.fromBytes(saved.transactionHex), blockNumber:100n, blockHash:h(90),
  });
  let active = true;
  const archive = (check:()=>Promise<void>) =>
    workflowQaudtAction.archiveConfirmed(f.client,saved,()=>active,f.storage,check);
  await expect(archive(async()=>{ throw Error("Wallet disconnected"); })).rejects.toThrow("Wallet disconnected");
  expect(read()).toEqual(saved);
  await expect(archive(async()=>{ active=false; })).rejects.toThrow();
  expect(read()).toEqual(saved);
  active = true;
  await archive(async()=>{ expect(read()).toEqual(saved); });
  expect(read()).toBeNull();
  expect(f.rawSend).not.toHaveBeenCalled();
});
test("whole-unit parsing conserves all 128 bits and rejects incomplete/overflow inputs",()=>{expect(parseWorkflowQaudt(((1n<<128n)-1n).toString())).toBe((1n<<128n)-1n);for(const v of ["0","01","1.0","-1","1e2"," 1",(1n<<128n).toString()])expect(()=>parseWorkflowQaudt(v)).toThrow();});
test("large deposit and liability-preserving reclaim use the full sixteen-byte amount",async()=>{const f=fixture(),large=(1n<<100n)+123n;f.wallet.outputData=ccc.hexFrom(ccc.numToBytes(large+10n,16));const p=await f.preview("fund",1,large.toString()),v=validateWorkflowQaudt(p);expect(ccc.numFromBytes(v.tx.outputsData[1])).toBe(large);expect(ccc.numFromBytes(v.tx.outputsData[2])).toBe(10n);const g=fixture();g.ended(large,1n<<90n);const q=await g.preview("reclaim",0,"0"),w=validateWorkflowQaudt(q);expect(BigInt(q.amountUnits)).toBe(large-(1n<<90n));expect(ccc.numFromBytes(w.tx.outputsData[1])).toBe(1n<<90n);});
test("new escrow deposit is exact and retains the entire wallet token-cell storage",async()=>{const f=fixture(),p=await f.preview(),v=validateWorkflowQaudt(p);expect(v.after.quotas[0].balances[1]).toBe(10n);expect(v.tx.outputs[0].capacity).toBe(f.pool.cellOutput.capacity);expect(p.newStorageShannons).toBe(v.tx.outputs[1].capacity.toString());expect(ccc.numFromBytes(v.tx.outputsData[2])).toBe(990n);expect(v.tx.outputs[2].capacity).toBe(f.wallet.cellOutput.capacity);expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();});
test("top-up preserves a continuing escrow's capacity and all other quotas/permissions",async()=>{const f=fixture();f.funded(25n);f.escrow!.cellOutput.capacity+=100n*CKB;const p=await f.preview(),v=validateWorkflowQaudt(p);expect(v.tx.outputs[1].capacity).toBe(f.escrow!.cellOutput.capacity);expect(p.newStorageShannons).toBe("0");expect(p.balanceAfter).toBe("35");expect(v.after.reviewers).toEqual(f.state.reviewers);});
test("no-winner conclusion preserves token inputs/outputs and every storage capacity",async()=>{const f=fixture();f.funded();const p=await f.preview("conclude",0,"0"),v=validateWorkflowQaudt(p);expect(v.after.concluded).toBe(true);expect(v.after.awards).toEqual([]);expect(v.tx.outputs[1].eq(f.escrow!.cellOutput)).toBe(true);expect(v.tx.outputsData[1]).toBe(f.escrow!.outputData);expect(p.newStorageShannons).toBe("0");expect(p.amountUnits).toBe("0");});
test("refund returns only unused QAUDT to the original owner and preserves winner liabilities",async()=>{const f=fixture();f.ended(25n,10n);const p=await f.preview("reclaim",0,"0"),v=validateWorkflowQaudt(p);expect(p.amountUnits).toBe("15");expect(p.balanceAfter).toBe("10");expect(ccc.numFromBytes(v.tx.outputsData[2])).toBe(15n);expect(v.tx.outputs[2].lock.eq(f.actor)).toBe(true);expect(v.tx.outputs[1].capacity).toBe(f.escrow!.cellOutput.capacity);expect(v.after.awards).toEqual(f.state.awards);expect(v.after.reviewers).toEqual(f.state.reviewers);expect(v.tx.outputs[0].capacity).toBe(f.pool.cellOutput.capacity);});
test("full refund retains a zero-token escrow and never returns its storage as a prize",async()=>{const f=fixture();f.ended();const p=await f.preview("reclaim",0,"0"),v=validateWorkflowQaudt(p);expect(p.amountUnits).toBe("10");expect(ccc.numFromBytes(v.tx.outputsData[1])).toBe(0n);expect(v.tx.outputs[1].capacity).toBe(f.escrow!.cellOutput.capacity);expect(v.tx.outputs[1].type?.eq(f.qaudt)).toBe(true);expect(v.tx.outputs.at(-1)!.capacity).toBe(f.plain.cellOutput.capacity-BigInt(p.newStorageShannons)-100_000n);});
test("a third-party admin cannot redirect the original owner's unused QAUDT",async()=>{const f=fixture();f.ended();const {ConnectedTypeID}=await import("ssri-ckboost/types"),owner=h(200);f.state.owner=owner;f.campaignCell.cellOutput.lock.args=ccc.hexFrom(ConnectedTypeID.encode({type_id:owner,connected_key:f.runtime.protocol.typeHash}));f.sync();expect((await readWorkflowQaudt(f.signer,f.campaignId)).canReclaim).toBe(false);await expect(f.preview("reclaim",0,"0")).rejects.toThrow(/original owner/);expect(f.signOnly).not.toHaveBeenCalled();});
test("delisting denies deposits but keeps already-funded assets reclaimable with pinned code",async()=>{const f=fixture();f.ended();f.snapshot.protocolData.protocol_config.script_code_hashes.accepted_udt_type_scripts=[];f.sync();await f.preview("reclaim",0,"0");expect(qaCompletionTokenDependency).toHaveBeenLastCalledWith(f.client,f.protocolCell,f.qaudt,{requireAccepted:false});f.state.concluded=false;f.sync();await expect(f.preview()).rejects.toThrow(/accepted/);});
test.each(["runtime","nonowner","open-refund","zero-unused","foreign-balance","missing-asset","missing-code","spent-input","escrow-amount","wrong-token"])("fails closed without signing for %s",async mode=>{const f=fixture();f.ended(10n,mode==="zero-unused"?10n:0n);if(mode==="runtime")mockRuntime=null;if(mode==="nonowner"){f.state.owner=h(200);f.sync();}if(mode==="open-refund"){f.state.concluded=false;f.sync();}if(mode==="foreign-balance"){f.state.quotas[0].balances[0]=1n;f.sync();}if(mode==="missing-asset"){f.state.assets[1]=ccc.hexFrom(ccc.Script.from({...QA_UDT_TYPE_SCRIPT,args:h(200)}).toBytes());f.sync();}if(mode==="missing-code")jest.mocked(qaCompletionTokenDependency).mockResolvedValue(null);if(mode==="spent-input")f.lives.delete(f.point(f.plain.outPoint));if(mode==="escrow-amount")f.escrow!.outputData=ccc.hexFrom(ccc.numToBytes(11n,16));if(mode==="wrong-token")f.escrow!.cellOutput.type!.args=h(200);await expect(f.preview("reclaim",0,"0")).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();});
test.each(["recipient","payout","escrow-storage","state-storage","deps","extra-input","fee","signature","amount-label"])("closed validator rejects %s",async mode=>{const f=fixture();f.ended();const p=await f.preview("reclaim",0,"0"),tx=ccc.Transaction.fromBytes(p.transactionHex);if(mode==="recipient")tx.outputs[2].lock.args="0x12";if(mode==="payout")tx.outputsData[2]=ccc.hexFrom(ccc.numToBytes(11n,16));if(mode==="escrow-storage")tx.outputs[1].capacity--;if(mode==="state-storage")tx.outputs[0].capacity--;if(mode==="deps")tx.cellDeps.pop();if(mode==="extra-input")tx.addInput({previousOutput:{txHash:h(50),index:0}});if(mode==="fee")tx.outputs.at(-1)!.capacity--;if(mode==="signature")tx.witnesses[0]="0x12";if(mode==="amount-label")p.amountUnits="11";expect(()=>validateWorkflowQaudt({...p,transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes())})).toThrow();});
test("durable receipt precedes raw broadcast and an uncertain acknowledgement cannot resend",async()=>{const f=fixture();f.ended();const p=await f.preview("reclaim",0,"0");await workflowQaudtAction.sign(f.signer,p,()=>true,f.storage);f.rawSend.mockImplementation(async()=>{expect(workflowQaudtAction.read(f.campaignId,p.actorLockHash,f.storage)?.phase).toBe("broadcast-attempted");throw Error("lost ACK");});await expect(workflowQaudtAction.broadcast(f.signer,f.campaignId,p.actorLockHash,()=>true,f.storage)).rejects.toThrow("lost ACK");await expect(workflowQaudtAction.broadcast(f.signer,f.campaignId,p.actorLockHash,()=>true,f.storage)).rejects.toThrow(/no unsubmitted/i);expect(f.rawSend).toHaveBeenCalledTimes(1);});
test("fresh permission/code/input checks apply again before the wallet and at raw send",async()=>{const f=fixture();f.ended();const p=await f.preview("reclaim",0,"0");f.state.concluded=false;f.sync();await expect(workflowQaudtAction.sign(f.signer,p,()=>true,f.storage)).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();const g=fixture();g.ended();const q=await g.preview("reclaim",0,"0");await workflowQaudtAction.sign(g.signer,q,()=>true,g.storage);g.client.estimateCycles=jest.fn(async()=>{g.lives.delete(g.point(g.plain.outPoint));return 1n;})as never;await expect(workflowQaudtAction.broadcast(g.signer,g.campaignId,q.actorLockHash,()=>true,g.storage)).rejects.toThrow();expect(g.rawSend).not.toHaveBeenCalled();});
test("read-only zero-unused state does not offer a refund",async()=>{const f=fixture();f.ended(10n,10n);expect((await readWorkflowQaudt(f.signer,f.campaignId)).canReclaim).toBe(false);});
test("winner claim pays only the fixed 5-QAUDT bonus, marking it claimed and preserving unused funds and all continuing storage",async()=>{
 const f=fixture();f.ended(10n,5n);const p=await f.preview("claim",0,"0"),v=validateWorkflowQaudt(p);expect(p.amountUnits).toBe("5");expect(p.balanceAfter).toBe("5");expect(p.newStorageShannons).toBe(String(144n*CKB));expect(v.after.awards[0]).toEqual({...f.state.awards[0],claimed:true});expect(v.after.quotas[0].balances).toEqual([0n,5n]);expect(v.after.revision).toBe(f.state.revision+1n);expect(v.tx.outputs[0].capacity).toBe(f.pool.cellOutput.capacity);expect(v.tx.outputs[1].capacity).toBe(f.escrow!.cellOutput.capacity);expect(ccc.numFromBytes(v.tx.outputsData[1])).toBe(5n);expect(v.tx.outputs[2].lock.eq(f.actor)).toBe(true);expect(ccc.numFromBytes(v.tx.outputsData[2])).toBe(5n);expect(v.tx.outputs.at(-1)!.capacity).toBe(f.plain.cellOutput.capacity-144n*CKB-100_000n);expect(describeWorkflowQaudtClaim(p).awards).toMatchObject([{quest:1,rank:1,amountUnits:"5"}]);expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("a frozen non-owner/non-editor winner can claim without a current profile and other winner liabilities remain",async()=>{
 const f=fixture(),recipient=ccc.Script.from({...f.actor,args:`0x12${"33".repeat(20)}00`});f.ended(30n,5n);f.state.awards[0].lock=ccc.hexFrom(recipient.toBytes());f.state.awards.push({...f.state.awards[0],user:h(322),rank:2,lock:ccc.hexFrom(f.actor.toBytes()),amounts:[0n,10n]});f.snapshot.lockHash=recipient.hash();f.plain.cellOutput.lock=recipient;f.signer.getRecommendedAddressObj=async()=>ccc.Address.fromScript(recipient,f.client);f.snapshot.capabilities.roles.admin=false;f.sync();const read=await readWorkflowQaudt(f.signer,f.campaignId);expect(read.canDeposit).toBe(false);expect(read.canReclaim).toBe(false);expect(read.canClaim).toBe(true);expect(read.claimable).toBe(5n);const p=await f.preview("claim",0,"0"),v=validateWorkflowQaudt(p);expect(v.after.awards[0].claimed).toBe(true);expect(v.after.awards[1].claimed).toBe(false);expect(v.remaining).toBe(25n);expect(v.tx.outputs[2].lock.eq(recipient)).toBe(true);expect(v.after.awards[1]).toEqual(f.state.awards[1]);expect(describeWorkflowQaudtClaim(p).address).toBe(ccc.Address.fromScript(recipient,f.client).toString());
});
test("claim retains all 128 token bits; claiming the entire pool leaves a zero escrow with full storage",async()=>{
 const f=fixture(),max=(1n<<128n)-1n;f.ended(max,max);const p=await f.preview("claim",0,"0"),v=validateWorkflowQaudt(p);expect(p.amountUnits).toBe(max.toString());expect(ccc.numFromBytes(v.tx.outputsData[2])).toBe(max);expect(ccc.numFromBytes(v.tx.outputsData[1])).toBe(0n);expect(v.tx.outputs[1].capacity).toBe(f.escrow!.cellOutput.capacity);expect(v.after.awards[0].claimed).toBe(true);
});
test("one claim includes at most sixteen eligible awards; later awards remain reserved",async()=>{
 const f=fixture();f.ended(30n,1n);f.state.awards=Array.from({length:17},(_,i)=>({...f.state.awards[0],user:h(400+i),rank:0}));f.sync();const loaded=await readWorkflowQaudt(f.signer,f.campaignId);expect(loaded.claimable).toBe(16n);expect(loaded.claimableAwards).toHaveLength(17);const p=await f.preview("claim",0,"0"),v=validateWorkflowQaudt(p);expect(v.amount).toBe(16n);expect(v.after.awards.filter(a=>a.claimed)).toHaveLength(16);expect(v.after.awards[16].claimed).toBe(false);expect(v.remaining).toBe(14n);
});
test.each(["open","already claimed","wrong wallet","zero bonus","missing code","spent escrow"])("claim fails before signing for %s",async mode=>{
 const f=fixture();f.ended(10n,5n);if(mode==="open"){f.state.concluded=false;f.state.awards=[];}if(mode==="already claimed")f.state.awards[0].claimed=true;if(mode==="wrong wallet")f.state.awards[0].lock=ccc.hexFrom(ccc.Script.from({...f.actor,args:`0x12${"55".repeat(20)}00`}).toBytes());if(mode==="zero bonus")f.state.awards[0].amounts=[0n,0n];f.sync();if(mode==="missing code")jest.mocked(qaCompletionTokenDependency).mockResolvedValue(null);if(mode==="spent escrow")f.lives.delete(f.point(f.escrow!.outPoint));await expect(f.preview("claim",0,"0")).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("delisting and mutable profile data cannot redirect or block an existing funded winner claim",async()=>{
 const f=fixture();f.ended(10n,5n);f.snapshot.protocolData.protocol_config.script_code_hashes.accepted_udt_type_scripts=[];f.sync();await f.preview("claim",0,"0");expect(qaCompletionTokenDependency).toHaveBeenLastCalledWith(f.client,f.protocolCell,f.qaudt,{requireAccepted:false});
});
test.each(["recipient","payout","claimed","budget","operation","state-storage","escrow-storage","deps","fee"])("claim body rejects changed %s even under a new raw hash",async mode=>{
 const f=fixture();f.ended(10n,5n);const p=await f.preview("claim",0,"0"),tx=ccc.Transaction.fromBytes(p.transactionHex);if(mode==="recipient")tx.outputs[2].lock.args="0x12";if(mode==="payout")tx.outputsData[2]=ccc.hexFrom(ccc.numToBytes(6n,16));if(mode==="claimed"||mode==="budget"){const {decodeRewardWorkflow}=await import("../reward-workflow-codec"),s=decodeRewardWorkflow(tx.outputsData[0]);if(mode==="claimed")s.awards[0].claimed=false;else s.quotas[0].balances[1]=4n;tx.outputsData[0]=encodeRewardWorkflow(s);}if(mode==="operation")p.operation="reclaim";if(mode==="state-storage")tx.outputs[0].capacity--;if(mode==="escrow-storage")tx.outputs[1].capacity--;if(mode==="deps")tx.cellDeps.pop();if(mode==="fee")tx.outputs.at(-1)!.capacity--;expect(()=>validateWorkflowQaudt({...p,transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes())})).toThrow();
});
test("lost claim acknowledgement is never resent and stale eligibility is checked before signing",async()=>{
 const f=fixture();f.ended(10n,5n);const p=await f.preview("claim",0,"0");f.state.awards[0].claimed=true;f.sync();await expect(workflowQaudtAction.sign(f.signer,p,()=>true,f.storage)).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();const g=fixture();g.ended(10n,5n);const q=await g.preview("claim",0,"0");await workflowQaudtAction.sign(g.signer,q,()=>true,g.storage);g.rawSend.mockRejectedValue(Error("lost claim ACK"));await expect(workflowQaudtAction.broadcast(g.signer,g.campaignId,q.actorLockHash,()=>true,g.storage)).rejects.toThrow("lost claim ACK");await expect(workflowQaudtAction.broadcast(g.signer,g.campaignId,q.actorLockHash,()=>true,g.storage)).rejects.toThrow(/no unsubmitted/i);expect(g.rawSend).toHaveBeenCalledTimes(1);
});

function pointsFixture(ended = false) {
  const f = fixture(), points = workflowTokenScript("points");
  Object.assign(f.client, {url: f.runtime.rpcUrl});
  const codes = f.snapshot.protocolData.protocol_config.script_code_hashes;
  codes.ckb_boost_points_udt_type_code_hash = points.codeHash;
  codes.accepted_udt_type_scripts = [];
  f.state.assets[1] = ccc.hexFrom(points.toBytes());
  f.wallet.cellOutput.type = points.clone();
  if (ended) {
    f.ended(10n, 6n);
    f.escrow!.cellOutput.type = points.clone();
  }
  f.sync();
  const preparePoints = (operation: "fund" | "conclude" | "claim" | "reclaim", amount = "0") =>
    prepareWorkflowQaudt(f.signer, f.campaignId, operation, operation === "fund" ? 1 : 0, amount, () => true, "points");
  return Object.assign(f, {points, preparePoints});
}

test("Points funding transfers existing units, preserves storage and uses the reviewed dependency", async () => {
  const f = pointsFixture(), large = (1n << 110n) + 99n;
  const code = f.runtime.current.testnet.ckboostPointsUdt!;
  f.wallet.outputData = ccc.hexFrom(ccc.numToBytes(large + 1n, 16));
  const loaded = await readWorkflowQaudt(f.signer, f.campaignId, () => true, "points");
  expect(loaded).toMatchObject({tokenKind: "points", tokenIndex: 1, total: 0n, canDeposit: true});
  const p = await f.preparePoints("fund", large.toString()), v = validateWorkflowQaudt(p);
  expect(p.tokenKind).toBe("points");
  expect(v.tx.outputs[1].type?.eq(f.points)).toBe(true);
  expect(v.tx.outputs[2].type?.eq(f.points)).toBe(true);
  expect(v.tx.outputs[2].capacity).toBe(f.wallet.cellOutput.capacity);
  expect(ccc.numFromBytes(v.tx.outputsData[1])).toBe(large);
  expect(ccc.numFromBytes(v.tx.outputsData[2])).toBe(1n);
  expect(v.tx.cellDeps[3].outPoint.eq({txHash: code.transactionHash, index: code.index})).toBe(true);
  expect(verifyOriginalClaimPins).toHaveBeenCalledWith(f.client, [{
    typeHash: code.typeHash, dataHash: code.dataHash, byteLength: code.contractSize,
    outPoint: {txHash: code.transactionHash, index: code.index},
  }], expect.any(Function));
  expect(qaCompletionTokenDependency).not.toHaveBeenCalled();
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

test.each(["claim", "reclaim"] as const)("Points %s leaves a separate declaration unchanged and creates no external output", async operation => {
  const f = pointsFixture(true);
  f.state.awards[0].mainnetCkb = 25000001n;
  f.sync();
  const loaded = await readWorkflowQaudt(f.signer, f.campaignId, () => true, "points");
  expect(loaded).toMatchObject({claimable:6n, unused:4n, reserved:6n});
  const p = await f.preparePoints(operation), v = validateWorkflowQaudt(p);
  expect(v.tx.outputs).toHaveLength(4);
  expect(v.tx.outputs[2].type?.eq(f.points)).toBe(true);
  expect(ccc.numFromBytes(v.tx.outputsData[2])).toBe(operation === "claim" ? 6n : 4n);
  expect(v.tx.outputs[3].capacity).toBe(f.plain.cellOutput.capacity - v.storage - BigInt(p.feeShannons));
  expect(v.after.awards[0]).toMatchObject({mainnetCkb:25000001n, claimed:operation === "claim"});
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

test("a declaration without an in-pool allocation cannot produce a claim or reduce the refundable amount", async () => {
  const f = pointsFixture(true);
  f.state.awards[0].mainnetCkb = 25000001n;
  f.state.awards[0].amounts[1] = 0n;
  f.sync();
  const loaded = await readWorkflowQaudt(f.signer, f.campaignId, () => true, "points");
  expect(loaded).toMatchObject({claimable:0n, unused:10n, reserved:0n, canClaim:false, canReclaim:true});
  await expect(f.preparePoints("claim")).rejects.toThrow();
  const {after, tx} = validateWorkflowQaudt(await f.preparePoints("reclaim"));
  expect(ccc.numFromBytes(tx.outputsData[2])).toBe(10n);
  expect(after.awards[0]).toMatchObject({mainnetCkb:25000001n, claimed:false});
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

test.each(["claim", "reclaim"] as const)("Points %s preserves storage and pays only the frozen liability or surplus", async operation => {
  const f = pointsFixture(true);
  const loaded = await readWorkflowQaudt(f.signer, f.campaignId, () => true, "points");
  expect(loaded).toMatchObject({claimable: 6n, unused: 4n, canClaim: true, canReclaim: true});
  const p = await f.preparePoints(operation), v = validateWorkflowQaudt(p);
  const paid = operation === "claim" ? 6n : 4n;
  expect(v.tx.outputs[1].capacity).toBe(f.escrow!.cellOutput.capacity);
  expect(v.tx.outputs[1].type?.eq(f.points)).toBe(true);
  expect(v.tx.outputs[2].type?.eq(f.points)).toBe(true);
  expect(v.tx.outputs[2].lock.eq(f.actor)).toBe(true);
  expect(ccc.numFromBytes(v.tx.outputsData[1])).toBe(10n - paid);
  expect(ccc.numFromBytes(v.tx.outputsData[2])).toBe(paid);
  expect(v.after.awards[0].claimed).toBe(operation === "claim");
  if (operation === "claim") expect(describeWorkflowQaudtClaim(p).awards[0].amountUnits).toBe("6");
});

test.each(["insufficient", "wallet script", "protocol", "network", "rpc", "code", "mixed", "unknown", "escrow", "spent", "changed deployment", "approval"])(
  "Points blocks %s before the wallet", async mode => {
    const f = pointsFixture(mode === "escrow");
    if (mode === "insufficient") f.wallet.outputData = ccc.hexFrom(ccc.numToBytes(9n, 16));
    if (mode === "wallet script") f.wallet.cellOutput.type = f.qaudt;
    if (mode === "protocol") f.snapshot.protocolData.protocol_config.script_code_hashes.ckb_boost_points_udt_type_code_hash = h(999);
    if (mode === "network") Object.assign(f.client, {addressPrefix: "ckb"});
    if (mode === "rpc") Object.assign(f.client, {url: "https://example.invalid"});
    if (mode === "code") jest.mocked(verifyOriginalClaimPins).mockRejectedValueOnce(Error("spent code"));
    if (mode === "mixed") f.state.quotas[0].balances[0] = 1n;
    if (mode === "unknown") f.state.assets[1] = ccc.hexFrom(f.qaudt.toBytes());
    if (mode === "escrow") f.escrow!.cellOutput.type = f.qaudt;
    if (mode === "changed deployment") f.runtime.current.testnet.ckboostPointsUdt!.transactionHash = h(124);
    if (mode === "approval") f.snapshot.protocolData.protocol_config.admin_lock_hash_vec = [];
    f.sync();
    if (mode === "spent") f.lives.delete(f.point(f.wallet.outPoint));
    await expect(f.preparePoints(mode === "escrow" ? "claim" : "fund", "10")).rejects.toThrow();
    expect(f.signOnly).not.toHaveBeenCalled();
    expect(f.rawSend).not.toHaveBeenCalled();
  });

test("absent v1 kinds mean QAUDT only and neither the receipt nor dependency can be relabelled", async () => {
  const legacy = fixture(), old = await legacy.preview();
  expect(old.tokenKind).toBeUndefined();
  expect(workflowTokenLabel()).toBe("QAUDT");
  expect(workflowTokenLabel("points")).toBe("Points");
  expect(validateWorkflowQaudt({...old, tokenKind: "qaudt"}).tx.hash()).toBe(old.transactionHash);
  for (const tokenKind of ["points", null, "other"]) {
    expect(() => validateWorkflowQaudt({...old, tokenKind: tokenKind as never})).toThrow();
  }
  const f = pointsFixture(), p = await f.preparePoints("fund", "10");
  expect(() => validateWorkflowQaudt({...p, tokenKind: undefined})).toThrow();
  const tx = ccc.Transaction.fromBytes(p.transactionHex);
  tx.cellDeps[3].outPoint = ccc.OutPoint.from(QA_UDT_CODE_PIN.outPoint);
  expect(() => validateWorkflowQaudt({...p, transactionHash: tx.hash(), transactionHex: ccc.hexFrom(tx.toBytes())})).toThrow();
  await workflowQaudtAction.sign(f.signer, p, () => true, f.storage);
  expect(workflowQaudtAction.read(f.campaignId, p.actorLockHash, f.storage)?.tokenKind).toBe("points");
  await expect(workflowQaudtAction.sign(f.signer, old, () => true, f.storage)).rejects.toThrow(/already saved/);
  expect(f.signOnly).toHaveBeenCalledTimes(1);
});

test("Points deployment is checked again after preparation and before sending a saved signature", async () => {
  const f = pointsFixture(), p = await f.preparePoints("fund", "10");
  f.prepare.mockImplementationOnce(async tx => {
    jest.mocked(verifyOriginalClaimPins).mockRejectedValueOnce(Error("changed code"));
    return tx;
  });
  await expect(workflowQaudtAction.sign(f.signer, p, () => true, f.storage)).rejects.toThrow("changed code");
  expect(f.signOnly).not.toHaveBeenCalled();
  await workflowQaudtAction.sign(f.signer, p, () => true, f.storage);
  f.client.estimateCycles = jest.fn(async () => {
    jest.mocked(verifyOriginalClaimPins).mockRejectedValueOnce(Error("changed again"));
    return 1n;
  });
  await expect(workflowQaudtAction.broadcast(f.signer, f.campaignId, p.actorLockHash, () => true, f.storage)).rejects.toThrow("changed again");
  expect(f.rawSend).not.toHaveBeenCalled();
  expect(workflowQaudtAction.read(f.campaignId, p.actorLockHash, f.storage)?.phase).toBe("signed");
});

test("an empty balance distinguishes no escrow, retained QAUDT, and retained Points", async () => {
  const f = fixture(), read = () => readEmptyWorkflowTokenKind(f.client, f.pool, () => true);
  expect(await read()).toBeNull();
  f.funded(0n);
  expect(await read()).toBe("qaudt");
  f.escrow!.cellOutput.type = workflowTokenScript("points");
  expect(await read()).toBe("points");
});

test.each(["unknown", "nonzero", "wrong lock", "missing type", "stale", "multiple", "short amount", "cancelled"])(
  "zero-balance routing refuses %s", async mode => {
    const f = fixture();
    f.funded(mode === "nonzero" ? 10n : 0n);
    if (mode === "unknown") f.escrow!.cellOutput.type!.args = h(111);
    if (mode === "wrong lock") f.escrow!.cellOutput.lock = f.actor;
    if (mode === "missing type") f.escrow!.cellOutput.type = undefined;
    if (mode === "stale") f.lives.delete(f.point(f.escrow!.outPoint));
    if (mode === "multiple") Object.assign(f.client, {findCells: async function* () { yield f.escrow; yield f.escrow; }});
    if (mode === "short amount") f.escrow!.outputData = "0x";
    await expect(readEmptyWorkflowTokenKind(f.client, f.pool, () => mode !== "cancelled")).rejects.toThrow();
  });

test("Points top-up and no-winner conclusion retain escrow capacity and block aggregate uint128 overflow", async () => {
  const f = pointsFixture();
  f.funded(9n);
  f.escrow!.cellOutput.type = f.points.clone();
  f.escrow!.cellOutput.capacity += CKB;
  const topup = validateWorkflowQaudt(await f.preparePoints("fund", "10"));
  expect(topup.remaining).toBe(19n);
  expect(topup.tx.outputs[1].capacity).toBe(f.escrow!.cellOutput.capacity);
  const closed = validateWorkflowQaudt(await f.preparePoints("conclude"));
  expect(closed.after).toMatchObject({concluded: true, awards: []});
  expect(closed.tx.outputs[1].eq(f.escrow!.cellOutput)).toBe(true);
  expect(closed.tx.outputsData[1]).toBe(f.escrow!.outputData);
  f.wallet.outputData = ccc.hexFrom(ccc.numToBytes((1n << 128n) - 1n, 16));
  await expect(f.preparePoints("fund", "1")).rejects.toThrow(/balance exactly/);
});
