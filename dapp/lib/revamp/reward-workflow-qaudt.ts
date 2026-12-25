import {ccc} from "@ckb-ccc/connector-react";
import {REWARD_QA_PROFILE} from "./reward-qa-scope";
import {readWorkflowFunding,readWorkflowRewardAuthority,workflowRewardActor,workflowRewardContext} from "./reward-workflow-funding";
import {encodeRewardWorkflow,fundWorkflowQuest,concludeRewardWorkflow,reclaimWorkflowUnused,claimWorkflowAwards,workflowTotals,workflowReserved} from "./reward-workflow-codec";
import {assertMixedV2Pool,readMixedV2Pool,workflowCodeOutPoint,readConfirmedRewardWorkflowCode,sameWorkflowCell,workflowCellJson,workflowCheck as check,workflowCurrent as current,workflowWalletDeps} from "./reward-workflow-code";
import {createWorkflowSignedAction} from "./reward-workflow-signed-action";
import {checkWorkflowTokenDependency,workflowTokenOutPoint,workflowTokenSlot,workflowTokenScript,workflowTokenLabel,type WorkflowTokenKind} from "./reward-workflow-token";
import {assertNoPendingQaudtResults} from "./reward-workflow-qaudt-pending";
import type {WorkflowDeploymentCell} from "./reward-workflow-deployment";

const FEE=100_000n,MAX_U128=(1n<<128n)-1n;
type Guard=()=>boolean;
export type WorkflowQaudtOperation="fund"|"conclude"|"reclaim"|"claim";
export interface WorkflowQaudtPrepared {
 schema:"ckboost-workflow-qaudt-prepared/v1";profileHash:string;campaignTypeId:string;campaignTitle:string;tokenKind?:WorkflowTokenKind;
 operation:WorkflowQaudtOperation;quest:number;amountUnits:string;nativeClaimShannons?:string;balanceBefore:string;balanceAfter:string;reservedUnits:string;
 actorLockHash:ccc.Hex;actorLock:ccc.Hex;feeShannons:string;newStorageShannons:string;
 transactionHash:ccc.Hex;transactionHex:ccc.Hex;
 protocol:WorkflowDeploymentCell;campaign:WorkflowDeploymentCell;pool:WorkflowDeploymentCell;escrow:WorkflowDeploymentCell|null;
 funds:WorkflowDeploymentCell;tokens:WorkflowDeploymentCell[];
}
export interface WorkflowQaudtReceipt extends Omit<WorkflowQaudtPrepared,"schema">{schema:"ckboost-workflow-qaudt-receipt/v1";phase:"signed"|"broadcast-attempted"}
type Review=WorkflowQaudtPrepared|WorkflowQaudtReceipt;
const point=(c:ccc.Cell)=>ccc.hexFrom(c.outPoint.toBytes());
function units(c:ccc.Cell){check(ccc.bytesFrom(c.outputData).length===16,"Token escrow and wallet cells need exact 16-byte amounts.");return ccc.numFromBytes(c.outputData);}
export function parseWorkflowQaudt(value:string,kind:WorkflowTokenKind="qaudt"){const label=workflowTokenLabel(kind);check(/^[1-9]\d{0,38}$/.test(value),`Enter a positive whole ${label} amount.`);const n=BigInt(value);check(n<=MAX_U128,`${label} exceeds uint128.`);return n;}

function facts(pool:ccc.Cell,protocol:ccc.Cell,campaign:ccc.Cell,id:string,actor:ccc.Script,tokenKind:WorkflowTokenKind="qaudt"){
 const context=workflowRewardContext(pool,protocol,campaign,id,actor.hash()),state=context.state,{index,token,mixed}=workflowTokenSlot(state,protocol,tokenKind,campaign);
 const total=workflowTotals(state)[index],reserved=workflowReserved(state).reduce((n,q)=>n+q[index],0n);
 check(pool.cellOutput.capacity>=ccc.CellOutput.from({lock:context.script,type:context.script},pool.outputData).capacity,"Reward state storage is below its minimum.");
 return {...context,index,total,reserved,token,tokenKind,mixed};
}
function next(value:Review){
 const pool=ccc.Cell.from(value.pool),protocol=ccc.Cell.from(value.protocol),campaign=ccc.Cell.from(value.campaign),actor=workflowRewardActor(value.actorLock),context=facts(pool,protocol,campaign,value.campaignTypeId,actor,value.tokenKind),before=context.state;
 check(["fund","conclude","reclaim","claim"].includes(value.operation),"Unknown token reward operation.");
 let after=before,amount=0n,nativeClaim=0n;
 if(context.mixed){
  check(typeof window==="undefined"||window.location.origin==="http://localhost:9014","This mixed reward test is local only.");
  check(value.operation==="claim" || (value.operation==="fund" && context.canFund && before.revision===1n &&
    value.quest===1 && value.amountUnits==="1"),"The mixed pool accepts one Point after its CKB deposit. Publish both awards together.");
 }
 if(value.operation==="fund"){
  check(context.access.canEdit&&!before.concluded,"Only a current owner/admin or accepted Edit reviewer may fund an open reward pool.");
  check(Number.isInteger(value.quest)&&context.campaignData.quests.some(q=>Number(q.quest_id)===value.quest),"Choose a current quest included in this reward pool.");
  if(context.tokenKind==="qaudt")check(context.data.protocol_config.script_code_hashes.accepted_udt_type_scripts.some(s=>ccc.Script.from(s).eq(context.token)),"QAUDT is not currently accepted for deposits.");
  amount=parseWorkflowQaudt(value.amountUnits,context.tokenKind);after=fundWorkflowQuest(before,value.quest,context.index,amount);
 }else if(value.operation==="conclude"){
  check(context.access.canEdit&&!before.concluded&&value.quest===0&&value.amountUnits==="0","Only a current editor may conclude this open pool without winners.");
  after=concludeRewardWorkflow(before,[]);
 }else if(value.operation==="claim"){
  check(before.concluded&&value.quest===0,"Publish the QA winner results before claiming.");
  after=claimWorkflowAwards(before,actor.hash());
  const claimed=after.awards.filter((a,i)=>a.claimed&&!before.awards[i].claimed);
  check(claimed.every(a=>a.lock===ccc.hexFrom(actor.toBytes())&&(context.mixed ||
    (a.amounts[context.index]>0n&&a.amounts.every((n,i)=>i===context.index||n===0n)))),
    "Only this frozen recipient's winner bonuses may be claimed.");
  amount=context.total-workflowTotals(after)[context.index];
  nativeClaim=workflowTotals(before)[0]-workflowTotals(after)[0];
  check(amount>0n||context.mixed&&nativeClaim>0n,"No unclaimed winner bonus remains for this wallet.");
 }else{
  check(before.owner===actor.hash()&&(context.access.owner||context.access.admin)&&before.concluded&&value.quest===0,"Only the current original owner may reclaim a concluded QA reward pool.");
  after=reclaimWorkflowUnused(before);amount=context.total-workflowTotals(after)[context.index];check(amount>0n,"No unused token remains.");
 }
 const data=encodeRewardWorkflow(after);check(ccc.bytesFrom(data).length===ccc.bytesFrom(pool.outputData).length,"This action cannot resize state or winner records.");
 const stateOutput=ccc.CellOutput.from({capacity:pool.cellOutput.capacity-nativeClaim,lock:context.script,type:context.script},data);
 if(context.mixed)assertMixedV2Pool(ccc.Cell.from({outPoint:pool.outPoint,cellOutput:stateOutput,outputData:data}),campaign);
 return {...context,before,after,amount,nativeClaim,data,stateOutput,pool,protocol,campaign,actor};
}

/** Rebuild every raw-body field. Actor CKB pays fees and new token storage;
 * continuing state/escrow capacities never pay either. */
function build(value:Review){
 const n=next(value),token=n.token,funds=ccc.Cell.from(value.funds),tokens=value.tokens.map(v=>ccc.Cell.from(v)),escrow=value.escrow?ccc.Cell.from(value.escrow):null;
 check(funds.cellOutput.lock.eq(n.actor)&&!funds.cellOutput.type&&funds.outputData==="0x","A plain current-wallet fee input is required.");
 if(n.mixed)check(value.operation==="fund"?!escrow:!!escrow,"The mixed Points escrow must persist after publication.");
 if(escrow)check(escrow.cellOutput.lock.eq(n.script)&&escrow.cellOutput.type?.eq(token)&&units(escrow)===n.total&&escrow.cellOutput.capacity>=ccc.CellOutput.from({lock:n.script,type:token},escrow.outputData).capacity,"The exact token escrow balance, script or storage changed.");
 else check(n.total===0n,"The funded token escrow is missing.");
 check(value.operation==="fund"?tokens.length>0&&tokens.length<=16:tokens.length===0,"Only deposits may consume up to sixteen wallet token inputs.");
 check(tokens.every(c=>c.cellOutput.lock.eq(n.actor)&&c.cellOutput.type?.eq(token)),"Token inputs must belong to the current wallet and exact token script.");
 const walletUnits=tokens.reduce((sum,c)=>sum+units(c),0n),walletCapacity=tokens.reduce((sum,c)=>sum+c.cellOutput.capacity,0n);
 check(walletUnits<=MAX_U128&&walletCapacity<(1n<<64n),"Wallet token totals exceed their limits.");
 const inputCells=[n.pool,...(escrow?[escrow]:[]),funds,...tokens];check(new Set(inputCells.map(point)).size===inputCells.length,"Reward inputs must be unique.");
 const outputs:ccc.CellOutput[]=[],outputsData:ccc.Hex[]=[];const add=(output:ccc.CellOutput,data:ccc.Hex)=>{outputs.push(output);outputsData.push(data);};add(n.stateOutput,n.data);
 let storage=0n;
 const remaining=workflowTotals(n.after)[n.index];
 if(escrow||remaining>0n){const data=ccc.hexFrom(ccc.numToBytes(remaining,16)),output=ccc.CellOutput.from({lock:n.script,type:token,...(escrow?{capacity:escrow.cellOutput.capacity}:{})},data);if(!escrow)storage+=output.capacity;add(output,data);}
 if(value.operation==="fund"){
  check(walletUnits>=n.amount,`Not enough wallet ${workflowTokenLabel(value.tokenKind)} for this deposit.`);
  const data=ccc.hexFrom(ccc.numToBytes(walletUnits-n.amount,16)),output=ccc.CellOutput.from({capacity:walletCapacity,lock:n.actor,type:token},data);
  check(output.capacity>=ccc.CellOutput.from({lock:n.actor,type:token},data).capacity,"Wallet token change storage cannot be preserved.");add(output,data);
 }else if(n.amount>0n){
  const data=ccc.hexFrom(ccc.numToBytes(n.amount,16)),output=ccc.CellOutput.from({lock:n.actor,type:token},data);storage+=output.capacity;add(output,data);
 }
 const outputUnits=outputs.reduce((sum,c,i)=>c.type?.eq(token)?sum+ccc.numFromBytes(outputsData[i]):sum,0n);
 check(outputUnits===walletUnits+n.total&&outputUnits<=MAX_U128,"Reward tokens must balance exactly without minting or burning.");
 // The plain change output is locked to the exact recipient. A CKB-only winner
 // receives no empty token cell and still carries the protected escrow forward.
 const change=funds.cellOutput.capacity-storage-FEE+n.nativeClaim;check(change>=ccc.CellOutput.from({lock:n.actor},"0x").capacity,"One plain wallet cell must cover new storage, fees and wallet change.");add(ccc.CellOutput.from({capacity:change,lock:n.actor}),"0x");
 const walletIndex=escrow?2:1,witnesses=inputCells.map((_c,i)=>i===walletIndex?ccc.hexFrom(ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(85))}).toBytes()):"0x" as ccc.Hex);
 const tx=ccc.Transaction.from({cellDeps:[{outPoint:workflowCodeOutPoint(n.campaign.cellOutput.type!),depType:"code"},{outPoint:n.protocol.outPoint,depType:"code"},{outPoint:n.campaign.outPoint,depType:"code"},{outPoint:workflowTokenOutPoint(value.tokenKind),depType:"code"},...workflowWalletDeps()],inputs:inputCells.map(c=>({previousOutput:c.outPoint,since:0})),outputs,outputsData,witnesses});
 check(inputCells.reduce((sum,c)=>sum+c.cellOutput.capacity,0n)-tx.getOutputsCapacity()===FEE,"Token action fee is not exact.");
 return {...n,tx,inputCells,walletIndex,storage,escrow,funds,tokens,remaining};
}
export function validateWorkflowQaudt(value:Review){
 check(value.profileHash===REWARD_QA_PROFILE&&/^0x[0-9a-f]{64}$/.test(value.campaignTypeId)&&JSON.stringify(value).length<380_000,"Invalid token action scope or receipt size.");
 const expected=build(value),tx=ccc.Transaction.fromBytes(value.transactionHex);
 check(value.nativeClaimShannons===(expected.mixed&&value.operation==="claim"?String(expected.nativeClaim):undefined),
   "The native portion of the winner claim changed.");
 check(value.actorLockHash===expected.actor.hash()&&value.campaignTitle===expected.campaignData.metadata.title&&value.amountUnits===expected.amount.toString()&&value.balanceBefore===expected.total.toString()&&value.balanceAfter===expected.remaining.toString()&&value.reservedUnits===expected.reserved.toString()&&value.feeShannons===FEE.toString()&&value.newStorageShannons===expected.storage.toString(),"Token amounts, owner, title or protected storage changed.");
 check(tx.hash()===value.transactionHash&&tx.hash()===expected.tx.hash()&&ccc.hexFrom(tx.toBytes())===value.transactionHex&&tx.witnesses.length===expected.tx.witnesses.length,"The reviewed token transaction inputs, outputs, dependencies or bytes changed.");
 tx.witnesses.forEach((raw,i)=>{if(i!==expected.walletIndex)check(raw==="0x","Unexpected reward witness.");else{const w=ccc.WitnessArgs.fromBytes(raw);check(w.lock&&ccc.bytesFrom(w.lock).length===85&&(!w.inputType||w.inputType==="0x")&&(!w.outputType||w.outputType==="0x"),"Unexpected wallet signature witness.");}});
 return {...expected,tx};
}
export function describeWorkflowQaudtClaim(value:Review){
 check(value.operation==="claim","This is not a token winner claim.");const v=validateWorkflowQaudt(value);
 return {address:ccc.Address.from({script:v.actor,prefix:"ckt"}).toString(),awards:v.after.awards.filter((a,i)=>a.claimed&&!v.before.awards[i].claimed).map(a=>({quest:a.quest,user:a.user,rank:a.rank,amountUnits:a.amounts[v.index].toString(),...(v.mixed?{nativeShannons:String(a.amounts[0])}:{})}))};
}

async function escrowCell(client:ccc.Client,pool:ccc.Cell,guard:Guard){
 current(guard);
 let found:ccc.Cell|null=null,count=0;
 for await(const cell of client.findCells({script:pool.cellOutput.lock,scriptType:"lock",scriptSearchMode:"exact",withData:true})){
  current(guard);
  check(++count<=32,"Too many reward escrow cells.");
  if(cell.outPoint.eq(pool.outPoint)){check(sameWorkflowCell(cell,pool),"The indexed reward pool changed.");continue;}
  check(!found,"Multiple token escrows need manual recovery.");
  check(cell.cellOutput.lock.eq(pool.cellOutput.lock)&&cell.cellOutput.type,"The reward escrow lock or token type changed.");
  const live=await client.getCellLiveNoCache(cell.outPoint,true,true);
  current(guard);
  check(sameWorkflowCell(live,cell),"Token escrow index is stale.");
  found=cell;
 }
 current(guard);
 return found;
}

// A fully paid or refunded pool retains the token cell's original storage.
// Do not guess its asset from a zero balance or the list of enabled slots.
export async function readEmptyWorkflowTokenKind(client:ccc.Client,pool:ccc.Cell,guard:Guard):Promise<WorkflowTokenKind|null>{
 const escrow=await escrowCell(client,pool,guard);
 if(!escrow)return null;
 check(units(escrow)===0n,"An empty reward pool still has a nonzero token escrow.");
 if(escrow.cellOutput.type?.eq(workflowTokenScript("qaudt")))return "qaudt";
 check(escrow.cellOutput.type?.eq(workflowTokenScript("points")),"Unknown reward escrow token.");
 return "points";
}
export async function readWorkflowQaudtEscrow(client:ccc.Client,pool:ccc.Cell,total:bigint,guard:Guard,tokenKind:WorkflowTokenKind="qaudt"){
 const token=workflowTokenScript(tokenKind),escrow=await escrowCell(client,pool,guard);
 check(!escrow||escrow.cellOutput.type?.eq(token),"This token page cannot spend another asset escrow.");
 check(escrow?units(escrow)===total:total===0n,"Escrow amount differs from the reward pool.");
 return escrow;
}
export async function readWorkflowQaudt(signer:ccc.Signer,id:string,guard:Guard=()=>true,tokenKind:WorkflowTokenKind="qaudt"){
 const loaded=await readWorkflowFunding(signer,id,guard),actor=workflowRewardActor(ccc.hexFrom((await signer.getRecommendedAddressObj()).script.toBytes()));current(guard);
 check(actor.hash()===loaded.snapshot.lockHash,"The current wallet changed.");const n=facts(loaded.pool,loaded.snapshot.protocolCell,loaded.snapshot.campaignCell!,id,actor,tokenKind),escrow=await readWorkflowQaudtEscrow(signer.client,loaded.pool,n.total,guard,tokenKind);
 if(n.mixed)check(n.state.revision<2n?!escrow:!!escrow,"Check the mixed Points escrow before continuing.");
 const claimableAwards=n.state.awards.filter(a=>!a.claimed&&a.lock===ccc.hexFrom(actor.toBytes())&&
   (a.amounts[n.index]>0n||n.mixed&&a.amounts[0]>0n));
 const batch=claimableAwards.slice(0,16);
 const claimable=batch.reduce((sum,a)=>sum+a.amounts[n.index],0n);
 const nativeClaimable=n.mixed?batch.reduce((sum,a)=>sum+a.amounts[0],0n):0n;
 return {...loaded,actor,escrow,tokenKind,tokenIndex:n.index,total:n.total,reserved:n.reserved,unused:n.total-n.reserved,
   mixed:n.mixed,canManageMixed:n.mixed&&n.access.canEdit,nativeClaimable,claimable,claimableAwards,canClaim:n.state.concluded&&(claimable>0n||nativeClaimable>0n),
   canDeposit:n.mixed?n.canFund&&n.state.revision===1n:n.access.canEdit&&!n.state.concluded,
   canConclude:n.mixed?n.canPublish:n.access.canEdit&&!n.state.concluded,
   canReclaim:!n.mixed&&n.state.concluded&&n.state.owner===actor.hash()&&(n.access.owner||n.access.admin)&&n.total>n.reserved};
}
async function fresh(signer:ccc.Signer,value:Review,guard:Guard){
 assertNoPendingQaudtResults(value.campaignTypeId,value.actorLockHash);
 const reviewed=validateWorkflowQaudt(value),snapshot=await readWorkflowRewardAuthority(signer,value.campaignTypeId,guard);current(guard);
 check(snapshot.actor.eq(reviewed.actor)&&snapshot.lockHash===value.actorLockHash&&sameWorkflowCell(snapshot.protocolCell,reviewed.protocol)&&sameWorkflowCell(snapshot.campaignCell,reviewed.campaign),"The QA wallet, Protocol or campaign changed. Review again.");
 await checkWorkflowTokenDependency(signer.client,snapshot.protocolCell,value.tokenKind,value.operation==="fund",guard);
 const [lives,known,actualEscrow]=await Promise.all([Promise.all(reviewed.inputCells.map(c=>signer.client.getCellLiveNoCache(c.outPoint,true,true))),signer.client.getTransactionNoCache(value.transactionHash),readWorkflowQaudtEscrow(signer.client,reviewed.pool,reviewed.total,guard,value.tokenKind),readConfirmedRewardWorkflowCode(signer.client,guard,reviewed.campaign.cellOutput.type!)]);current(guard);
 if(reviewed.mixed){
  const pool=await readMixedV2Pool(signer.client,reviewed.campaign,guard);
  check(sameWorkflowCell(pool,reviewed.pool),"The mixed reward pool changed. Review it again.");
 }
 check(!known,"This token action is already known. Check its saved receipt.");reviewed.inputCells.forEach((c,i)=>check(sameWorkflowCell(lives[i],c),"Reviewed QA reward or wallet inputs changed or were spent."));check(reviewed.escrow?actualEscrow&&sameWorkflowCell(actualEscrow,reviewed.escrow):!actualEscrow,"Token escrow changed after review.");return reviewed.tx;
}
export async function prepareWorkflowQaudt(signer:ccc.Signer,id:string,operation:WorkflowQaudtOperation,quest=0,amount="0",guard:Guard=()=>true,tokenKind:WorkflowTokenKind="qaudt"):Promise<WorkflowQaudtPrepared>{
 const loaded=await readWorkflowQaudt(signer,id,guard,tokenKind),snapshot=loaded.snapshot,token=workflowTokenScript(tokenKind),tokens:ccc.Cell[]=[];let total=0n,scanned=0;
 if(operation==="fund")for await(const cell of signer.client.findCells({script:loaded.actor,scriptType:"lock",scriptSearchMode:"exact",withData:true})){current(guard);check(++scanned<=64,"Wallet token scan exceeded its limit.");if(!cell.cellOutput.type?.eq(token)||loaded.mixed&&units(cell)===0n)continue;check(tokens.length<16,"Too many wallet token cells for one deposit.");tokens.push(cell);total+=units(cell);if(total>=parseWorkflowQaudt(amount,tokenKind))break;}
 if(operation==="fund")check(total>=parseWorkflowQaudt(amount,tokenKind),`Not enough wallet ${workflowTokenLabel(tokenKind)} for this deposit.`);
 const newStorage=operation==="fund"&&!loaded.escrow?ccc.CellOutput.from({lock:loaded.pool.cellOutput.lock,type:token},ccc.hexFrom(ccc.numToBytes(0n,16))).capacity:operation==="reclaim"||operation==="claim"&&loaded.claimable>0n?ccc.CellOutput.from({lock:loaded.actor,type:token},ccc.hexFrom(ccc.numToBytes(0n,16))).capacity:0n;
 const minimumFunds=newStorage+FEE+ccc.CellOutput.from({lock:loaded.actor},"0x").capacity;
 let funds:ccc.Cell|undefined,count=0;
 for await(const cell of signer.client.findCells({script:loaded.actor,scriptType:"lock",scriptSearchMode:"exact",withData:true})){current(guard);check(++count<=64,"No suitable plain fee input within the wallet scan limit.");if(cell.cellOutput.type||cell.outputData!=="0x"||cell.cellOutput.capacity<minimumFunds)continue;funds=cell;break;}
 check(funds,"A plain wallet cell is required for storage and the network fee.");
 const draft={...(loaded.mixed&&operation==="claim"?{nativeClaimShannons:String(loaded.nativeClaimable)}:{}),...(tokenKind==="points"?{tokenKind}:{}),schema:"ckboost-workflow-qaudt-prepared/v1" as const,profileHash:REWARD_QA_PROFILE,campaignTypeId:id,campaignTitle:loaded.snapshot.campaignData!.metadata.title,operation,quest,amountUnits:amount,balanceBefore:"",balanceAfter:"",reservedUnits:"",actorLockHash:loaded.actor.hash(),actorLock:ccc.hexFrom(loaded.actor.toBytes()),feeShannons:FEE.toString(),newStorageShannons:"",transactionHash:"0x" as ccc.Hex,transactionHex:"0x" as ccc.Hex,protocol:workflowCellJson(snapshot.protocolCell),campaign:workflowCellJson(snapshot.campaignCell!),pool:workflowCellJson(loaded.pool),escrow:loaded.escrow?workflowCellJson(loaded.escrow):null,funds:workflowCellJson(funds),tokens:tokens.map(workflowCellJson)};
 if(operation==="reclaim")draft.amountUnits=loaded.unused.toString();
 if(operation==="claim")draft.amountUnits=loaded.claimable.toString();
 const built=build(draft),prepared={...draft,balanceBefore:built.total.toString(),balanceAfter:built.remaining.toString(),reservedUnits:built.reserved.toString(),newStorageShannons:built.storage.toString(),transactionHash:built.tx.hash(),transactionHex:ccc.hexFrom(built.tx.toBytes())};await fresh(signer,prepared,guard);return prepared;
}
export const workflowQaudtAction=createWorkflowSignedAction<WorkflowQaudtPrepared,WorkflowQaudtReceipt>({receiptSchema:"ckboost-workflow-qaudt-receipt/v1",key:(id,actor)=>`ckboost:workflow-qaudt:${REWARD_QA_PROFILE}:${id}:${actor}`,label:"Token quest reward action",validate:validateWorkflowQaudt,fresh,receipt:(value,transactionHex)=>({...value,schema:"ckboost-workflow-qaudt-receipt/v1",phase:"signed",transactionHex})});
