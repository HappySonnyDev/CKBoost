import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {assertRewardQaRuntime, REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import {verifyOriginalClaimPins} from "./completion-claim-code";
import {QA_UDT_CODE_PIN, QA_UDT_TYPE_SCRIPT} from "./qa-udt-setup";
import {qaCompletionTokenDependency} from "./qa-completion-token";
import {TESTNET_PROTOCOL_DEPENDENCY_PINS} from "./testnet-protocol-pins";
import {isMixedV2Campaign, sameWorkflowCell, workflowCheck as check, workflowCurrent as current} from "./reward-workflow-code";
import type {WorkflowState} from "./reward-workflow-codec";

export type WorkflowTokenKind = "qaudt" | "points";

// v1 receipts omitted the kind. Only an absent field is a legacy QAUDT receipt.
function checkedKind(kind: WorkflowTokenKind = "qaudt") {
  check(kind === "qaudt" || kind === "points", "Unknown reward token.");
  return kind;
}

export function workflowTokenLabel(kind?: WorkflowTokenKind): "QAUDT" | "Points" {
  return checkedKind(kind) === "points" ? "Points" : "QAUDT";
}

function pointsPin() {
  const code = assertRewardQaRuntime().current.testnet.ckboostPointsUdt;
  const pin = TESTNET_PROTOCOL_DEPENDENCY_PINS.find(p => p.name === "ckboostPointsUdt");
  check(pin && code?.isTypeId === true && code.contractName === pin.name &&
    code.typeHash === pin.codeHash && code.dataHash === pin.dataHash && code.contractSize === pin.dataBytes &&
    code.transactionHash === pin.outPoint.txHash && ccc.numFrom(code.index) === BigInt(pin.outPoint.index),
  "The independent QA Points deployment changed.");
  return {
    outPoint: {txHash: code.transactionHash as ccc.Hex, index: code.index},
    typeHash: code.typeHash, dataHash: code.dataHash, byteLength: code.contractSize,
  };
}

export function workflowTokenScript(kind: WorkflowTokenKind = "qaudt"): ccc.Script {
  return checkedKind(kind) === "points"
    ? ccc.Script.from({codeHash: pointsPin().typeHash, hashType: "type", args: REWARD_QA_PROTOCOL})
    : ccc.Script.from(QA_UDT_TYPE_SCRIPT);
}

export function workflowTokenOutPoint(kind: WorkflowTokenKind = "qaudt") {
  return checkedKind(kind) === "points" ? pointsPin().outPoint : QA_UDT_CODE_PIN.outPoint;
}

// An empty slot for a different token is normal. A balance or liability in
// another asset must never be treated as part of this single-token workflow.
export function workflowTokenSlot(state: WorkflowState, protocol: ccc.Cell, kind: WorkflowTokenKind = "qaudt", campaign?: ccc.Cell) {
  const token = workflowTokenScript(kind);
  if (kind === "points") {
    const codes = ProtocolData.decode(protocol.outputData).protocol_config.script_code_hashes;
    check(protocol.cellOutput.type?.hash() === REWARD_QA_PROTOCOL &&
      ccc.hexFrom(codes.ckb_boost_points_udt_type_code_hash) === token.codeHash,
    "The Protocol does not authorize the reviewed QA Points type.");
  }
  const index = state.assets.indexOf(ccc.hexFrom(token.toBytes()));
  check(index > 0, `This QA reward pool was initialized without ${workflowTokenLabel(kind)}.`);
  // Only the pinned V2 campaign can carry native value through a Points transition.
  // Its pool, budget, awards and recipient locks are checked by workflowRewardContext.
  if (campaign?.cellOutput.type && isMixedV2Campaign(campaign.cellOutput.type)) {
    check(kind === "points" && state.assets.length === 2 && state.assets[0] === "0x" && index === 1,
      "The mixed Testnet pool requires CKB and Points in that order.");
    return {index, token, tokenKind: kind, mixed: true};
  }
  const onlySelected = (n: bigint, i: number) => i === index || n === 0n;
  // mainnetCkb records the organizer's declaration outside the amount vector.
  // It creates no escrow liability and must not block a Points claim or refund.
  check(state.quotas.every(q => q.balances.every(onlySelected)) &&
    state.awards.every(a => a.amounts.every(onlySelected)),
  "This single-token reward pool requires all other asset balances and awards to be zero.");
  return {index, token, tokenKind: kind, mixed: false};
}

export async function checkWorkflowTokenDependency(client: ccc.Client, protocol: ccc.Cell, kind: WorkflowTokenKind = "qaudt", requireAccepted: boolean, guard: () => boolean) {
  const script = workflowTokenScript(kind);
  if (kind === "qaudt") {
    const dep = await qaCompletionTokenDependency(client, protocol, script, {requireAccepted});
    current(guard);
    check(dep?.depType === "code" && ccc.OutPoint.from(dep.outPoint).eq(QA_UDT_CODE_PIN.outPoint),
      "The exact QAUDT executable is unavailable.");
    return;
  }
  // Points are the protocol's own token. They do not use the third-party
  // allowlist. Verify the pinned live bytes, committed parent and chain depth.
  const runtime = assertRewardQaRuntime();
  check(client.addressPrefix === "ckt" && client.url?.replace(/\/$/, "") === runtime.rpcUrl.replace(/\/$/, "") &&
    protocol.cellOutput.type?.eq(runtime.protocol.typeScript), "Use the configured independent QA Testnet for Points.");
  const [live] = await Promise.all([
    client.getCellLiveNoCache(protocol.outPoint, true, true),
    verifyOriginalClaimPins(client, [pointsPin()], guard),
  ]);
  current(guard);
  check(sameWorkflowCell(live, protocol), "The QA Protocol changed. Review Points again.");
}
