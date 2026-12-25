import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {encodeClaimablePoolData,decodeClaimablePoolData} from "ckb-claimable-pool-lock";
import {rewardQaFixture,h,CKB} from "./reward-qa.fixture";
import {readCreationAuthorization} from "../creation-authorization";
import {fetchProtocolCell} from "@/lib/ckb/protocol-cells";
import {verifyOriginalClaimPins} from "../completion-claim-code";
import {qaCompletionTokenDependency} from "../qa-completion-token";
import {QA_UDT_CODE_PIN,QA_UDT_TYPE_SCRIPT} from "../qa-udt-setup";
import release from "@/config/qa/reward-pool-code.json";
import {poolCodesFor,type PoolCode} from "../reward-pool-deployment";
import {getClaimablePoolLockCodeHash} from "@/lib/ckb/claimable-pool";
import {claimSteps} from "../profile-task-rewards";
import {UserService} from "@/lib/services/user-service";
import {readCompletionClaims,prepareCompletionClaim,validateCompletionClaim,describeCompletionClaim,signCompletionClaim,broadcastCompletionClaim,readCompletionClaimReceipt,checkCompletionClaim,hasArchivedCompletionClaim} from "../completion-claims";
let mockRuntime: ReturnType<typeof rewardQaFixture>["runtime"] | null;
jest.mock("@ckb-ccc/connector-react",()=>({...jest.requireActual("@ckb-ccc/core"),ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/deployment-manager",()=>({deploymentManager:{getCurrentNetwork:()=>"testnet",getContractCodeHash:(_n:string,key:string)=>mockRuntime?.current.testnet[key]?.typeHash,getContractOutPoint:(_n:string,key:string)=>{const p=mockRuntime?.current.testnet[key];return p?{txHash:p.transactionHash,index:p.index}:null;},getCurrentDeployment:(_n:string,key:string)=>mockRuntime?.current.testnet[key]}}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("../creation-authorization",()=>({...jest.requireActual("../creation-authorization"),readCreationAuthorization:jest.fn()}));
jest.mock("../completion-claim-code",()=>({verifyOriginalClaimPins:jest.fn()}));
jest.mock("../qa-completion-token",()=>({qaCompletionTokenDependency:jest.fn()}));
jest.mock("@/lib/pending-transactions",()=>({registerPendingTransaction:jest.fn()}));
function fixture(args:ccc.Hex="0x121eed0a14e8cc8d5f81e2a82abc4e8f70bc772d4400"){
 const actor=ccc.Script.from({codeHash:"0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb",hashType:"type",args}),f=rewardQaFixture(actor);mockRuntime=f.runtime;f.plain.cellOutput.capacity=2000n*CKB;
 const points=ccc.Script.from({codeHash:f.runtime.current.testnet.ckboostPointsUdt!.typeHash,hashType:"type",args:f.runtime.protocol.typeHash}),qaudt=ccc.Script.from(QA_UDT_TYPE_SCRIPT),lock=ccc.Script.from({codeHash:f.runtime.claimablePool.typeHash,hashType:"type",args:h(77)});
 const pools=[points,qaudt].map((type,i)=>ccc.Cell.from({outPoint:{txHash:h(20+i),index:0},cellOutput:{lock,type},outputData:encodeClaimablePoolData([{claimantLockHash:actor.hash(),amount:i===0?1n:100n}])}));
 const wallets:ccc.Cell[]=[ccc.Cell.from({outPoint:{txHash:h(30),index:0},cellOutput:{lock:actor,type:points},outputData:ccc.hexFrom(ccc.numToBytes(3n,16))})],known=new Map<ccc.Hex,ccc.ClientTransactionResponse>();
 const sync=()=>{for(const c of [...pools,...wallets])f.lives.set(f.point(c.outPoint),c);f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(f.snapshot.protocolData));};sync();
 Object.assign(f.client,{url:f.runtime.rpcUrl,getTransactionNoCache:jest.fn(async(hash:ccc.Hex)=>known.get(hash)),estimateCycles:jest.fn(async()=>1_000_000n),getTipHeader:jest.fn(async()=>({number:105n})),getHeaderByNumberNoCache:jest.fn(async()=>({hash:h(90)})),findCells:async function*(query:{script:ccc.ScriptLike;scriptType:string}){const script=ccc.Script.from(query.script);if(query.scriptType==="lock"&&script.codeHash===lock.codeHash){yield* pools;}else if(query.scriptType==="lock"&&script.eq(actor)){yield f.plain;yield* wallets;}else if(query.scriptType==="type"){for(const c of [...pools,...wallets])if(c.cellOutput.type?.eq(script))yield c;}}});
 jest.mocked(readCreationAuthorization).mockResolvedValue(f.snapshot);jest.mocked(fetchProtocolCell).mockResolvedValue(f.protocolCell);jest.mocked(verifyOriginalClaimPins).mockResolvedValue(undefined);jest.mocked(qaCompletionTokenDependency).mockResolvedValue({outPoint:QA_UDT_CODE_PIN.outPoint,depType:"code"});
 return{...f,points,qaudt,pools,wallets,known,sync,preview:(asset:"points"|"qaudt"="points")=>prepareCompletionClaim(f.signer,asset)};
}
beforeEach(()=>{jest.clearAllMocks();localStorage.clear();});
test("Points reuse the exact original service builder and wallet cell; original pool storage is unchanged",async()=>{
 const f=fixture(),spy=jest.spyOn(UserService.prototype,"buildClaimPointsBatchTransaction"),p=await f.preview(),v=validateCompletionClaim(p);expect(spy).toHaveBeenCalledTimes(1);spy.mockRestore();expect(p.amountUnits).toBe("1");expect(p.walletBeforeUnits).toBe("3");expect(p.walletAfterUnits).toBe("4");expect(p.newStorageShannons).toBe("0");expect(v.tx.outputs[0].capacity).toBe(f.pools[0].cellOutput.capacity);expect(decodeClaimablePoolData(v.tx.outputsData[0]).entries).toEqual([]);expect(ccc.numFromBytes(v.tx.outputsData[1])).toBe(4n);expect(v.tx.outputs[1].capacity).toBe(f.wallets[0].cellOutput.capacity);expect(v.tx.outputs[2].capacity).toBe(f.plain.cellOutput.capacity-100_000n);expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("QAUDT reuses the original generic builder, exact QA dependency and new 144-tCKB recipient cell",async()=>{
 const f=fixture(),spy=jest.spyOn(UserService.prototype,"buildClaimablePoolBatchTransaction"),p=await f.preview("qaudt"),v=validateCompletionClaim(p);expect(spy).toHaveBeenCalledTimes(1);spy.mockRestore();expect(p.amountUnits).toBe("100");expect(p.newStorageShannons).toBe(String(144n*CKB));expect(v.tx.outputs[0].capacity).toBe(f.pools[1].cellOutput.capacity);expect(v.tx.outputs[1].lock.eq(f.actor)).toBe(true);expect(ccc.numFromBytes(v.tx.outputsData[1])).toBe(100n);expect(v.tx.outputs[2].capacity).toBe(f.plain.cellOutput.capacity-144n*CKB-100_000n);expect(qaCompletionTokenDependency).toHaveBeenCalledWith(f.client,f.protocolCell,f.qaudt,{requireAccepted:false});expect(describeCompletionClaim(p).address).toBe(ccc.Address.fromScript(f.actor,f.client).toString());
});
test("other claimant entries and their full original storage are preserved",async()=>{
 const f=fixture();f.pools[0].outputData=encodeClaimablePoolData([{claimantLockHash:f.actor.hash(),amount:1n},{claimantLockHash:h(222),amount:9n}]);f.pools[0].cellOutput.capacity=ccc.CellOutput.from({lock:f.pools[0].cellOutput.lock,type:f.points},f.pools[0].outputData).capacity;f.sync();const p=await f.preview(),v=validateCompletionClaim(p);expect(decodeClaimablePoolData(v.tx.outputsData[0])).toEqual({remainingAmount:9n,entries:[{claimantLockHash:h(222),amount:9n}]});expect(v.tx.outputs[0].capacity).toBe(f.pools[0].cellOutput.capacity);
});
test("all sixteen-byte amount bits survive an existing-wallet merge",async()=>{
 const f=fixture(),large=1n<<100n;f.pools[0].outputData=encodeClaimablePoolData([{claimantLockHash:f.actor.hash(),amount:large}]);f.sync();const p=await f.preview();expect(p.amountUnits).toBe(large.toString());expect(validateCompletionClaim(p).walletAfter).toBe(large+3n);
});
test.each(["scope","network","foreign asset","wrong claimant","bad sum","spent pool","wallet amount","insufficient fee","code"])("fails before signing for %s",async mode=>{
 const f=fixture();if(mode==="scope")mockRuntime=null;if(mode==="network")Object.assign(f.client,{addressPrefix:"ckb"});if(mode==="foreign asset")f.pools[0].cellOutput.type!.args=h(333);if(mode==="wrong claimant")f.pools[0].outputData=encodeClaimablePoolData([{claimantLockHash:h(333),amount:1n}]);if(mode==="bad sum")f.pools[0].outputData=ccc.hexFrom(ccc.bytesConcat(ccc.numToBytes(2n,16),ccc.bytesFrom(f.pools[0].outputData).slice(16)));if(mode==="spent pool")f.lives.delete(f.point(f.pools[0].outPoint));if(mode==="wallet amount")f.wallets[0].outputData="0x12";if(mode==="insufficient fee")f.plain.cellOutput.capacity=1n;if(mode==="code")jest.mocked(verifyOriginalClaimPins).mockRejectedValue(Error("code changed"));await expect(f.preview()).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test.each(["recipient","claimed amount","other claimant","pool storage","wallet storage","fee","deps","extra input","witness","label"])("reconstruction rejects %s under a recomputed raw hash",async mode=>{
 const f=fixture(),p=await f.preview(),tx=ccc.Transaction.fromBytes(p.transactionHex);if(mode==="recipient")tx.outputs[1].lock.args="0x12";if(mode==="claimed amount")tx.outputsData[1]=ccc.hexFrom(ccc.numToBytes(5n,16));if(mode==="other claimant")tx.outputsData[0]=encodeClaimablePoolData([{claimantLockHash:h(222),amount:1n}]);if(mode==="pool storage")tx.outputs[0].capacity--;if(mode==="wallet storage")tx.outputs[1].capacity--;if(mode==="fee")tx.outputs[2].capacity--;if(mode==="deps")tx.cellDeps.pop();if(mode==="extra input")tx.addInput({previousOutput:{txHash:h(80),index:0}});if(mode==="witness")tx.witnesses[0]="0x12";if(mode==="label")p.amountUnits="2";expect(()=>validateCompletionClaim({...p,transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes())})).toThrow();
});
test("a changed pool or fee input is checked again before the wallet and at raw submission",async()=>{
 const f=fixture(),p=await f.preview();f.lives.delete(f.point(f.pools[0].outPoint));await expect(signCompletionClaim(f.signer,p,()=>true,f.storage)).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();const g=fixture(),q=await g.preview();await signCompletionClaim(g.signer,q,()=>true,g.storage);g.client.estimateCycles=jest.fn(async()=>{g.lives.delete(g.point(g.plain.outPoint));return 1n;});await expect(broadcastCompletionClaim(g.signer,q.actorLockHash,()=>true,g.storage)).rejects.toThrow();expect(g.rawSend).not.toHaveBeenCalled();
});
test("one durable receipt precedes one raw send, and uncertainty cannot re-sign or resend",async()=>{
 const f=fixture(),p=await f.preview();await signCompletionClaim(f.signer,p,()=>true,f.storage);f.rawSend.mockImplementation(async()=>{expect(readCompletionClaimReceipt(p.actorLockHash,f.storage)?.phase).toBe("broadcast-attempted");throw Error("lost ACK");});await expect(broadcastCompletionClaim(f.signer,p.actorLockHash,()=>true,f.storage)).rejects.toThrow("lost ACK");await expect(broadcastCompletionClaim(f.signer,p.actorLockHash,()=>true,f.storage)).rejects.toThrow(/no unsubmitted/i);await expect(signCompletionClaim(f.signer,p,()=>true,f.storage)).rejects.toThrow(/already saved/);expect(f.rawSend).toHaveBeenCalledTimes(1);
});
test("the continuation shortcut requires the matching confirmed archive for this claimant", async () => {
 const f=fixture(),p=await f.preview(),r=await signCompletionClaim(f.signer,p,()=>true,f.storage);
 expect(hasArchivedCompletionClaim(r.actorLockHash,r.transactionHash,f.storage)).toBe(false);
 f.known.set(r.transactionHash,{transaction:ccc.Transaction.fromBytes(r.transactionHex),status:"committed",
   blockHash:h(90),blockNumber:100n} as ccc.ClientTransactionResponse);
 Object.assign(f.client,{getTipHeader:async()=>({number:105n})});
 await checkCompletionClaim(f.client,r,()=>true,f.storage);
 expect(hasArchivedCompletionClaim(r.actorLockHash,r.transactionHash,f.storage)).toBe(true);
 expect(hasArchivedCompletionClaim(h(45),r.transactionHash,f.storage)).toBe(false);
 expect(hasArchivedCompletionClaim(r.actorLockHash,h(45),f.storage)).toBe(false);
 expect(readCompletionClaimReceipt(r.actorLockHash,f.storage)).toBeNull();
});
test("only six canonical confirmations archive the active claim; later checks are idempotent",async()=>{
 const f=fixture(),p=await f.preview(),r=await signCompletionClaim(f.signer,p,()=>true,f.storage),tx=ccc.Transaction.fromBytes(r.transactionHex);f.known.set(r.transactionHash,{transaction:tx,status:"committed",blockHash:h(90),blockNumber:100n}as ccc.ClientTransactionResponse);Object.assign(f.client,{getTipHeader:async()=>({number:104n})});expect((await checkCompletionClaim(f.client,r,()=>true,f.storage)).status).toBe("pending");expect(readCompletionClaimReceipt(r.actorLockHash,f.storage)).not.toBeNull();Object.assign(f.client,{getTipHeader:async()=>({number:105n})});expect((await checkCompletionClaim(f.client,r,()=>true,f.storage)).status).toBe("confirmed");expect(readCompletionClaimReceipt(r.actorLockHash,f.storage)).toBeNull();expect((await checkCompletionClaim(f.client,r,()=>true,f.storage)).status).toBe("confirmed");
});
test("reading both original reward groups never prepares, signs or submits",async()=>{const f=fixture(),v=await readCompletionClaims(f.signer);expect(v.points.totalAmount).toBe(1n);expect(v.qaudt.totalAmount).toBe(100n);expect(f.prepare).not.toHaveBeenCalled();expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();});

function addNative(f:ReturnType<typeof fixture>,amount=100n*CKB,other=0n){
 const outputData=encodeClaimablePoolData([
  {claimantLockHash:f.actorHash,amount},
  ...(other?[{claimantLockHash:h(222),amount:other}]:[])
 ]);
 const pool=ccc.Cell.from({outPoint:{txHash:h(89),index:f.pools.length},cellOutput:{lock:f.pools[0].cellOutput.lock},outputData});
 pool.cellOutput.capacity+=amount+other;
 f.pools.push(pool);f.sync();
 return pool;
}

test("a connected QA EVM wallet can review 100 tCKB without spending other entries, token cells or pool storage",async()=>{
 const f=fixture("0x12000000000000000000000000000000000000000100"),pool=addNative(f,100n*CKB,8n*CKB);
 const original=jest.spyOn(UserService.prototype,"buildClaimablePoolBatchTransaction");
 const p=await prepareCompletionClaim(f.signer,"ckb"),v=validateCompletionClaim(p);
 expect(original).toHaveBeenCalledTimes(1);original.mockRestore();
 expect(p).toMatchObject({amountUnits:String(100n*CKB),newStorageShannons:"0",feeShannons:"100000",wallet:null});
 expect(describeCompletionClaim(p)).toMatchObject({amount:"100",asset:"tCKB",poolCount:1});
 expect(v.tx.inputs).toHaveLength(2);
 expect(v.tx.inputs[1].previousOutput.eq(f.plain.outPoint)).toBe(true);
 expect(v.tx.outputs[0].capacity).toBe(pool.cellOutput.capacity-100n*CKB);
 expect(decodeClaimablePoolData(v.tx.outputsData[0])).toEqual({remainingAmount:8n*CKB,entries:[{claimantLockHash:h(222),amount:8n*CKB}]});
 expect(v.tx.outputs[1].eq({lock:f.actor,capacity:100n*CKB})).toBe(true);
 expect(v.tx.outputsData.slice(1)).toEqual(["0x","0x"]);
 expect(v.tx.outputs[2].eq({lock:f.actor,capacity:f.plain.cellOutput.capacity-100_000n})).toBe(true);
 expect(BigInt(p.walletAfterUnits)-BigInt(p.walletBeforeUnits)).toBe(100n*CKB-100_000n);
 expect(verifyOriginalClaimPins).toHaveBeenCalledWith(f.client,[v.poolPin],expect.any(Function));
 expect(v.tx.cellDeps[0].outPoint.eq(v.poolPin.outPoint)).toBe(true);
 expect(v.tx.cellDeps.some(d=>d.outPoint.eq(QA_UDT_CODE_PIN.outPoint))).toBe(false);
 expect(qaCompletionTokenDependency).not.toHaveBeenCalled();
 expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});

test("sub-minimum CKB pays the exact wallet top-up and preserves shannon precision",async()=>{
 const f=fixture(),amount=CKB+1n;addNative(f,amount);
 const p=await prepareCompletionClaim(f.signer,"ckb"),v=validateCompletionClaim(p);
 const minimum=ccc.CellOutput.from({lock:f.actor},"0x").capacity;
 expect(describeCompletionClaim(p).amount).toBe("1.00000001");
 expect(v.tx.outputs[1].capacity).toBe(minimum);
 expect(p.newStorageShannons).toBe(String(minimum-amount));
 expect(v.tx.outputs[2].capacity).toBe(f.plain.cellOutput.capacity-(minimum-amount)-100_000n);
});

test("native pool index query excludes unrelated token pools before the 128-cell bound",async()=>{
 const f=fixture(),pool=addNative(f),find=f.client.findCells;
 const nativeQueries:Parameters<ccc.Client["findCells"]>[0][]=[];
 f.client.findCells=async function*(query){
  if(query.scriptSearchMode==="prefix"&&!query.filter?.script){
   nativeQueries.push(query);
   if(ccc.Script.from(query.script).codeHash!==pool.cellOutput.lock.codeHash)return;
   if(!query.filter?.scriptLenRange)for(let n=0;n<173;n++)yield f.pools[0];
   yield pool;
   return;
  }
  yield* find(query);
 };
 const loaded=await readCompletionClaims(f.signer);
 expect(nativeQueries.map(q=>ccc.Script.from(q.script).codeHash)).toEqual(poolCodesFor(f.runtime).map(p=>p.typeHash));
 for(const query of nativeQueries)expect(query.filter).toMatchObject({scriptLenRange:[0,1],outputDataLenRange:[68,0xffffffff]});
 expect(loaded.ckb.totalAmount).toBe(100n*CKB);
 expect(loaded.points.totalAmount).toBe(1n);
 expect(loaded.qaudt.totalAmount).toBe(100n);
});

test("an over-budget search reports an error instead of returning a partial balance",async()=>{
 const f=fixture(),pool=addNative(f),find=f.client.findCells;
 f.client.findCells=async function*(query){
  if(query.scriptSearchMode==="prefix"&&!query.filter?.script){
   if(ccc.Script.from(query.script).codeHash!==pool.cellOutput.lock.codeHash)return;
   for(let n=0;n<129;n++)yield pool;
   return;
  }
  yield* find(query);
 };
 await expect(readCompletionClaims(f.signer)).rejects.toThrow(/scan limit/);
});

test("omitting the selection claims all by asset, an explicit subset pins both hash and index",async()=>{
 const f=fixture(),first=addNative(f),second=addNative(f,9n*CKB);
 const all=await prepareCompletionClaim(f.signer,"ckb");
 expect(all.pools).toHaveLength(2);expect(all.amountUnits).toBe(String(109n*CKB));
 const selected=[second.outPoint],pending=prepareCompletionClaim(f.signer,"ckb",undefined,selected);
 selected[0]=first.outPoint;
 const p=await pending;
 expect(p.pools).toHaveLength(1);expect(p.amountUnits).toBe(String(9n*CKB));
 expect(validateCompletionClaim(p).tx.inputs[0].previousOutput.eq(second.outPoint)).toBe(true);
});

test("a single token pool remains selectable across different approvers",async()=>{
 const f=fixture(),pool=f.pools[0].clone();
 pool.outPoint.txHash=h(99);pool.cellOutput.lock.args=h(70);
 f.pools.push(pool);f.sync();
 await expect(f.preview()).rejects.toThrow(/different approvers/);
 const p=await prepareCompletionClaim(f.signer,"points",undefined,[pool.outPoint]);
 expect(p.pools).toHaveLength(1);expect(p.pools[0].outPoint.txHash).toBe(h(99));
});

test.each(["empty","duplicate","another asset","missing","wrong wallet","insufficient backing","changed client","foreign account"])("invalid selection or context fails closed before wallet interaction: %s",async mode=>{
 const f=fixture(),pool=addNative(f),selected=[pool.outPoint];
 if(mode==="empty")selected.pop();
 if(mode==="duplicate")selected.push(pool.outPoint.clone());
 if(mode==="another asset")selected.push(f.pools[0].outPoint);
 if(mode==="missing")selected.push(ccc.OutPoint.from({txHash:h(99),index:5}));
 if(mode==="wrong wallet")pool.outputData=encodeClaimablePoolData([{claimantLockHash:h(11),amount:CKB}]);
 if(mode==="insufficient backing")pool.cellOutput.capacity--;
 if(mode==="changed client")Object.assign(f.client,{url:"https://another.invalid"});
 if(mode==="foreign account")Object.assign(f.signer,{getRecommendedAddressObj:jest.fn().mockResolvedValueOnce({script:f.actor}).mockResolvedValue({script:f.points})});
 await expect(prepareCompletionClaim(f.signer,"ckb",undefined,selected)).rejects.toThrow();
 expect(f.prepare).not.toHaveBeenCalled();expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});

test("a native receipt can be recovered, and a forged equal-fee payout cannot pass reconstruction",async()=>{
 const f=fixture();addNative(f);
 const p=await prepareCompletionClaim(f.signer,"ckb"),tx=ccc.Transaction.fromBytes(p.transactionHex);
 tx.outputs[0].capacity++;tx.outputs[1].capacity--;
 expect(()=>validateCompletionClaim({...p,transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes())})).toThrow();
 const receipt=await signCompletionClaim(f.signer,p,()=>true,f.storage);
 expect(readCompletionClaimReceipt(f.actorHash,f.storage)).toEqual(receipt);
 expect(readCompletionClaimReceipt(h(45),f.storage)).toBeNull();
 f.lives.delete(f.point(f.pools[2].outPoint));
 await expect(broadcastCompletionClaim(f.signer,f.actorHash,()=>true,f.storage)).rejects.toThrow(/spent/);
 expect(f.rawSend).not.toHaveBeenCalled();
});

test("an independent QA release keeps old rewards claimable, with the exact dependency for each generation", async () => {
 const f=fixture(),old=f.runtime.claimablePool as PoolCode;
 const next={...old,typeHash:h(810),transactionHash:h(811)};
 const codes=jest.replaceProperty(release as {independent:PoolCode | null},"independent",next);
 try {
  expect(getClaimablePoolLockCodeHash()).toBe(next.typeHash);
  const oldPool=f.pools[0];
  const second=ccc.Cell.from({outPoint:{txHash:h(812),index:0},cellOutput:oldPool.cellOutput.clone(),outputData:oldPool.outputData});
  second.cellOutput.lock.codeHash=next.typeHash;
  f.pools.push(second);f.sync();
  const originalFind=f.client.findCells.bind(f.client);
  f.client.findCells=async function*(q:Parameters<typeof originalFind>[0]){
   if(q.scriptType==="lock" && [next.typeHash,old.typeHash].includes(ccc.Script.from(q.script).codeHash)){
    for(const cell of f.pools)if(cell.cellOutput.lock.codeHash===ccc.Script.from(q.script).codeHash)yield cell;
   } else yield* originalFind(q);
  };
  const claimed=await readCompletionClaims(f.signer);
  expect(claimed.points.totalAmount).toBe(2n);
  expect(claimSteps([{pools:claimed.points.cells.map(({cell,amount})=>({
   asset:"points", recycler:cell.cellOutput.lock.args, outPoint:cell.outPoint, amount,poolCode:cell.cellOutput.lock.codeHash,
  }))}])).toHaveLength(2);
  for (const [pool,pin] of [[oldPool,old],[second,next]] as const) {
   const prepared=await prepareCompletionClaim(f.signer,"points",()=>true,[pool.outPoint]);
   const v=validateCompletionClaim(prepared);
   expect(v.tx.cellDeps[0].outPoint.txHash).toBe(pin.transactionHash);
   expect(v.tx.outputs[0].lock.eq(pool.cellOutput.lock)).toBe(true);
  }
  await expect(prepareCompletionClaim(f.signer,"points")).rejects.toThrow("separately");
  expect(f.signOnly).not.toHaveBeenCalled();
 } finally {codes.restore();}
});
