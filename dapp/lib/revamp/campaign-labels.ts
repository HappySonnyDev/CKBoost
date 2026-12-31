import { ccc } from "@ckb-ccc/connector-react";
import type { ProtocolDataLike } from "ssri-ckboost/types";

/** Show the verified campaign owner, even when legacy endorsement metadata differs. */
export function campaignOrganizerName(
  protocol: Pick<ProtocolDataLike, "endorsers_whitelist">,
  ownerLockHash: string | null,
): string {
  if (!ownerLockHash) return "Unknown organizer";
  const organizer = protocol.endorsers_whitelist.find(
    entry => ccc.hexFrom(entry.endorser_lock_hash).toLowerCase() === ownerLockHash,
  );
  return organizer?.endorser_name?.trim() || "Unnamed organizer";
}

export function campaignPointUnit(points: bigint): "Point" | "Points" {
  return points === 1n ? "Point" : "Points";
}

export function formatQuestPoints(value: ccc.NumLike, style: "public" | "admin"): string {
  const points = ccc.numFrom(value);
  const unit = campaignPointUnit(points);
  return style === "admin"
    ? `${points.toLocaleString("en-US")} ${unit}`
    : `${points} ${unit.toLowerCase()}`;
}
