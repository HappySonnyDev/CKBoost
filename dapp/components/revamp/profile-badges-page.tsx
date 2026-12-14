"use client";

import { ccc } from "@ckb-ccc/connector-react";
import { useProtocol } from "@/lib/providers/protocol-provider";
import { useHeaderAccount } from "@/lib/revamp/use-header-account";
import { useProfileBadges } from "@/lib/revamp/use-profile-badges";
import { ProfileBadges } from "./profile-badges";
import { RevampSiteShell } from "./site-shell";
import { getIsolatedRuntime } from "@/lib/ckb/isolated-runtime.mjs";
import { QA_ACHIEVEMENTS_PROFILE, QA_ACHIEVEMENTS_PROTOCOL } from "@/lib/revamp/qa-achievements-model";

export function ProfileBadgesPage() {
  const { open } = ccc.useCcc();
  const protocol = useProtocol();
  const account = useHeaderAccount({ protocolCell: protocol.protocolCell, protocolLoading: protocol.isLoading, protocolError: protocol.error });
  const identity = account.address && account.lockHash ? { address: account.address, lockHash: account.lockHash } : null;
  const badges = useProfileBadges({ protocolCell: protocol.protocolCell, identity });
  let firstSubmissionReviewHref: string | undefined;
  try {
    const runtime = getIsolatedRuntime();
    if (runtime?.network === "testnet" && runtime.profileHash === QA_ACHIEVEMENTS_PROFILE &&
      protocol.protocolCell?.cellOutput.type?.hash() === QA_ACHIEVEMENTS_PROTOCOL && identity &&
      badges.definitionsStatus === "ready" && badges.badges.some(badge => !badge.claimed && badge.classification === "first-submission"))
      firstSubmissionReviewHref = `/revamp/profile/badges/first-submission?address=${encodeURIComponent(identity.address)}`;
  } catch { /* Invalid or other runtime profiles cannot enable QA claim actions. */ }
  return <RevampSiteShell><ProfileBadges connected={account.isConnected}
    scopeKey={`${identity?.lockHash ?? ""}:${protocol.protocolCell?.cellOutput.type?.hash() ?? ""}`}
    loading={account.isConnected && (protocol.isLoading || !identity && account.isLoading || badges.isLoading)}
    error={protocol.error ?? badges.error ?? (!identity && account.isConnected && !account.isLoading ? account.error ?? "The current wallet could not be loaded." : null)}
    badges={badges.badges} definitionsStatus={badges.definitionsStatus} eligibilityUnavailableReason={badges.eligibilityUnavailableReason}
    firstSubmissionReviewHref={firstSubmissionReviewHref}
    onConnect={open} onRetry={() => { account.refresh(); badges.retry(); void protocol.refreshProtocolData().catch(() => {}); }}
  /></RevampSiteShell>;
}
