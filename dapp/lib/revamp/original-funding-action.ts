import { ccc } from "@ckb-ccc/connector-react";
import audit from "@/config/qa-original-funding-audit.json";
import { QA_FUNDING_RELEASE as release } from "@/lib/ckb/qa-funding-release-pins.mjs";
import { auditPoint, auditedFundingInputs, findOriginalRefund, matchOriginalRefund, originalFundingAudit, originalRefundBody, ORIGINAL_REFUND_FEE } from "./original-funding-refund";
import { createWorkflowSignedAction } from "./reward-workflow-signed-action";
import { assertRewardQaRuntime, assertRewardQaScope, REWARD_QA_PROFILE } from "./reward-qa-scope";
import { sameWorkflowCell, workflowOperatorLock, workflowCheck as check, workflowCurrent as current, workflowCellJson } from "./reward-workflow-code";
import { readCreationAuthorization } from "./creation-authorization";
import { readWorkflowPool } from "./reward-workflow-initialization";
import { decodeRewardWorkflow, workflowTotals } from "./reward-workflow-codec";
import { verifyQaAchievementClaimSignature } from "./qa-achievements-claim-transactions";
import { QA_UDT_TYPE_SCRIPT } from "./qa-udt-setup";
import { qaCompletionTokenDependency } from "./qa-completion-token";
import type { RefundRequest } from "./reward-reclaim-action";
import type { WorkflowDeploymentCell } from "./reward-workflow-deployment";

type Guard = () => boolean;
export interface OriginalPreview {
  schema: "ckboost-original-refund-prepared/v1";
  profileHash: string;
  campaignTypeId: string;
  actorLockHash: ccc.Hex;
  transactionHash: ccc.Hex;
  transactionHex: ccc.Hex;
  funds: WorkflowDeploymentCell;
  units: string;
  capacity: string;
  feeShannons: string;
  address: string;
}
export interface OriginalReceipt extends Omit<OriginalPreview,"schema"> {
  schema: "ckboost-original-refund-receipt/v1";
  phase: "signed" | "broadcast-attempted";
}
type Review = OriginalPreview | OriginalReceipt;
export interface OriginalInfo {
  units: bigint;
  capacity: bigint;
  address: string;
  receipt: OriginalReceipt | null;
  confirmed: boolean;
}
function deployment(id: string, actor: string) {
  const r = assertRewardQaRuntime(), proof = r.fundingReclaim, code = r.current.testnet.ckboostFundingLock;
  check(release.verified && proof && code && proof.parentRevisionHash === release.parentRevisionHash &&
    r.revisionHash === proof.revisionHash && proof.typeHash === audit.typeHash && code.typeHash === proof.typeHash &&
    proof.transactionHash === code.transactionHash && code.index === "0x0" &&
    code.contractSize === release.byteLength && code.dataHash === release.dataHash &&
    originalFundingAudit(id) && actor === audit.owner && workflowOperatorLock().hash() === actor,
  "An independently confirmed QA funding upgrade and the original funder are required.");
  return {r,proof,code,point:ccc.OutPoint.from({txHash:code.transactionHash,index:code.index})};
}
export function isOriginalRefundEnabled(id: string, actor: string) {
  if (process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA !== "1" || !originalFundingAudit(id)) return false;
  try { deployment(id,actor); return true; } catch { return false; }
}
const address = () => ccc.Address.from({script:workflowOperatorLock(),prefix:"ckt"}).toString();
function validate(value: Review) {
  const {point} = deployment(value.campaignTypeId, value.actorLockHash);
  const signed = value.schema === "ckboost-original-refund-receipt/v1";
  check((signed || value.schema === "ckboost-original-refund-prepared/v1") && value.profileHash === REWARD_QA_PROFILE &&
    value.transactionHex.length < 24000 && value.address === address(), "Invalid Testnet refund receipt.");
  const body = originalRefundBody(value.campaignTypeId, point, ccc.Cell.from(value.funds));
  const tx = matchOriginalRefund(body.tx,value.transactionHex,signed);
  check(tx.hash() === value.transactionHash && value.feeShannons === String(ORIGINAL_REFUND_FEE) &&
    value.units === String(body.units) && value.capacity === String(body.capacity), "The displayed refund changed.");
  return {...body,tx};
}

async function scope(signer: ccc.Signer, id: string, actor: string, guard: Guard) {
  const client = signer.client, {r,code,point,proof} = deployment(id,actor);
  const {row,inputs,units,capacity,lock} = auditedFundingInputs(id);
  check(client.addressPrefix === "ckt" && client.url.replace(/\/$/,"") === r.rpcUrl.replace(/\/$/,""),
    "Use the independent QA Testnet client.");
  current(guard);
  const [snapshot, liveCode, tip, header, settled] = await Promise.all([
    readCreationAuthorization(signer,id,guard),client.getCellLiveNoCache(point,true,true),client.getTipHeader(),
    client.getHeaderByNumberNoCache(BigInt(proof.blockNumber)),client.getTransactionNoCache(point.txHash),
  ]);
  current(guard);
  assertRewardQaScope(snapshot);
  const {campaignCell,campaignData,protocolCell,capabilities:access} = snapshot;
  check(campaignCell && campaignData && snapshot.lockHash === actor && snapshot.campaignTypeId === id &&
    campaignCell.outPoint.eq(auditPoint(row.outpoint)) && campaignCell.cellOutput.type?.hash() === row.fullTypeHash &&
    ccc.numFrom(campaignData.ending_time) === BigInt(row.endingTime) && tip.timestamp > BigInt(row.endingTime)*1000n &&
    protocolCell.outPoint.eq(auditPoint(audit.protocolOutpoint)) &&
    ccc.hexFrom(snapshot.protocolData.protocol_config.script_code_hashes.ckb_boost_funding_lock_code_hash) === code.typeHash &&
    access.roles.owner && access.canEditCampaign && access.isApproved && access.status === "completed",
  "The funding wallet or the approved campaign changed.");
  check(liveCode && liveCode.cellOutput.type?.hash() === code.typeHash && liveCode.cellOutput.lock.eq(workflowOperatorLock()) &&
    ccc.hashCkb(liveCode.outputData) === code.dataHash && ccc.bytesFrom(liveCode.outputData).length === code.contractSize &&
    settled?.status === "committed" && settled.transaction.hash() === point.txHash &&
    settled.transaction.outputs[0].eq(liveCode.cellOutput) && settled.transaction.outputsData[0] === liveCode.outputData &&
    header && header.hash === settled.blockHash && settled.blockNumber === BigInt(proof.blockNumber) && tip.number >= settled.blockNumber+5n,
  "The approved funding upgrade could not be verified.");
  const pool = await readWorkflowPool(client,campaignCell,guard);
  check(pool && pool.outPoint.eq(auditPoint(row.pool)) && pool.cellOutput.type?.hash() === row.poolHash,
    "Refresh to verify the concluded winner pool.");
  const state = decodeRewardWorkflow(pool.outputData);
  check(state.owner === actor && state.concluded && state.awards.every(a=>a.claimed) &&
    workflowTotals(state).every(v=>v===0n), "The winner pool is not settled.");
  const {assertReviewComplete} = await import("./use-submission-review");
  await Promise.all([
    assertReviewComplete({signer,campaignTypeId:id,context:{...snapshot,campaignCell,campaignData}},guard),
    units && qaCompletionTokenDependency(client,protocolCell,ccc.Script.from(QA_UDT_TYPE_SCRIPT),{requireAccepted:false})
      .then(dep=>check(dep,"The approved Testnet token code is missing.")),
  ]);
  // Exact set, including cells with other asset types or unsolicited top-ups.
  const scan = await client.findCellsPaged({script:lock,scriptType:"lock",scriptSearchMode:"exact",withData:true},"asc",inputs.length+1);
  check(scan.cells.length === inputs.length && inputs.every(c=>scan.cells.some(x=>sameWorkflowCell(x,c))),
    "Funding changed. This refund is limited to the reviewed original deposits.");
  const required = [...inputs,protocolCell,campaignCell,pool];
  const live = await Promise.all(required.map(c=>client.getCellLiveNoCache(c.outPoint,true,true)));
  check(required.every((c,i)=>sameWorkflowCell(live[i],c)) && (await signer.getRecommendedAddressObj()).script.hash() === actor &&
    client === signer.client, "The wallet or funding cells changed.");
  current(guard);
  return {campaignCell,units,capacity,point};
}

async function fresh(signer:ccc.Signer,value:Review,guard:Guard) {
  const {tx,inputs,walletIndex} = validate(value);
  if ("phase" in value) await verifyQaAchievementClaimSignature(tx,inputs,workflowOperatorLock(),walletIndex);
  const independent = scope(signer,value.campaignTypeId,value.actorLockHash,guard);
  const fee = inputs[walletIndex];
  const [,live,known] = await Promise.all([independent,signer.client.getCellLiveNoCache(fee.outPoint,true,true),
    signer.client.getTransactionNoCache(value.transactionHash)]);
  current(guard);
  check(sameWorkflowCell(live,fee) && !known, "Check the saved refund. Its transaction or fee input changed.");
  return tx;
}
const action = createWorkflowSignedAction<OriginalPreview,OriginalReceipt>({
  label:"Reclaim unused quest funding",receiptSchema:"ckboost-original-refund-receipt/v1",
  key:(id,actor)=>["ckboost","original-refund","v1",REWARD_QA_PROFILE,id,actor].join(":"),
  validate,fresh,receipt:(value,transactionHex)=>({...value,transactionHex,schema:"ckboost-original-refund-receipt/v1",phase:"signed"}),
});
function saved({actor,id}:RefundRequest) {
  return action.read(id,actor as ccc.Hex);
}
function match(request:RefundRequest,value:Review) {
  const {actor,id,cell,signer} = request;
  const {r} = deployment(id,actor);
  check(actor===value.actorLockHash && id===value.campaignTypeId && cell.outPoint.eq(auditPoint(originalFundingAudit(id)!.outpoint)) &&
    signer.client.addressPrefix==="ckt" && signer.client.url.replace(/\/$/,"") === r.rpcUrl.replace(/\/$/,""),
    "The funding request changed. Refresh the campaign.");
}
export async function checkOriginalRefund(request:RefundRequest,receipt:OriginalReceipt,guard:Guard) {
  match(request,receipt);
  const {tx,inputs,walletIndex}=validate(receipt);
  await verifyQaAchievementClaimSignature(tx,inputs,workflowOperatorLock(),walletIndex);
  const result = await action.confirmation(request.signer.client,receipt,guard);
  current(guard);
  return result;
}
export async function readOriginalRefund(request:RefundRequest,guard:Guard):Promise<OriginalInfo> {
  let receipt=saved(request);
  if (!receipt) {
    const {id, actor, signer} = request;
    const {point, r} = deployment(id, actor);
    current(guard);
    check(signer.client.addressPrefix === "ckt" && signer.client.url.replace(/\/$/,"") === r.rpcUrl.replace(/\/$/,""),
      "Use the independent QA Testnet client.");
    const found = await findOriginalRefund(signer.client, id, point, guard);
    current(guard);
    if (found) {
      // Read only. Do not write, resume or rebroadcast a historical signature.
      receipt = {schema:"ckboost-original-refund-receipt/v1",phase:"broadcast-attempted",
        profileHash:REWARD_QA_PROFILE,campaignTypeId:id,actorLockHash:workflowOperatorLock().hash(),
        transactionHash:found.transactionHash,transactionHex:found.transactionHex,funds:workflowCellJson(found.funds),
        units:String(found.units),capacity:String(found.capacity),address:address(),feeShannons:String(ORIGINAL_REFUND_FEE)};
    }
  }
  if(receipt){
    const status=await checkOriginalRefund(request,receipt,guard);
    return {receipt,units:BigInt(receipt.units),capacity:BigInt(receipt.capacity),address:receipt.address,confirmed:status.status==="confirmed"};
  }
  const {campaignCell,units,capacity}=await scope(request.signer,request.id,request.actor,guard);
  check(sameWorkflowCell(campaignCell,request.cell),"The campaign changed.");
  return {receipt:null,units,capacity,address:address(),confirmed:false};
}
export async function prepareOriginalRefund(request:RefundRequest,guard:Guard):Promise<OriginalPreview> {
  check(!saved(request),"A funding receipt already exists. Check confirmation.");
  const {id,actor,signer}=request;
  const {point,campaignCell}=await scope(signer,id,actor,guard);
  check(sameWorkflowCell(campaignCell,request.cell),"The campaign changed.");
  const owner=workflowOperatorLock(), minimum=ccc.CellOutput.from({lock:owner},"0x").capacity+ORIGINAL_REFUND_FEE;
  const result=await signer.client.findCellsPaged({script:owner,scriptType:"lock",scriptSearchMode:"exact",withData:true},"desc",100);
  const funds=result.cells.find(c=>!c.cellOutput.type&&c.outputData==="0x"&&c.cellOutput.capacity>=minimum);
  current(guard);
  check(funds && !saved(request),"Check your saved refund and available fee balance.");
  const {tx,units,capacity}=originalRefundBody(id,point,funds);
  return {schema:"ckboost-original-refund-prepared/v1",profileHash:REWARD_QA_PROFILE,campaignTypeId:id,
    actorLockHash:owner.hash(),transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes()),funds:workflowCellJson(funds),
    units:String(units),capacity:String(capacity),address:address(),feeShannons:String(ORIGINAL_REFUND_FEE)};
}
export async function submitOriginalRefund(request:RefundRequest,preview:OriginalPreview,guard:Guard,
  onStage?: (stage: "wallet" | "submitting") => void) {
  match(request,preview);
  const receipt=await action.sign(request.signer,preview,guard, undefined, () => onStage?.("wallet"));
  current(guard);
  onStage?.("submitting");
  await action.broadcast(request.signer,request.id,receipt.actorLockHash,guard);
  return {...receipt,phase:"broadcast-attempted" as const};
}
