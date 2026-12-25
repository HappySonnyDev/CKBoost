import {ccc} from "@ckb-ccc/connector-react";
import release from "@/config/reward-workflow-release.json";
import {readCreationAuthorization} from "./creation-authorization";
import {assertRewardQaScope,assertRewardQaRuntime,REWARD_QA_PROFILE,REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import {registerPendingTransaction} from "@/lib/pending-transactions";

export const REWARD_WORKFLOW_RELEASE=release;
export const REWARD_WORKFLOW_OWNER="0xf3da4d6310b03c2c62f3ce5d6b1573da3432549b7e2faa78d84e4a6e7b245192";
const OWNER=ccc.Script.from({codeHash:"0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb",hashType:"type",args:"0x1270de01d042a23bfab1dc06375138b48ea03d006900"});
const TYPE_ID="0x00000000000000000000000000000000000000000000000000545950455f4944";
const FEE=200_000n,MAX_FEE=100_000_000n;
const DEPS:ccc.CellDepLike[]=[{outPoint:{txHash:"0xf8de3bb47d055cdf460d93a2a6e1b05f7432f9777c8c474abf4eec1d4aee5d37",index:0},depType:"depGroup"},{outPoint:{txHash:"0xec18bf0d857c981c3d1f4e17999b9b90c484b303378e94de1a57b0872f5d4602",index:0},depType:"code"}];
const check:(value:unknown,message:string)=>asserts value=(value,message)=>{if(!value)throw Error(message);};
export type WorkflowDeploymentGuard=()=>boolean;
export type WorkflowDeploymentStorage=Pick<Storage,"getItem"|"setItem"|"removeItem">;
export interface WorkflowDeploymentCell{outPoint:{txHash:ccc.Hex;index:string};cellOutput:{capacity:string;lock:ccc.ScriptLike;type?:ccc.ScriptLike};outputData:ccc.Hex}
export interface WorkflowDeploymentPrepared{schema:"ckboost-workflow-deploy-prepared/v1";profileHash:string;ownerLockHash:string;transactionHash:ccc.Hex;transactionHex:ccc.Hex;inputs:WorkflowDeploymentCell[];protocol:WorkflowDeploymentCell;feeShannons:string;codeCapacityShannons:string}
export interface WorkflowDeploymentReceipt extends Omit<WorkflowDeploymentPrepared,"schema">{schema:"ckboost-workflow-deploy-receipt/v1";phase:"signed"|"broadcast-attempted"}
const json=(c:ccc.Cell):WorkflowDeploymentCell=>({outPoint:{txHash:c.outPoint.txHash,index:c.outPoint.index.toString()},cellOutput:{capacity:c.cellOutput.capacity.toString(),lock:{codeHash:c.cellOutput.lock.codeHash,hashType:c.cellOutput.lock.hashType,args:c.cellOutput.lock.args},...(c.cellOutput.type?{type:{codeHash:c.cellOutput.type.codeHash,hashType:c.cellOutput.type.hashType,args:c.cellOutput.type.args}}:{})},outputData:c.outputData});
const same=(a:ccc.Cell|undefined,b:ccc.Cell)=>Boolean(a&&a.outPoint.eq(b.outPoint)&&a.cellOutput.eq(b.cellOutput)&&a.outputData===b.outputData);
const current=(guard:WorkflowDeploymentGuard)=>check(guard(),"The wallet or page changed. Review this deployment again.");
function pin(){const r=assertRewardQaRuntime();check(release.schema==="ckboost-reward-workflow-release/v1"&&release.network==="testnet"&&release.profileHash===REWARD_QA_PROFILE&&release.protocolTypeHash===REWARD_QA_PROTOCOL&&release.verified.realOmnilock&&release.verified.unchangedPoints&&release.verified.nativeGroups>=15&&release.verified.vmGroups>=14&&release.verified.codecTests>=11&&release.code.hashType==="data2","The verified QA reward release is unavailable.");return r;}
function code(bytes:ccc.HexLike){const data=ccc.hexFrom(bytes);check(ccc.bytesFrom(data).length===release.code.bytes&&release.code.bytes<120_000&&ccc.hashCkb(data)===release.code.dataHash&&data.startsWith("0x7f454c46"),"The downloaded executable differs from the tested QA release.");return data;}
function codeType(input:ccc.CellInput){return ccc.Script.from({codeHash:TYPE_ID,hashType:"type",args:ccc.hashCkb(ccc.bytesConcat(input.toBytes(),ccc.numToBytes(0,8)))});}
export function validateWorkflowDeployment(value:WorkflowDeploymentPrepared|WorkflowDeploymentReceipt){
 pin();check(value.profileHash===REWARD_QA_PROFILE&&value.ownerLockHash===REWARD_WORKFLOW_OWNER&&typeof value.transactionHex==="string"&&value.transactionHex.length<600_000,"Invalid QA deployment scope or size.");
 const tx=ccc.Transaction.fromBytes(value.transactionHex),inputs=value.inputs.map(c=>ccc.Cell.from(c));check(ccc.hexFrom(tx.toBytes())===value.transactionHex&&tx.hash()===value.transactionHash&&tx.version===0n&&tx.headerDeps.length===0&&inputs.length>0&&inputs.length<=40&&tx.inputs.length===inputs.length&&tx.inputs.every((i,n)=>i.since===0n&&i.previousOutput.eq(inputs[n].outPoint))&&new Set(inputs.map(c=>ccc.hexFrom(c.outPoint.toBytes()))).size===inputs.length,"The reviewed deployment input/body changed.");
 for(const input of inputs)check(input.cellOutput.lock.eq(OWNER)&&!input.cellOutput.type&&input.outputData==="0x","Deployment may spend only Account 1’s plain CKB cells.");
 check(tx.outputs.length===2&&tx.outputsData.length===2,"The deployment must have one code cell and one wallet change cell.");code(tx.outputsData[0]);
 const expected=ccc.CellOutput.from({lock:OWNER,type:codeType(tx.inputs[0])},tx.outputsData[0]);check(tx.outputs[0].eq(expected)&&expected.capacity.toString()===value.codeCapacityShannons&&tx.outputs[1].lock.eq(OWNER)&&!tx.outputs[1].type&&tx.outputsData[1]==="0x"&&tx.outputs[1].capacity>=ccc.CellOutput.from({lock:OWNER},"0x").capacity,"The deployment changed code ownership, TypeID, capacity or wallet change.");
 check(tx.cellDeps.length===DEPS.length&&DEPS.every(dep=>tx.cellDeps.some(d=>d.depType===dep.depType&&d.outPoint.eq(dep.outPoint))),"The deployment changed its reviewed wallet dependencies.");
 const fee=inputs.reduce((n,c)=>n+c.cellOutput.capacity,0n)-tx.getOutputsCapacity();check(fee===FEE&&fee<=MAX_FEE&&value.feeShannons===fee.toString(),"The exact reviewed fee changed.");
 return {tx,inputs};
}
async function authority(signer:ccc.Signer,guard:WorkflowDeploymentGuard){
 current(guard);pin();check(signer.client.addressPrefix==="ckt"&&(await signer.getRecommendedAddressObj()).script.eq(OWNER),"Switch to Account 1 on Testnet to deploy this QA contract.");current(guard);
 const snapshot=await readCreationAuthorization(signer,undefined,guard);assertRewardQaScope(snapshot);check(snapshot.lockHash===REWARD_WORKFLOW_OWNER&&snapshot.capabilities.roles.admin,"Account 1 must still be a current QA platform admin.");current(guard);return snapshot;
}
async function fresh(signer:ccc.Signer,value:WorkflowDeploymentPrepared|WorkflowDeploymentReceipt,guard:WorkflowDeploymentGuard){
 const {tx,inputs}=validateWorkflowDeployment(value),snapshot=await authority(signer,guard),before=ccc.Cell.from(value.protocol);
 check(same(snapshot.protocolCell,before),"QA Protocol or admin permissions changed. Refresh the deployment review.");
 const lives=await Promise.all([before,...inputs].map(c=>signer.client.getCellLiveNoCache(c.outPoint,true,true)));current(guard);[before,...inputs].forEach((cell,i)=>check(same(lives[i],cell),"A reviewed QA or wallet input changed or was spent. Refresh the review."));
 const known=await signer.client.getTransactionNoCache(value.transactionHash);current(guard);check(!known,"This deployment transaction is already known. Check confirmation instead of signing or submitting again.");return tx;
}
export async function prepareWorkflowDeployment(signer:ccc.Signer,bytes:ccc.HexLike,guard:WorkflowDeploymentGuard=()=>true):Promise<WorkflowDeploymentPrepared>{
 const snapshot=await authority(signer,guard),data=code(bytes),inputs:ccc.Cell[]=[];
 const dummy=ccc.CellInput.from({previousOutput:{txHash:`0x${"00".repeat(32)}`,index:0}}),minimum=ccc.CellOutput.from({lock:OWNER,type:codeType(dummy)},data).capacity+ccc.CellOutput.from({lock:OWNER},"0x").capacity+FEE;
 let incoming=0n;for await(const cell of signer.client.findCells({script:OWNER,scriptType:"lock",scriptSearchMode:"exact",withData:true})){current(guard);if(cell.cellOutput.type||cell.outputData!=="0x")continue;inputs.push(cell);incoming+=cell.cellOutput.capacity;if(incoming>=minimum)break;check(inputs.length<40,"Too many small cells. Consolidate Account 1’s QA test funds first.");}
 check(incoming>=minimum,`Account 1 needs ${ccc.fixedPointToString(minimum)} tCKB of plain funds for code storage, change and fees.`);
 const witness=ccc.hexFrom(ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(85))}).toBytes());
 const tx=ccc.Transaction.from({cellDeps:DEPS,inputs:inputs.map(c=>({previousOutput:c.outPoint})),witnesses:inputs.map((_c,i)=>i===0?witness:"0x")});const output=ccc.CellOutput.from({lock:OWNER,type:codeType(tx.inputs[0])},data);
 tx.outputs=[output,ccc.CellOutput.from({capacity:incoming-output.capacity-FEE,lock:OWNER},"0x")];tx.outputsData=[data,"0x"];
 const value:WorkflowDeploymentPrepared={schema:"ckboost-workflow-deploy-prepared/v1",profileHash:REWARD_QA_PROFILE,ownerLockHash:REWARD_WORKFLOW_OWNER,transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes()),inputs:inputs.map(json),protocol:json(snapshot.protocolCell),feeShannons:FEE.toString(),codeCapacityShannons:output.capacity.toString()};await fresh(signer,value,guard);return value;
}
export const workflowDeploymentReceiptKey=()=>`ckboost:reward-workflow:deployment:${REWARD_QA_PROFILE}:${release.code.dataHash}:${REWARD_WORKFLOW_OWNER}`;
const memories=new WeakMap<object,WorkflowDeploymentReceipt>(),busy=new WeakSet<object>();
export function readWorkflowDeploymentReceipt(storage:WorkflowDeploymentStorage=localStorage):WorkflowDeploymentReceipt|null{
 const memory=memories.get(storage);let raw:string|null;try{raw=storage.getItem(workflowDeploymentReceiptKey());}catch(error){if(memory)return memory;throw error;}if(raw===null)return memory??null;
 check(raw.length<900_000,"The saved QA deployment receipt is too large.");const r=JSON.parse(raw) as WorkflowDeploymentReceipt;check(r.schema==="ckboost-workflow-deploy-receipt/v1"&&["signed","broadcast-attempted"].includes(r.phase),"Invalid saved QA deployment receipt. Keep it for recovery.");validateWorkflowDeployment(r);
 if(memory){check(r.transactionHash===memory.transactionHash&&r.transactionHex===memory.transactionHex,"Conflicting QA deployment receipts require recovery.");if(memory.phase==="broadcast-attempted")return memory;}memories.set(storage,r);return r;
}
function save(r:WorkflowDeploymentReceipt,storage:WorkflowDeploymentStorage){validateWorkflowDeployment(r);memories.set(storage,r);const raw=JSON.stringify(r);storage.setItem(workflowDeploymentReceiptKey(),raw);check(storage.getItem(workflowDeploymentReceiptKey())===raw,"The signed QA receipt could not be saved. No broadcast is permitted.");}
async function exclusive<T>(signer:ccc.Signer,fn:()=>Promise<T>){check(!busy.has(signer),"A QA deployment action is already running.");busy.add(signer);try{return await fn();}finally{busy.delete(signer);}}
export async function signWorkflowDeployment(signer:ccc.Signer,value:WorkflowDeploymentPrepared,guard:WorkflowDeploymentGuard=()=>true,storage:WorkflowDeploymentStorage=localStorage){return exclusive(signer,async()=>{
 check(!readWorkflowDeploymentReceipt(storage),"A signature is already saved. Use that receipt instead of signing again.");const probe=workflowDeploymentReceiptKey()+":probe";try{storage.setItem(probe,"0".repeat(500_000));check(storage.getItem(probe)?.length===500_000,"Durable receipt storage is unavailable.");}finally{storage.removeItem(probe);}
 const tx=await fresh(signer,value,guard),prepared=await signer.prepareTransaction(tx);check(prepared.hash()===value.transactionHash,"Wallet preparation changed the reviewed deployment. Nothing was signed.");await fresh(signer,value,guard);
 const signed=ccc.Transaction.fromBytes((await signer.signTransaction(prepared)).toBytes());check(signed.hash()===value.transactionHash,"Wallet signing changed the reviewed deployment body. Nothing was submitted.");
 const receipt:WorkflowDeploymentReceipt={...value,schema:"ckboost-workflow-deploy-receipt/v1",transactionHex:ccc.hexFrom(signed.toBytes()),phase:"signed"};save(receipt,storage);current(guard);return receipt;
 });}
export async function broadcastWorkflowDeployment(signer:ccc.Signer,guard:WorkflowDeploymentGuard=()=>true,storage:WorkflowDeploymentStorage=localStorage){return exclusive(signer,async()=>{
 const receipt=readWorkflowDeploymentReceipt(storage);check(receipt?.phase==="signed","There is no unsubmitted signature. Check the saved transaction’s confirmation.");const tx=await fresh(signer,receipt,guard);
 await signer.client.estimateCycles(tx);current(guard);await fresh(signer,receipt,guard);
 let attempted:WorkflowDeploymentReceipt|undefined;
 const client=signer.client,proxy=new Proxy(client,{get(target,key,receiver){const fn=Reflect.get(target,key,target);if(key==="sendTransactionNoCache")return async(...args:Parameters<ccc.Client["sendTransactionNoCache"]>)=>{check(!attempted,"No automatic repeat broadcast is permitted.");await fresh(signer,receipt,guard);check(signer.client===client&&ccc.hexFrom(ccc.Transaction.from(args[0]).toBytes())===receipt.transactionHex,"The final signed deployment or wallet client changed.");current(guard);attempted={...receipt,phase:"broadcast-attempted"};save(attempted,storage);return fn.apply(target,args);};return typeof fn==="function"?fn.bind(key==="sendTransaction"?receiver:target):fn;}});
 const result=await proxy.sendTransaction(tx);check(result===receipt.transactionHash&&attempted,"The node returned a different hash or bypassed the final submission check. Keep the receipt.");registerPendingTransaction(result,{actorLockHash:receipt.ownerLockHash,label:"Deploy Reward QA contract",context:"revamp-reward-workflow"});return attempted;
 });}
export async function checkWorkflowDeployment(client:ccc.Client,receipt:WorkflowDeploymentReceipt,guard:WorkflowDeploymentGuard=()=>true){
 const {tx}=validateWorkflowDeployment(receipt);current(guard);check(client.addressPrefix==="ckt","Use the QA Testnet client for confirmation.");const result=await client.getTransactionNoCache(receipt.transactionHash);current(guard);
 if(!result||result.status!=="committed")return {status:result?.status==="rejected"?"rejected" as const:result?"pending" as const:"unknown" as const,confirmations:0};
 check(result.transaction.hash()===receipt.transactionHash&&result.blockNumber!=null&&result.blockHash,"A canonical QA deployment transaction is unavailable.");
 const [header,tip,live]=await Promise.all([client.getHeaderByNumberNoCache(result.blockNumber),client.getTipHeader(),client.getCellLiveNoCache({txHash:receipt.transactionHash,index:0},true,true)]);current(guard);
 if(header?.hash!==result.blockHash)return {status:"unknown" as const,confirmations:0};
 check(live?.cellOutput.eq(tx.outputs[0])&&live.outputData===tx.outputsData[0],"The deployed QA executable is not the exact reviewed live code cell.");const confirmations=Number(tip.number-result.blockNumber+1n);return {status:confirmations>=6?"confirmed" as const:"pending" as const,confirmations:Math.max(0,confirmations)};
}
