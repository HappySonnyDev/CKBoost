import {ccc} from "@ckb-ccc/connector-react";
import {readPublishedPool, verifiedClaimRoute} from "./campaign-results";
import {getCreationCapabilities} from "./creation-authorization";
import {PROFILE_MAX_CAMPAIGNS, withProfileDeadline, type ProfileReadScope} from "./profile-model";
import {assertRewardQaScope, REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import {sameWorkflowCell} from "./reward-workflow-code";
import {loadWorkflowWinnerUser} from "./reward-workflow-conclusion";
import {readWorkflowRewardAuthority} from "./reward-workflow-funding";
import {describeWorkflowClaim, readLatestWorkflowClaimReceipt} from "./reward-workflow-claims";
import {describeWorkflowQaudtClaim, workflowQaudtAction} from "./reward-workflow-qaudt";
import {readWorkflowQaudtResultsReceipt} from "./reward-workflow-qaudt-results";

export interface ProfileWinnerBonus {
  id: string;
  title: string;
  rank: number | null;
  native: bigint;
  points: bigint;
  qaudt: bigint;
  /** Separately paid mainnet CKB in shannons, never part of the platform claim. */
  mainnetCkb?: bigint;
  pending: boolean;
  href: string;
}
type Asset = "native" | "points" | "qaudt";
type Guard = () => boolean;
type Result = {bonuses: ProfileWinnerBonus[]; incomplete: boolean};
const DISCOVERY_MS = 45_000;
const FINAL_WALLET_CHECK_MS = 5_000;

function bonus(id: string, title: string, awards: {rank: number}[], asset: Asset, native: bigint, units: bigint, pending: boolean): ProfileWinnerBonus {
  const base = "/revamp/rewards/qa/" + id;
  return {
    id, title, rank: awards.length === 1 ? awards[0].rank : null, native,
    points: asset === "points" ? units : 0n, qaudt: asset === "qaudt" ? units : 0n, pending,
    href: asset === "native" ? base + "/claims" : base + "/token-claims?asset=" + asset,
  };
}

// Read through the same validators as the claim pages. A saved claim may already
// have spent the pool, so it must remain reachable without a new live allocation.
function savedBonus(id: string, scope: ProfileReadScope, user: ccc.Hex) {
  const native = readLatestWorkflowClaimReceipt(id, scope.lockHash);
  const token = workflowQaudtAction.read(id, scope.lockHash);
  if (native && token) throw Error("Conflicting winner receipts.");
  const saved = native ?? token;
  if (!saved) return null;
  if (saved.campaignTypeId !== id || saved.actorLockHash !== scope.lockHash ||
      saved.actorLock !== ccc.hexFrom(scope.walletLock.toBytes())) {
    throw Error("The winner receipt belongs to a different campaign or account.");
  }
  if ("operation" in saved && saved.operation !== "claim") throw Error("Another token action needs confirmation.");
  const awards = "operation" in saved ? describeWorkflowQaudtClaim(saved).awards : describeWorkflowClaim(saved);
  if (!awards.length || awards.some(a => a.user !== user)) {
    throw Error("The winner receipt belongs to a different profile.");
  }
  return "operation" in saved
    ? bonus(id, saved.campaignTitle, awards, saved.tokenKind ?? "qaudt", BigInt(saved.nativeClaimShannons ?? "0"), BigInt(saved.amountUnits), true)
    : bonus(id, saved.campaignTitle, awards, "native", BigInt(saved.amountShannons), 0n, true);
}

async function liveBonus(signer: ccc.Signer, scope: ProfileReadScope, user: ccc.Hex, id: string, current: Guard) {
  const snapshot = await readWorkflowRewardAuthority(signer, id, current);
  if (!current() || snapshot.signer !== signer || snapshot.client !== signer.client || snapshot.campaignTypeId !== id ||
      !snapshot.actor.eq(scope.walletLock) || !sameWorkflowCell(snapshot.protocolCell, scope.protocolCell)) {
    throw Error("The profile or protocol changed.");
  }
  const {client, protocolCell, campaignCell, campaignData} = snapshot;
  const published = await readPublishedPool(client, protocolCell, campaignCell, id, current);
  if (!published || !current()) return null;
  const {pool, state} = published;
  const lock = ccc.hexFrom(scope.walletLock.toBytes());
  const own = state.awards.filter(a => a.lock === lock && !a.claimed && a.amounts.some(n => n > 0n));
  if (!own.length) return null;
  // Claims are per wallet and campaign, never per row or based on mainnetCkb.
  if (own.some(a => a.user !== user || !campaignData.quests.some(q => Number(q.quest_id) === a.quest &&
      q.accepted_submission_user_type_ids.some(value => ccc.hexFrom(value) === user)))) {
    throw Error("The reward batch does not match the approved profile.");
  }
  const route = await verifiedClaimRoute(client, protocolCell, campaignCell, pool, state, current);
  if (!route || (route.asset !== "native" && readWorkflowQaudtResultsReceipt(id, scope.lockHash))) {
    throw Error("The winner escrow is unavailable or awaiting publication confirmation.");
  }
  // Match claimWorkflowAwards' first 16 funded awards in canonical pool order.
  const batch = own.slice(0, 16);
  const sum = (index: number) => batch.reduce((total, a) => total + a.amounts[index], 0n);
  const row = bonus(id, campaignData.metadata.title, batch, route.asset, sum(0), route.index ? sum(route.index) : 0n, false);
  const mainnetCkb = batch.reduce((total, a) => total + a.mainnetCkb, 0n);
  if (mainnetCkb > 0n) row.mainnetCkb = mainnetCkb;
  return row;
}

export async function readProfileWinnerBonuses(
  signer: ccc.Signer, scope: ProfileReadScope, userId: string, campaignIds: readonly string[], current: Guard,
): Promise<Result> {
  const client = signer.client;
  const active = () => current() && signer.client === client;
  const unavailable: Result = {bonuses: [], incomplete: true};
  if (!active() || process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA !== "1" || scope.network !== "testnet" ||
      scope.protocolHash !== REWARD_QA_PROTOCOL || client.addressPrefix !== "ckt" || scope.client.addressPrefix !== "ckt" ||
      !/^0x[0-9a-f]{64}$/i.test(userId) || scope.walletLock.hash() !== scope.lockHash) return unavailable;
  // Validate the discovery snapshot before using its allowlist, including when
  // every matching campaign has a saved receipt and needs no live pool read.
  const {protocolCell, protocol, lockHash} = scope;
  assertRewardQaScope({signer, client, protocolCell, protocolData: protocol, lockHash,
    capabilities: getCreationCapabilities(lockHash, protocolCell, protocol)});
  const approved = new Set(scope.protocol.campaigns_approved.map(id => ccc.hexFrom(id)));
  const ids = [...new Set(campaignIds)].filter(id => /^0x[0-9a-f]{64}$/.test(id) && approved.has(id as ccc.Hex));
  if (ids.length > PROFILE_MAX_CAMPAIGNS) return unavailable;
  if (!ids.length) return {bonuses: [], incomplete: false};
  const user = ccc.hexFrom(userId);
  const scanUntil = Date.now() + DISCOVERY_MS - FINAL_WALLET_CHECK_MS;
  return withProfileDeadline(async signal => {
    const valid = () => !signal.aborted && active();
    const matches = async () => {
      const address = await signer.getRecommendedAddressObj();
      return valid() && address.script.eq(scope.walletLock) && address.toString() === scope.address;
    };
    if (!await matches()) return unavailable;
    const profile = await loadWorkflowWinnerUser(client, scope.protocolCell, user, valid);
    if (!valid() || !profile?.cellOutput.lock.eq(scope.walletLock)) return unavailable;

    // Recover every scoped receipt before a slow pool can block the queue.
    const rows = new Map<string, ProfileWinnerBonus>();
    let incomplete = false;
    const liveIds = ids.filter(id => {
      try {
        const saved = savedBonus(id, scope, user);
        if (!saved) return true;
        rows.set(id, saved);
      } catch { incomplete = true; }
      return false;
    });

    // Two independent readers let one make progress even if the other stalls.
    // Reserve time to recheck the wallet before returning any partial result.
    const remaining = scanUntil - Date.now();
    if (liveIds.length && remaining > 0) {
      try {
        await withProfileDeadline(async scan => {
          const reading = () => !scan.aborted && valid();
          let next = 0;
          async function worker() {
            while (reading() && next < liveIds.length) {
              const id = liveIds[next++];
              try {
                const row = await liveBonus(signer, scope, user, id, reading);
                if (reading() && row) rows.set(id, row);
              } catch { incomplete = true; }
            }
          }
          await Promise.all([worker(), worker()]);
        }, signal, remaining);
      } catch { incomplete = true; }
    } else if (liveIds.length) incomplete = true;

    if (!valid() || !await matches()) return unavailable;
    // A claim may have been signed during discovery, including for a timed-out pool.
    const bonuses: ProfileWinnerBonus[] = [];
    for (const id of ids) {
      try {
        const row = savedBonus(id, scope, user) ?? rows.get(id);
        if (row) bonuses.push(row);
      } catch { incomplete = true; }
    }
    return {bonuses, incomplete};
  }, undefined, DISCOVERY_MS);
}
