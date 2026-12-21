import type { ccc } from "@ckb-ccc/connector-react";
import type { AdminActivityItem } from "./admin-overview-model";
import type { AdminAchievement } from "./admin-rewards-model";

export interface AdminRegistration {
  userId: ccc.Hex;
  typeHash: ccc.Hex;
  name: string | null;
  at: number;
}

/** Match claims by full User script hash, never a display name or wallet suffix.
 * Only link to a live, proven profile in the current overview. */
export function mergeAdminActivity(records: readonly AdminActivityItem[], registrations: readonly AdminRegistration[],
  achievements: readonly AdminAchievement[]): AdminActivityItem[] {
  const events = [...records];
  const profiles = new Map(registrations.map(row => [row.typeHash, row]));
  const label = (row: AdminRegistration) => row.name || `User ${row.userId.slice(0, 6)}…${row.userId.slice(-4)}`;
  for (const profile of profiles.values()) {
    events.push({id: `user:${profile.typeHash}`, kind: "user", title: "Joined CKBoost",
      description: label(profile), at: profile.at, href: `/revamp/admin/users/${profile.userId}`});
  }
  for (const badge of achievements) {
    for (const claim of badge.claims) {
      const profile = profiles.get(claim.receiverTypeHash);
      if (!profile) continue;
      events.push({id: `achievement:${claim.id}`, kind: "achievement", title: "Badge claimed",
        description: `${label(profile)} · ${badge.title}`, at: claim.grantedAt,
        href: `/revamp/admin/users/${profile.userId}`});
    }
  }
  return events.sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || a.id.localeCompare(b.id)).slice(0, 20);
}
