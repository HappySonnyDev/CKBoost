import type {AdminTipRow} from "./admin-tipping-model";

// An approval alone is insufficient: expired proposals retain their votes.
export function isPublicTip(row: Pick<AdminTipRow, "status" | "supporters">) {
  return row.supporters.length > 0 && (row.status === "endorsing" || row.status === "granted");
}

// Keep the raw chain records intact for the admin console and payment history.
// Only the proposer and admins can still open an expired proposal by URL.
export function canViewTip(row: Pick<AdminTipRow, "status" | "proposer">, viewer: string | null, isAdmin: boolean) {
  return row.status !== "expired" || Boolean(viewer && (isAdmin || row.proposer.lockHash === viewer));
}

// The admin banner and the default queue must count the same proposals.
// Publication counts toward the approval threshold. Its voter cannot endorse again.
export function needsTipReview(row: Pick<AdminTipRow, "status" | "supporters">, viewer: string | null) {
  return !!viewer && (row.status === "pending" ||
    (row.status === "endorsing" && !row.supporters.some(hash => hash === viewer)));
}
