import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {COMMUNITY_RELEASE} from "@/lib/ckb/community-release-pins.mjs";
import {assertRewardQaRuntime, REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import {withProfileDeadline, type ProfileReadScope} from "./profile-model";
import {isOverviewAdmin} from "./admin-overview-model";
import type {AdminCampaignApprovalPlan} from "./admin-campaigns-approval";

// One native TYPE_ID per isolated deployment. The v6 Protocol scripts classify
// this type, but cannot classify the custom Registry type (exit 66). Approval
// spends P and reads D. Rejection spends R+D, recreates D and reads P. Each
// invalidates the other, including when the two Admins fund different inputs.
export const QA_DECISION_TYPE = {
  codeHash:"0x00000000000000000000000000000000000000000000000000545950455f4944",
  hashType:"type",
  args:"0x4bfc90929f0bc9cf49621d930087547b54c5526684b15e62871e620a6527f90a",
} as const;
const maxFee = 1_000_000n;

export function isQaCampaignDecision(scope: ProfileReadScope) {
  if (scope.network !== "testnet" || scope.protocolHash !== REWARD_QA_PROTOCOL) return false;
  const r = assertRewardQaRuntime();
  const out = scope.protocolCell.cellOutput;
  if (r.revisionHash !== "0x84c87f15bb874c15a8f0596823ad835238cbd861b746da2b9b0fbf0b5c6b3b44" ||
      !r.adminRegistry || ccc.Script.from(r.adminRegistry.typeScript as ccc.ScriptLike).hash() !== COMMUNITY_RELEASE.registryTypeHash ||
      r.current.testnet.ckboostProtocolLock?.dataHash !== "0x5e5df69eec8e7874d049ee64816bd8ffb859d3cfcd46e06bf52448216c89bb5e" ||
      r.current.testnet.ckboostProtocolType?.dataHash !== "0x898cf68d889645a7aae925623273a2490e1506dd1fa37a62732f07270fdb4bfc" ||
      scope.client.addressPrefix !== "ckt" || scope.client.url?.replace(/\/$/,"") !== r.rpcUrl.replace(/\/$/,"") ||
      !out.type?.eq(r.protocol.typeScript) || out.type.hash() !== REWARD_QA_PROTOCOL ||
      !out.lock.eq(r.sources.protocolManifest.protocolLockScript as ccc.ScriptLike) ||
      ccc.hexFrom(ProtocolData.encode(scope.protocol)) !== scope.protocolCell.outputData ||
      scope.walletLock.hash() !== scope.lockHash || !isOverviewAdmin(scope))
    throw Error("The QA protocol, registry or Admin wallet changed. Reload before deciding.");
  return true;
}

async function live(scope: ProfileReadScope, point: ccc.OutPoint) {
  const cell = await withProfileDeadline(() => scope.client.getCellLiveNoCache(point,true,true));
  if (!cell?.outPoint.eq(point)) throw Error("A campaign decision input changed. Reload before signing.");
  return cell;
}

export async function readQaDecisionCell(scope: ProfileReadScope, registry: ccc.OutPoint) {
  if (!isQaCampaignDecision(scope) || !registry) throw Error("The QA decision registry is unavailable.");
  const [{cells},p,r] = await Promise.all([
    withProfileDeadline(() => scope.client.findCellsPagedNoCache({
      script: QA_DECISION_TYPE, scriptType:"type", scriptSearchMode:"exact", withData:true,
    },"asc",2)),
    live(scope,scope.protocolCell.outPoint), live(scope,registry),
  ]);
  if (cells.length !== 1 || !p.cellOutput.eq(scope.protocolCell.cellOutput) ||
      p.outputData !== scope.protocolCell.outputData || r.cellOutput.type?.hash() !== COMMUNITY_RELEASE.registryTypeHash ||
      !r.cellOutput.lock.eq(r.cellOutput.type))
    throw Error("The QA decision cell, registry or protocol is unavailable. Reload before deciding.");
  const d = await live(scope,cells[0].outPoint);
  if (!d.cellOutput.type?.eq(QA_DECISION_TYPE) || !d.cellOutput.lock.eq(r.cellOutput.lock) ||
      d.cellOutput.capacity !== 17_000_000_000n || d.outputData !== "0x" ||
      !cells[0].cellOutput.eq(d.cellOutput) || cells[0].outputData !== d.outputData)
    throw Error("The QA decision cell does not match the reviewed deployment.");
  return d;
}

function requiresDep(tx: ccc.Transaction, point: ccc.OutPoint) {
  const deps = tx.cellDeps.filter(d => d.outPoint.eq(point));
  return deps.length === 1 && deps[0].depType === "code" && !tx.inputs.some(i => i.previousOutput.eq(point));
}

// Protocol/registry capacity may only increase by required storage. Every
// additional input must be empty, untyped capacity of this exact signer.
async function assertPayment(tx: ccc.Transaction, scope: ProfileReadScope, state: ccc.Cell, extra?: ccc.Cell) {
  const start = extra ? 2 : 1;
  const change = tx.outputs[start];
  if (!isQaCampaignDecision(scope) || tx.inputs.length <= start || tx.inputs.length > 100 ||
      !tx.inputs[0].previousOutput.eq(state.outPoint) ||
      new Set(tx.inputs.map(i => ccc.hexFrom(i.previousOutput.toBytes()))).size !== tx.inputs.length ||
      tx.outputs.length !== start+1 || tx.outputsData.length !== tx.outputs.length ||
      change.type || !change.lock.eq(scope.walletLock) || tx.outputsData[start] !== "0x")
    throw Error("The QA decision inputs or Admin change were modified.");
  const plain = await Promise.all(tx.inputs.slice(start).map(i => live(scope,i.previousOutput)));
  if (plain.some(c => c.cellOutput.type || c.outputData !== "0x" || !c.cellOutput.lock.eq(scope.walletLock)))
    throw Error("Only plain capacity of the current Admin may fund this decision.");
  const fee = plain.reduce((sum,c) => sum+c.cellOutput.capacity,state.cellOutput.capacity) +
    (extra?.cellOutput.capacity ?? 0n) - tx.getOutputsCapacity();
  if (fee <= 0n || fee > maxFee) throw Error("The QA decision network fee is outside the reviewed range.");
}

export async function assertQaRejectionBody(tx: ccc.Transaction, scope: ProfileReadScope, registry: ccc.Cell,
    decision: ccc.Cell, output: ccc.CellOutput, encoded: ccc.Hex, target: ccc.OutPoint) {
  if (!tx.inputs[1]?.previousOutput.eq(decision.outPoint) || !tx.outputs[1]?.eq(decision.cellOutput) ||
      tx.outputsData[1] !== decision.outputData || !tx.outputs[0]?.eq(output) || tx.outputsData[0] !== encoded ||
      !requiresDep(tx,target) || !requiresDep(tx,scope.protocolCell.outPoint))
    throw Error("The QA rejection authority, decision cell or registry output was modified.");
  await Promise.all([live(scope,target),assertPayment(tx,scope,registry,decision)]);
}

export async function assertQaApprovalTransaction(tx: ccc.Transaction, scope: ProfileReadScope,
    registry: ccc.OutPoint, decision: ccc.Cell, target: ccc.OutPoint, plan: AdminCampaignApprovalPlan) {
  const p = scope.protocolCell;
  const {last_updated} = ProtocolData.decode(tx.outputsData[0]);
  const data = ccc.hexFrom(ProtocolData.encode({...scope.protocol,
    campaigns_approved:[...scope.protocol.campaigns_approved,plan.campaignId],last_updated}));
  const expected = ccc.CellOutput.from({lock:p.cellOutput.lock,type:p.cellOutput.type},data);
  if (expected.capacity < p.cellOutput.capacity) expected.capacity = p.cellOutput.capacity;
  if (plan.protocolHash !== scope.protocolHash || plan.actorLockHash !== scope.lockHash ||
      plan.protocolOutPoint !== p.outPoint.txHash+":"+p.outPoint.index || plan.protocolDataHash !== ccc.hashCkb(p.outputData) ||
      plan.campaignOutPoint !== target.txHash+":"+target.index || !tx.outputs[0]?.eq(expected) ||
      ccc.numFrom(last_updated) < ccc.numFrom(scope.protocol.last_updated) || tx.outputsData[0] !== data ||
      data !== ccc.hexFrom(ProtocolData.encode({...plan.updated,last_updated})) ||
      tx.cellDeps.some(d => d.outPoint.eq(registry)) || !requiresDep(tx,target) || !requiresDep(tx,decision.outPoint))
    throw Error("The QA approval dependencies, protocol update or storage cost changed.");
  const [campaign] = await Promise.all([live(scope,target),assertPayment(tx,scope,p)]);
  if (ccc.hashCkb(campaign.outputData) !== plan.campaignDataHash) throw Error("The reviewed campaign changed.");
}
