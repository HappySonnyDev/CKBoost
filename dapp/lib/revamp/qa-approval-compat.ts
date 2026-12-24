import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import recovery from "@/config/reward-workflow-recovery-test.json";
import {REWARD_QA_PROFILE, REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import {withProfileDeadline, type ProfileReadScope} from "./profile-model";
import type {AdminCampaignApprovalPlan, PendingAdminCampaignApproval} from "./admin-campaigns-approval";

// The v6 QA protocol scripts reject the custom registry dep (UnidentifiedCells,
// 66). Only explicitly pinned QA campaigns use the compatibility path. Approval
// and rejection of each campaign spend the same Admin cell and cannot coexist.
const campaignId = "0x8206ed74ae944757b9cef7e30929614defaebe3994bb7ba34f09413326b23970";
const secondCampaign = "0xa299308e0c40311723fd5dfa797f36a66e955f8a8cd49b20fddb2a14c35ed7cb";
const actor = "0xf3da4d6310b03c2c62f3ce5d6b1573da3432549b7e2faa78d84e4a6e7b245192";
const claimsCampaign = "0x6cd8be1821a7d2467aa40b682ca7893dd141eb3bac4d79040e70a0c1f74f770b";
const reopenCampaign = "0x83d3ce4c8c555d22bfd59fd7fee6e3800f1c7e6b6977296243ff4c7f2a12d2d6";
const r138 = "0xa6dc7bdf9953eac98e218dd45564f413d9ff5ea68c44d900d73e64b5526ae8dc";
const r172 = "0xb33a8d2a4c6fe74777b50c11ff41c949b02084464d54129308f6a983758d50c7";
// R142 advanced the protocol. R172 separately produced the registry and
// the sole plain Admin input shared by both decisions on the D08 campaign.
const reviewedRegistry = {txHash:r172,index:0} as const;
// The recovery campaign and settlement seed were created together. Bind both
// decisions to the same live Admin change, independently of other campaigns.
const recoveryId = recovery.campaignTypeId;
const recoveryTarget = {
  point:{txHash:recovery.initializationSeed.txHash as ccc.Hex,index:0},
  dataHash:"0x538a99b4bd3bb2082fdf96275024e5d3471f4a53176fe421c683624f0783b0fa",
} as const;
const recoveryHead = {
  point:{txHash:"0x35a3cd7d593cf8a10ad6fbd49f90b7b07be4603d3b095cf2b2607917381af5c3",index:0},
  capacity:157200000000n,
  dataHash:"0x4eab2f605fee28060ba5cf8743d74cdb27b97c82bcd46ec9dd7954d6bebb7acd",
} as const;
function reviewedCampaign(id: string) {
  if (id === recoveryId) return recoveryTarget;
  if (id === claimsCampaign) return {
    point:{txHash:"0xf80dabe69585dd5859d816e5e4104926837e46910ccbaa39bc19d3cda890e1cc",index:0},
    dataHash:"0x3779816e734e5b499b1e5040df641aa2c4ce07820b65b4e330ae86e6df8dc664",
  } as const;
  if (id === reopenCampaign) return {
    point:{txHash:"0x7d1ec7dba873a93805edb88ff885c10b19a4ff2ae3393c5433afcf9fcf5c6620",index:0},
    dataHash:"0xe395ac69ab42bd9dcba79467fa77483f3613cc93ad2d48928b89d1879a0b63e4",
  } as const;
}
function reviewedHead(id: string) {
  if (id === recoveryId) return recoveryHead;
  if (id === secondCampaign) return {
    point:{txHash:r138,index:0}, capacity:141200000000n,
    dataHash:"0xde693283c38a3f3831d4651a51bd00ea89d2c67065b6858dc1540b7dbbaa86ef",
  } as const;
  if (id === claimsCampaign) return {
    point:{txHash:"0x0a3fd26e05b1ead31c49803497c688cd516a9d108cf00b0daf35b03e1a41ac96",index:0},
    capacity:144400000000n,
    dataHash:"0xd5e2734cced737ddd41bf5173b81990ccc219cfbe1e0effa1e8ea8f3e1261e13",
  } as const;
  // The full encoded protocol hash binds all three Admins in order. Only
  // the first Admin may spend the shared decision input on this campaign.
  if (id === reopenCampaign) return {
    point:{txHash:"0x0a6c8ea5bd7341619d3307bfa13cd3e6ea5a70937ee785fbee0e453108a9e67a",index:0},
    capacity:154000000000n,
    dataHash:"0x150563c8e126499c3913886d424a682dde783f14f00ce7cde1e11cef4b189387",
  } as const;
}
const storage = 3200000000n, maxFee = 1000000n;
function fundingFor(id: string) {
  if (id === recoveryId) return {
    point:{txHash:"0xb0f3947f9b121c69b7e99e5ee5715924b4610b6597c16680ca56f6463f70c495",index:1},
    capacity:9945540818n,
  } as const;
  if (id === campaignId) return {point:{txHash:"0x553e10524e7044caaa394880a236eab67da6dda9e67d409fde2e10301dbc7b8b",index:1},capacity:18799998496n} as const;
  if (id === secondCampaign) return {point:{txHash:r138,index:1},capacity:15599955276n} as const;
  if (id === claimsCampaign) return {point:{txHash:r172,index:1},capacity:12399731096n} as const;
  if (id === reopenCampaign) return {
    point:{txHash:"0x5e65113430dc81b11474a6c1b3eeb5b0e55b5e1c66b1b06db75ecadacb6ae5ea",index:1},
    capacity:656147440378n,
  } as const;
  throw Error("No dedicated QA decision input is configured for this campaign.");
}
const failed = "0x1f8482381e67a455e3047b8affc618af14d4db607c0c2f4f0ffd8e3fd2d575d2";
const failedRecovery = "0x94f863434dd5d05bef675c574d3c947e6b9368716568433a7f75970d17e86a1a";

export function qaDecision(scope: ProfileReadScope, id: string) {
  const head = reviewedHead(id);
  if ((!head && id !== campaignId) || scope.network !== "testnet" || scope.protocolHash !== REWARD_QA_PROTOCOL) return false;
  const runtime = getIsolatedRuntime();
  const admins = scope.protocol.protocol_config.admin_lock_hash_vec;
  if (runtime?.network !== "testnet" || runtime.profileHash !== REWARD_QA_PROFILE ||
      runtime.protocol.typeHash !== scope.protocolHash || !runtime.adminRegistry?.typeScript ||
      runtime.revisionHash !== "0x84c87f15bb874c15a8f0596823ad835238cbd861b746da2b9b0fbf0b5c6b3b44" ||
      runtime.current.testnet.ckboostProtocolLock?.dataHash !== "0x5e5df69eec8e7874d049ee64816bd8ffb859d3cfcd46e06bf52448216c89bb5e" ||
      runtime.current.testnet.ckboostProtocolType?.dataHash !== "0x898cf68d889645a7aae925623273a2490e1506dd1fa37a62732f07270fdb4bfc" ||
      scope.client.addressPrefix !== "ckt" || scope.client.url?.replace(/\/$/,"") !== runtime.rpcUrl.replace(/\/$/,"") ||
      scope.lockHash !== actor || admins.length !== (id === recoveryId ? 4 : id === reopenCampaign ? 3 : 1) ||
      ccc.hexFrom(admins[0]) !== actor) {
    throw Error("The independent QA campaign decision binding changed. Reload before reviewing.");
  }
  // This is a pre-write check only. After approval, both of these outputs
  // have been consumed. Recovery verifies the recorded body instead.
  if (head && (!scope.protocolCell.outPoint.eq(head.point) ||
      scope.protocolCell.cellOutput.type?.hash() !== REWARD_QA_PROTOCOL ||
      scope.protocolCell.cellOutput.capacity !== head.capacity ||
      ccc.hashCkb(scope.protocolCell.outputData) !== head.dataHash ||
      ccc.hexFrom(ProtocolData.encode(scope.protocol)) !== scope.protocolCell.outputData)) {
    throw Error("The reviewed QA protocol head changed. Reload before deciding.");
  }
  return true;
}

export async function readDecisionCells(scope: ProfileReadScope, registry: ccc.OutPoint, id: string = campaignId) {
  if (!qaDecision(scope,id)) throw Error("The QA review scope changed.");
  const parent = reviewedHead(id);
  if (reviewedCampaign(id) && !registry.eq(reviewedRegistry))
    throw Error("The reviewed QA registry changed. Reload before deciding.");
  const {point:feePoint,capacity} = fundingFor(id);
  const [head, funding, protocol] = await withProfileDeadline(() => Promise.all([
    scope.client.getCellLiveNoCache(registry, true, true),
    scope.client.getCellLiveNoCache(feePoint, true, true),
    parent ? scope.client.getCellLiveNoCache(parent.point, true, true) : undefined,
  ]));
  const type = getIsolatedRuntime()?.adminRegistry?.typeScript as ccc.ScriptLike | undefined;
  if (!type || !head?.outPoint.eq(registry) || !head.cellOutput.type?.eq(type) || !head.cellOutput.lock.eq(type) ||
      !funding?.outPoint.eq(feePoint) || funding.cellOutput.lock.hash() !== actor || funding.cellOutput.type ||
      funding.outputData !== "0x" || funding.cellOutput.capacity !== capacity ||
      (parent && (!protocol?.outPoint.eq(parent.point) ||
        !protocol.cellOutput.eq(scope.protocolCell.cellOutput) || protocol.outputData !== scope.protocolCell.outputData))) {
    throw Error("The reviewed QA registry or Admin funding input changed. Reload before deciding.");
  }
  return funding;
}

export function assertDecisionInput(tx: ccc.Transaction, id: string = campaignId) {
  const {point:feePoint} = fundingFor(id);
  if (tx.inputs.filter(i => i.previousOutput.eq(feePoint)).length !== 1) {
    throw Error("The shared QA campaign decision input changed. Nothing was sent.");
  }
}

/** Rejection grows a different state cell. Its storage can exceed the shared
 * input, so additional capacity may only come from the same Admin's plain cells. */
export function qaRejectionCheck(scope: ProfileReadScope, id: string, registry: ccc.Cell,
    result: ccc.CellOutput, data: ccc.Hex, target: ccc.OutPoint) {
  if (!reviewedHead(id)) return;
  const campaign = reviewedCampaign(id);
  if (campaign && (!target.eq(campaign.point) || !registry.outPoint.eq(reviewedRegistry)))
    throw Error("The reviewed QA campaign or registry changed.");
  const expected = ccc.CellOutput.fromBytes(result.toBytes());
  const {point,capacity} = fundingFor(id);
  return async (tx: ccc.Transaction) => {
    if (!qaDecision(scope,id)) throw Error("The QA review scope changed.");
    assertDecisionInput(tx,id);
    if (!tx.inputs[0]?.previousOutput.eq(registry.outPoint) ||
        new Set(tx.inputs.map(i => ccc.hexFrom(i.previousOutput.toBytes()))).size !== tx.inputs.length ||
        ![target,scope.protocolCell.outPoint].every(p => tx.cellDeps.some(d => d.depType === "code" && d.outPoint.eq(p))) ||
        tx.outputs.length > 2 || !tx.outputs[0]?.eq(expected) || tx.outputsData[0] !== data ||
        (tx.outputs[1] && (tx.outputs[1].type || tx.outputsData[1] !== "0x" || tx.outputs[1].lock.hash() !== actor)))
      throw Error("The reviewed QA rejection authority, registry output or change was modified.");
    let available = registry.cellOutput.capacity + capacity;
    for (const {previousOutput} of tx.inputs.slice(1)) {
      if (previousOutput.eq(point)) continue;
      const extra = await withProfileDeadline(() => scope.client.getCellLiveNoCache(previousOutput,true,true));
      if (!extra?.outPoint.eq(previousOutput) || extra.cellOutput.lock.hash() !== actor ||
          extra.cellOutput.type || extra.outputData !== "0x")
        throw Error("QA rejection storage must be funded by plain Admin inputs.");
      available += extra.cellOutput.capacity;
    }
    const fee = available - tx.getOutputsCapacity();
    if (fee <= 0n || fee > maxFee) throw Error("The QA rejection network fee is outside the reviewed range.");
  };
}

export function approvalDependencies(qa: boolean, registry: ccc.OutPoint | undefined, target: ccc.OutPoint) {
  if (qa && !registry) throw Error("The QA decision registry is unavailable.");
  return registry ? (qa ? [target] : [registry,target]) : [];
}

export function assertQaApprovalBody(tx: ccc.Transaction, scope: ProfileReadScope, registry: ccc.OutPoint, target: ccc.OutPoint, plan: AdminCampaignApprovalPlan) {
  if (!qaDecision(scope,plan.campaignId)) throw Error("The QA review scope changed.");
  assertDecisionInput(tx,plan.campaignId);
  const protocol = scope.protocolCell;
  const fee = protocol.cellOutput.capacity + fundingFor(plan.campaignId).capacity - tx.getOutputsCapacity();
  const {last_updated} = ProtocolData.decode(tx.outputsData[0]);
  const head = reviewedHead(plan.campaignId);
  const campaign = reviewedCampaign(plan.campaignId);
  if (campaign && (!target.eq(campaign.point) || !registry.eq(reviewedRegistry) ||
      plan.campaignDataHash !== campaign.dataHash))
    throw Error("The reviewed QA campaign or registry changed.");
  if (head &&
      (plan.actorLockHash !== actor || plan.protocolHash !== REWARD_QA_PROTOCOL ||
       plan.protocolOutPoint !== head.point.txHash + ":0" || plan.protocolDataHash !== head.dataHash ||
       plan.campaignOutPoint !== target.txHash + ":" + target.index ||
       tx.outputsData[0] !== ccc.hexFrom(ProtocolData.encode({...scope.protocol,
          campaigns_approved:[...scope.protocol.campaigns_approved,plan.campaignId],last_updated})))) {
    throw Error("The dedicated QA approval differs from the reviewed campaign or protocol.");
  }
  if (tx.inputs.length !== 2 || !tx.inputs[0].previousOutput.eq(protocol.outPoint) ||
      ccc.numFrom(last_updated) < ccc.numFrom(scope.protocol.last_updated) ||
      tx.outputsData[0] !== ccc.hexFrom(ProtocolData.encode({...plan.updated,last_updated})) ||
      tx.cellDeps.some(d => d.outPoint.eq(registry)) ||
      !tx.cellDeps.some(d => d.depType === "code" && d.outPoint.eq(target)) ||
      tx.outputs.length !== 2 || !tx.outputs[0].lock.eq(protocol.cellOutput.lock) ||
      !tx.outputs[0].type?.eq(protocol.cellOutput.type!) ||
      tx.outputs[0].capacity !== protocol.cellOutput.capacity + storage ||
      tx.outputs[1].type || tx.outputsData[1] !== "0x" || tx.outputs[1].lock.hash() !== actor ||
      fee <= 0n || fee > maxFee) throw Error("The QA campaign approval inputs, dependencies or cost changed.");
}

// Called alongside the canonical parent and protocol delta checks. It must not
// require the *current* protocol outpoint to match the consumed parent.
export function assertRecordedQaApproval(tx: ccc.Transaction, receipt: PendingAdminCampaignApproval) {
  const head = reviewedHead(receipt.campaignId);
  if (!head || receipt.network !== "testnet" || receipt.protocolHash !== REWARD_QA_PROTOCOL) return;
  assertDecisionInput(tx, receipt.campaignId);
  const campaign = reviewedCampaign(receipt.campaignId);
  if (campaign &&
      (!tx.cellDeps.some(d => d.depType === "code" && d.outPoint.eq(campaign.point)) ||
       tx.cellDeps.some(d => d.outPoint.eq(reviewedRegistry))))
    throw Error("The recorded QA campaign dependencies changed. Keep the receipt.");
  const fee = head.capacity + fundingFor(receipt.campaignId).capacity - tx.getOutputsCapacity();
  if (receipt.actorLockHash !== actor || tx.inputs.length !== 2 || !tx.inputs[0].previousOutput.eq(head.point) ||
      tx.outputs.length !== 2 || tx.outputs[0].type?.hash() !== REWARD_QA_PROTOCOL ||
      tx.outputs[0].capacity !== head.capacity + storage || tx.outputs[1].type ||
      tx.outputsData[1] !== "0x" || tx.outputs[1].lock.hash() !== actor || fee <= 0n || fee > maxFee)
    throw Error("The recorded QA approval has different inputs, Admin change or fees. Keep the receipt.");
}

// Only known node rejections may be archived, on their original sites.
// Missing/unknown status alone never releases a receipt.
export function isFailedQaAttempt(receipt: PendingAdminCampaignApproval) {
  if (typeof window === "undefined" || receipt.network !== "testnet" ||
      receipt.protocolHash !== REWARD_QA_PROTOCOL || receipt.actorLockHash !== actor) return false;
  if (receipt.campaignId === recoveryId)
    return window.location.origin === "https://ckboost-revamp-qa.netlify.app" && receipt.transactionHash === failedRecovery;
  return process.env.NODE_ENV === "development" && window.location.origin === "http://localhost:9014" &&
    receipt.campaignId === campaignId && receipt.transactionHash === failed;
}

export async function verifyFailedAttempt(scope: ProfileReadScope, plan: AdminCampaignApprovalPlan,
    receipt: PendingAdminCampaignApproval, registry: ccc.OutPoint | undefined) {
  if (!isFailedQaAttempt(receipt) || plan.campaignId !== receipt.campaignId || !qaDecision(scope, plan.campaignId) || !registry)
    throw Error("The previous QA approval cannot be archived in this state.");
  const matches = plan.campaignId === recoveryId
    ? plan.protocolOutPoint === recoveryHead.point.txHash + ":0" && plan.protocolDataHash === recoveryHead.dataHash &&
      plan.campaignOutPoint === recoveryTarget.point.txHash + ":0" && plan.campaignDataHash === recoveryTarget.dataHash &&
      plan.actorLockHash === actor && plan.protocolHash === REWARD_QA_PROTOCOL
    : plan.protocolOutPoint === "0x5b0cb77c856420c24ba84070b9b0baeed5d63a23148c0dc0652e09155de03c88:0" &&
      plan.protocolDataHash === "0x4bf1ef71a81c3f27d4cb7c590b3ee327678574cc5426b5b1235347ba7309358e" &&
      plan.campaignOutPoint === "0x5de6b0a6e3b551e875093b9eab81a0ba49370bcca706623b2e33a96a72fa7eba:0" &&
      plan.campaignDataHash === "0x616e4c80c208984f34806c937f9687b560313ad3da5680d5ee63c7125045d038";
  if (!matches) {
    throw Error("The previous QA approval cannot be archived in this state.");
  }
  await readDecisionCells(scope, registry, plan.campaignId);
  const [protocol, campaign, status] = await withProfileDeadline(() => Promise.all([
    scope.client.getCellLiveNoCache(scope.protocolCell.outPoint, true, true),
    scope.client.getCellLiveNoCache({txHash:plan.campaignOutPoint.split(":")[0] as ccc.Hex,index:0}, true, true),
    scope.client.getTransactionNoCache(receipt.transactionHash),
  ]));
  if (!protocol?.outPoint.eq(scope.protocolCell.outPoint) || ccc.hashCkb(protocol.outputData) !== plan.protocolDataHash ||
      !campaign || campaign.outPoint.txHash + ":" + campaign.outPoint.index !== plan.campaignOutPoint ||
      ccc.hashCkb(campaign.outputData) !== plan.campaignDataHash ||
      (status && status.status !== "unknown" && status.status !== "rejected")) {
    throw Error("The original approval still needs confirmation. Keep its saved receipt.");
  }
}
