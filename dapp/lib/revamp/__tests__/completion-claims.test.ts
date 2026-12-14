import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {encodeClaimablePoolData,decodeClaimablePoolData} from "ckb-claimable-pool-lock";
import {rewardQaFixture,h,CKB} from "./reward-qa.fixture";
import {readCreationAuthorization} from "../creation-authorization";
import {fetchProtocolCell} from "@/lib/ckb/protocol-cells";
import {verifyOriginalClaimPins} from "../completion-claim-code";
import {qaCompletionTokenDependency} from "../qa-completion-token";
import {QA_UDT_CODE_PIN,QA_UDT_TYPE_SCRIPT} from "../qa-udt-setup";
import {UserService} from "@/lib/services/user-service";
import {readCompletionClaims,prepareCompletionClaim,validateCompletionClaim,describeCompletionClaim,signCompletionClaim,broadcastCompletionClaim,readCompletionClaimReceipt,checkCompletionClaim} from "../completion-claims";
let mockRuntime:any;
jest.mock("@ckb-ccc/connector-react",()=>({...jest.requireActual("@ckb-ccc/core"),ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/deployment-manager",()=>({deploymentManager:{getCurrentNetwork:()=>"testnet",getContractCodeHash:(_n:string,key:string)=>mockRuntime?.current.testnet[key]?.typeHash,getContractOutPoint:(_n:string,key:string)=>{const p=mockRuntime?.current.testnet[key];return p?{txHash:p.transactionHash,index:p.index}:null;},getCurrentDeployment:(_n:string,key:string)=>mockRuntime?.current.testnet[key]}}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("../creation-authorization",()=>({...jest.requireActual("../creation-authorization"),readCreationAuthorization:jest.fn()}));
jest.mock("../completion-claim-code",()=>({verifyOriginalClaimPins:jest.fn()}));
jest.mock("../qa-completion-token",()=>({qaCompletionTokenDependency:jest.fn()}));
jest.mock("@/lib/pending-transactions",()=>({registerPendingTransaction:jest.fn()}));
function fixture(){
 const actor=ccc.Script.from({codeHash:"0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb",hashType:"type",args:"0x121eed0a14e8cc8d5f81e2a82abc4e8f70bc772d4400"}),f=rewardQaFixture(actor);mockRuntime=f.runtime;f.plain.cellOutput.capacity=2000n*CKB;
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
test("only six canonical confirmations archive the active claim; later checks are idempotent",async()=>{
 const f=fixture(),p=await f.preview(),r=await signCompletionClaim(f.signer,p,()=>true,f.storage),tx=ccc.Transaction.fromBytes(r.transactionHex);f.known.set(r.transactionHash,{transaction:tx,status:"committed",blockHash:h(90),blockNumber:100n}as ccc.ClientTransactionResponse);Object.assign(f.client,{getTipHeader:async()=>({number:104n})});expect((await checkCompletionClaim(f.client,r,()=>true,f.storage)).status).toBe("pending");expect(readCompletionClaimReceipt(r.actorLockHash,f.storage)).not.toBeNull();Object.assign(f.client,{getTipHeader:async()=>({number:105n})});expect((await checkCompletionClaim(f.client,r,()=>true,f.storage)).status).toBe("confirmed");expect(readCompletionClaimReceipt(r.actorLockHash,f.storage)).toBeNull();expect((await checkCompletionClaim(f.client,r,()=>true,f.storage)).status).toBe("confirmed");
});
test("reading both original reward groups never prepares, signs or submits",async()=>{const f=fixture(),v=await readCompletionClaims(f.signer);expect(v.points.totalAmount).toBe(1n);expect(v.qaudt.totalAmount).toBe(100n);expect(f.prepare).not.toHaveBeenCalled();expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();});
