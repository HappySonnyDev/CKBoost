import { ccc } from "@ckb-ccc/connector-react";
import { AchievementDataVec, ConnectedTypeID, ProtocolData } from "ssri-ckboost/types";
import { toAchievementEntries } from "@/lib/ckb/achievement-cells";
import { normalizePermissionHash } from "./campaign-permissions";
import { runDiscoveryRequest } from "./discovery-loader";
import { classifyBadge, type BadgeClassification } from "./badge-presentation";

export interface ProfileBadgeIdentity {
  address: string;
  lockHash: string;
}

export interface ProfileBadge {
  id: string;
  title: string;
  /** External metadata is independent of the local design assets. */
  description: string | null;
  image: { kind: "none" };
  classification: BadgeClassification;
  metadataNeventId: string;
  claimed: boolean;
  /** Unix milliseconds. A receiver record proves claimed even if its date is invalid. */
  claimedAt: number | null;
  /** Independently verified eligibility event, never inferred from the grant time. */
  earnedAt?: number | null;
  historyPending?: boolean;
  /** null means eligibility is unknown, rather than ineligible. */
  claimable: boolean | null;
}

export const BADGE_ELIGIBILITY_UNAVAILABLE =
  "Badge eligibility is unavailable: the existing eligibility service does not isolate achievement definitions by protocol. Badge claiming is disabled here.";

export interface ProfileBadgeResult {
  definitionsStatus: "not-configured" | "ready";
  badges: ProfileBadge[];
  eligibilityUnavailableReason: string | null;
}

export function profileBadgeScope(protocolCell: ccc.Cell) {
  const type = protocolCell.cellOutput.type;
  const protocolTypeHash = normalizePermissionHash(type?.hash());
  if (!type || !protocolTypeHash) throw new Error("The current protocol is unavailable.");
  const data = ProtocolData.decode(protocolCell.outputData);
  const codes = data.protocol_config.script_code_hashes;
  const achievementCodeHash = normalizePermissionHash(ccc.hexFrom(codes.ckb_boost_achievement_type_code_hash));
  const userCodeHash = normalizePermissionHash(ccc.hexFrom(codes.ckb_boost_user_type_code_hash));
  if (!achievementCodeHash || !userCodeHash) throw new Error("The protocol's badge configuration is unavailable.");
  const registered = data.protocol_config.achievement_type_hashes;
  if (!Array.isArray(registered)) throw new Error("The protocol's badge registry is unavailable.");
  const registeredTypeHashes = new Set(registered.map(value => {
    const hash = normalizePermissionHash(ccc.hexFrom(value));
    if (!hash) throw new Error("The protocol's badge registry contains an invalid identity.");
    return hash;
  }));
  return {
    protocolTypeHash: protocolTypeHash as ccc.Hex,
    achievementCodeHash: achievementCodeHash as ccc.Hex,
    userCodeHash: userCodeHash as ccc.Hex,
    registeredTypeHashes,
    // Data changes invalidate pending reads even while the protocol's identity stays the same.
    key: `${protocolTypeHash}:${ccc.hashCkb(protocolCell.outputData)}`,
  };
}

function hasProtocolType(cell: ccc.Cell, codeHash: ccc.Hex, protocolHash: ccc.Hex): boolean {
  const type = cell.cellOutput.type;
  if (!type || type.hashType !== "type" || type.codeHash.toLowerCase() !== codeHash.toLowerCase()) return false;
  try {
    const connected = ConnectedTypeID.decode(type.args);
    return ccc.hexFrom(ConnectedTypeID.encode(connected)).toLowerCase() === type.args.toLowerCase() &&
      ccc.hexFrom(connected.connected_key).toLowerCase() === protocolHash.toLowerCase();
  } catch {
    return false;
  }
}

function grantedAtMilliseconds(value: unknown): number | null {
  try {
    const raw = BigInt(ccc.numFrom(value as ccc.NumLike));
    const milliseconds = raw >= 1_000_000_000_000n ? raw : raw * 1_000n;
    if (milliseconds <= 0n || milliseconds > 8_640_000_000_000_000n) return null;
    return Number(milliseconds);
  } catch {
    return null;
  }
}

/** Read only: no eligibility POST, wallet signature, transaction building or claim. */
export async function readProfileBadges({ client, protocolCell, identity, isCurrent = () => true }: {
  client: ccc.Client;
  protocolCell: ccc.Cell;
  identity: ProfileBadgeIdentity;
  isCurrent?: () => boolean;
}): Promise<ProfileBadgeResult> {
  const assertCurrent = () => {
    if (!isCurrent()) throw new Error("The wallet or protocol changed.");
  };
  assertCurrent();
  const scope = profileBadgeScope(protocolCell);
  const lockHash = normalizePermissionHash(identity.lockHash);
  const address = await ccc.Address.fromString(identity.address, client);
  assertCurrent();
  if (!lockHash || address.script.hash().toLowerCase() !== lockHash) throw new Error("The current wallet identity could not be verified.");

  // Shared bytecode is not a published definition. An explicit empty registry
  // is an unconfigured feature, not an RPC failure or proof of eligibility.
  if (!scope.registeredTypeHashes.size) {
    return { definitionsStatus: "not-configured", badges: [], eligibilityUnavailableReason: null };
  }

  const definitions = new Map<string, ccc.Cell>(), definitionPoints = new Set<string>();
  let definitionCursor: string | undefined, definitionsComplete = false;
  for (let page = 0; page < 20; page++) {
    assertCurrent();
    const result = await runDiscoveryRequest(client, () => client.findCellsPaged({
      script: { codeHash: scope.achievementCodeHash, hashType: "type", args: "0x" },
      scriptType: "type", scriptSearchMode: "prefix", withData: true,
    }, "asc", 100, definitionCursor));
    assertCurrent();
    for (const cell of result.cells) {
      const point = `${cell.outPoint.txHash}:${cell.outPoint.index}`;
      if (definitionPoints.has(point)) throw new Error("The badge definitions query repeated a cell. Please retry.");
      definitionPoints.add(point);
      if (!hasProtocolType(cell, scope.achievementCodeHash, scope.protocolTypeHash)) continue;
      const typeHash = cell.cellOutput.type!.hash().toLowerCase();
      if (!scope.registeredTypeHashes.has(typeHash)) continue;
      if (definitions.has(typeHash)) throw new Error("Multiple live cells identify the same published badge registry.");
      definitions.set(typeHash, cell);
    }
    if (result.cells.length < 100) { definitionsComplete = true; break; }
    if (!result.lastCursor || result.lastCursor === definitionCursor) throw new Error("The badge definitions query did not finish. Please retry.");
    definitionCursor = result.lastCursor;
  }
  if (!definitionsComplete) throw new Error("The badge definitions query exceeds the current limit. Its status is unavailable.");
  if (definitions.size !== scope.registeredTypeHashes.size) throw new Error("Some registered badge definitions are unavailable. Please retry.");
  const entries = [...definitions].flatMap(([typeHash, cell]) => {
    const decoded = AchievementDataVec.decode(cell.outputData);
    if (ccc.hexFrom(AchievementDataVec.encode(decoded)) !== cell.outputData.toLowerCase()) throw new Error("A published badge definition is not canonical.");
    const titles = new Set<string>();
    return toAchievementEntries(cell).map((entry, index) => {
      if (!entry.title || titles.has(entry.title)) throw new Error("Published badge titles must identify distinct definitions in their registry.");
      titles.add(entry.title);
      return { entry, id: `${typeHash}:${index}` };
    });
  });
  if (entries.length === 0) return { definitionsStatus: "ready", badges: [], eligibilityUnavailableReason: null };

  // Only this wallet's canonical User type connected to this protocol can match a receiver.
  // Avoid the legacy latest-user helper's fallback to an arbitrary first cell on RPC failure.
  const userCells: ccc.Cell[] = [], seen = new Set<string>();
  let cursor: string | undefined, complete = false;
  for (let page = 0; page < 20; page++) {
    assertCurrent();
    const result = await runDiscoveryRequest(client, () => client.findCellsPaged({
      script: address.script, scriptType: "lock", scriptSearchMode: "exact", withData: true,
      filter: { script: { codeHash: scope.userCodeHash, hashType: "type", args: "0x" } },
    }, "asc", 100, cursor));
    assertCurrent();
    for (const cell of result.cells) {
      const point = `${cell.outPoint.txHash}:${cell.outPoint.index}`;
      if (seen.has(point)) throw new Error("The badge receiver query repeated a cell. Please retry.");
      seen.add(point);
      if (cell.cellOutput.lock.hash().toLowerCase() === lockHash && hasProtocolType(cell, scope.userCodeHash, scope.protocolTypeHash)) userCells.push(cell);
    }
    if (result.cells.length < 100) { complete = true; break; }
    if (!result.lastCursor || result.lastCursor === cursor) throw new Error("The badge receiver query did not finish. Please retry.");
    cursor = result.lastCursor;
  }
  if (!complete) throw new Error("The badge receiver query exceeds the current limit. Its status is unavailable.");
  assertCurrent();
  let userCell = userCells[0];
  if (userCells.length > 1) {
    const ranked: Array<{cell: ccc.Cell; height: bigint}> = [];
    for (const cell of userCells) {
      const transaction = await runDiscoveryRequest(client, () => client.getTransaction(cell.outPoint.txHash));
      assertCurrent();
      if (!transaction || transaction.blockNumber === undefined || transaction.blockNumber === null) {
        throw new Error("The current badge receiver could not be determined.");
      }
      const height = BigInt(transaction.blockNumber);
      ranked.push({cell, height});
    }
    ranked.sort((a, b) => a.height === b.height ? 0 : a.height > b.height ? -1 : 1);
    if (ranked[0].height === ranked[1].height) throw new Error("Multiple badge receiver profiles exist in the latest block. The current profile is ambiguous.");
    userCell = ranked[0].cell;
  }
  const userTypeHash = userCell?.cellOutput.type?.hash().toLowerCase();
  const badges: ProfileBadge[] = entries.map(({ entry, id }) => {
    const record = userTypeHash ? entry.records.find(receiver => ccc.hexFrom(receiver.receiver_user_type_hash).toLowerCase() === userTypeHash) : undefined;
    return {
      id,
      title: entry.title,
      description: null,
      image: { kind: "none" },
      classification: classifyBadge(entry.title),
      metadataNeventId: entry.metadataNeventId,
      claimed: Boolean(record),
      claimedAt: record ? grantedAtMilliseconds(record.granted_at) : null,
      claimable: record ? false : null,
    };
  });
  assertCurrent();
  return { definitionsStatus: "ready", badges, eligibilityUnavailableReason: badges.some(badge => !badge.claimed) ? BADGE_ELIGIBILITY_UNAVAILABLE : null };
}
