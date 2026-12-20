import { ccc } from "@ckb-ccc/connector-react";
import { QA_FUNDING_RELEASE as release } from "@/lib/ckb/qa-funding-release-pins.mjs";
import { deriveFundingUpgradedRuntime } from "@/lib/ckb/qa-funding-upgrade-runtime.mjs";
import audit from "@/config/qa-original-funding-audit.json";
import { auditPoint, auditedFundingInputs } from "./original-funding-refund";
import { openCommunityReceiptStorage } from "./community-receipt-storage";
import { verifyQaAchievementClaimSignature } from "./qa-achievements-claim-transactions";
import { assertRewardQaRuntime, REWARD_QA_PROFILE, REWARD_QA_PROTOCOL } from "./reward-qa-scope";
import { createWorkflowSignedAction, type WorkflowSignedStorage } from "./reward-workflow-signed-action";
import { workflowOperatorLock, workflowCheck as check, workflowCurrent as current, workflowCellJson, workflowWalletDeps, sameWorkflowCell } from "./reward-workflow-code";
import type { WorkflowDeploymentCell } from "./reward-workflow-deployment";

type Guard = () => boolean;
const FEE = 1_000_000n;
const key = () => ["ckboost","qa-funding-release","v1",REWARD_QA_PROFILE,release.parentRevisionHash].join(":");
const owner = workflowOperatorLock;
export interface FundingUpgradeReview {
  schema:"ckboost-qa-funding-review/v1";
  campaignTypeId:string;
  actorLockHash:ccc.Hex;
  funds:WorkflowDeploymentCell;
  transactionHash:ccc.Hex;
  transactionHex:ccc.Hex;
  growthShannons:string;
  feeShannons:string;
}
export interface FundingUpgradeReceipt extends Omit<FundingUpgradeReview,"schema"> {
  schema:"ckboost-qa-funding-receipt/v1";
  phase:"signed"|"broadcast-attempted";
}
type Value=FundingUpgradeReview|FundingUpgradeReceipt;

function parent() {
  const r=assertRewardQaRuntime(), old=r.current.testnet.ckboostFundingLock;
  check(release.verified && r.schema==="ckboost-isolated-testnet-runtime/v6" && !r.fundingReclaim &&
    r.revisionHash===release.parentRevisionHash && old?.typeScript && old.typeHash===audit.typeHash &&
    r.communityAuthorization && r.communityAuthorization.transactionHash===old.transactionHash,
    "The reviewed independent QA parent is required.");
  const origin=r.communityAuthorization.codes[2];
  return {r,old,origin,previous:BigInt(String(origin.capacityShannons)),type:ccc.Script.from(old.typeScript)};
}
function bind(signer:ccc.Signer) {
  const {r}=parent();
  check(signer.client.addressPrefix==="ckt" && signer.client.url.replace(/\/$/,"")===r.rpcUrl.replace(/\/$/,"") &&
    (typeof window==="undefined" || window.location.origin==="http://localhost:9014"),
    "Only the independent Testnet wallet on localhost:9014 can review this release.");
}
export function fundingUpgradeBundle(value:Value, block:bigint) {
  const tx=ccc.Transaction.fromBytes(value.transactionHex);
  check(tx.hash()===value.transactionHash && ccc.hexFrom(tx.toBytes())===value.transactionHex &&
    tx.outputsData.length===2 && tx.outputsData[1]==="0x", "The code or wallet change changed.");
  const bytes=ccc.bytesFrom(tx.outputsData[0]);
  tx.outputsData[0]="0x";
  const bundle={schema:"ckboost-qa-funding-upgrade-confirmed/v1",network:"testnet",
    profileHash:REWARD_QA_PROFILE,protocolHash:REWARD_QA_PROTOCOL,parentRevisionHash:release.parentRevisionHash,
    transactionHash:value.transactionHash,blockNumber:String(block),transactionSkeletonHex:ccc.hexFrom(tx.toBytes()),
    funds:value.funds,dataHash:release.dataHash,byteLength:release.byteLength};
  deriveFundingUpgradedRuntime(parent().r,bundle,bytes);
  return bundle;
}
export function validateFundingUpgrade(value:Value) {
  const {previous,origin}=parent();
  check(value.actorLockHash===owner().hash() && value.campaignTypeId===REWARD_QA_PROTOCOL &&
    value.transactionHex.length<350000 && value.feeShannons===String(FEE) &&
    (value.schema==="ckboost-qa-funding-review/v1" || value.schema==="ckboost-qa-funding-receipt/v1"),
    "Incorrect QA wallet, transaction or network fee.");
  // A body check alone cannot activate a release. The activation tool replaces
  // this lower bound with the actual independently verified inclusion block.
  fundingUpgradeBundle(value,BigInt(String(origin.blockNumber))+1n);
  const tx=ccc.Transaction.fromBytes(value.transactionHex);
  check(tx.outputs[0].capacity-previous===BigInt(value.growthShannons),"The code storage estimate changed.");
  return {tx,funds:ccc.Cell.from(value.funds)};
}

async function fresh(signer:ccc.Signer,value:Value,guard:Guard) {
  bind(signer);current(guard);
  const {old,previous,type}=parent(), {tx,funds}=validateFundingUpgrade(value), client=signer.client;
  const [code,fee,tip,known,wallet,protocol,...audited]=await Promise.all([
    client.getCellLiveNoCache(tx.inputs[0].previousOutput,true,true),
    client.getCellLiveNoCache(funds.outPoint,true,true),client.getTipHeader(),
    client.getTransactionNoCache(value.transactionHash),signer.getRecommendedAddressObj(),
    client.getCellLiveNoCache(auditPoint(audit.protocolOutpoint),true,true),
    ...audit.records.map(async row=>{
      const {inputs}=auditedFundingInputs(row.id);
      const [campaign,pool,...cells]=await Promise.all([auditPoint(row.outpoint),auditPoint(row.pool),...inputs.map(c=>c.outPoint)]
        .map(p=>client.getCellLiveNoCache(p,true,true)));
      return campaign?.cellOutput.type?.hash()===row.fullTypeHash && pool?.cellOutput.type?.hash()===row.poolHash &&
        inputs.every((c,i)=>sameWorkflowCell(cells[i],c));
    }),
  ]);
  current(guard);
  check(!known && signer.client===client && wallet.script.eq(owner()) && sameWorkflowCell(fee,funds) &&
    protocol?.cellOutput.type?.hash()===REWARD_QA_PROTOCOL && audited.every(Boolean) &&
    tip.number>=BigInt(audit.auditedAtBlock),"The QA wallet, fee input or audited campaign state changed. Check any saved receipt.");
  check(code && code.cellOutput.lock.eq(owner()) && code.cellOutput.type?.eq(type) && code.cellOutput.capacity===previous &&
    ccc.bytesFrom(code.outputData).length===old.contractSize && ccc.hashCkb(code.outputData)===old.dataHash,
    "The original QA FundingLock is no longer live or changed.");
  if ("phase" in value) await verifyQaAchievementClaimSignature(tx,[code,funds],owner(),0);
  current(guard);
  return tx;
}
export const fundingUpgrade = createWorkflowSignedAction<FundingUpgradeReview,FundingUpgradeReceipt>({
  receiptSchema:"ckboost-qa-funding-receipt/v1",key,label:"Independent Testnet quest funding contract",
  validate:validateFundingUpgrade, fresh, maxReceiptChars:400000,storageProbeChars:360000,
  receipt:(value,transactionHex)=>({...value,transactionHex,schema:"ckboost-qa-funding-receipt/v1",phase:"signed"}),
});
export function fundingUpgradeStorage(){
  return openCommunityReceiptStorage(key(),raw=>{
    fundingUpgrade.read(REWARD_QA_PROTOCOL,owner().hash(),{getItem:()=>raw});
  });
}
export async function reviewFundingUpgrade(signer:ccc.Signer,guard:Guard,storage:WorkflowSignedStorage,executable?:Uint8Array) {
  bind(signer);current(guard);
  const {old,previous,type}=parent(), wallet=owner();
  check((await signer.getRecommendedAddressObj()).script.eq(wallet),"Switch to Account 1 (…2rlz) for the independent QA code cell.");
  check(!fundingUpgrade.read(REWARD_QA_PROTOCOL,wallet.hash(),storage),"Check the existing QA release receipt.");
  const bytes=executable??await fetch(release.path,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)})
    .then(async response=>{check(response.ok,"Could not load the reviewed code.");return new Uint8Array(await response.arrayBuffer());});
  check(bytes && bytes.length===release.byteLength && ccc.hashCkb(bytes)===release.dataHash,"The reviewed executable changed.");
  const occupied=ccc.CellOutput.from({lock:wallet,type},bytes).capacity;
  const growth=occupied>previous?occupied-previous:0n;
  const minimum=growth+FEE+ccc.CellOutput.from({lock:wallet},"0x").capacity;
  const cells=await signer.client.findCellsPaged({script:wallet,scriptType:"lock",scriptSearchMode:"exact",withData:true},"desc",100);
  const funds=cells.cells.find(c=>!c.cellOutput.type && c.outputData==="0x" && c.cellOutput.capacity>=minimum);
  current(guard);
  check(funds,"Account 1 needs a plain Testnet input large enough for code storage, fee and change.");
  const tx=ccc.Transaction.from({
    inputs:[{previousOutput:{txHash:old.transactionHash,index:old.index}},{previousOutput:funds.outPoint}],
    cellDeps:workflowWalletDeps(),
    outputs:[{lock:wallet,type,capacity:previous+growth},{lock:wallet,capacity:funds.cellOutput.capacity-growth-FEE}],
    outputsData:[ccc.hexFrom(bytes),"0x"],
    witnesses:[ccc.hexFrom(ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(85))}).toBytes()),"0x"],
  });
  const result:FundingUpgradeReview={schema:"ckboost-qa-funding-review/v1",campaignTypeId:REWARD_QA_PROTOCOL,actorLockHash:wallet.hash(),
    transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes()),growthShannons:String(growth),feeShannons:String(FEE),funds:workflowCellJson(funds)};
  await fresh(signer,result,guard);
  return result;
}
