"use client";

import { lazy, Suspense, useCallback } from "react";
import { ccc } from "@ckb-ccc/connector-react";
import { useProtocol } from "@/lib/providers/protocol-provider";
import { useHeaderAccount } from "@/lib/revamp/use-header-account";
import { useProfileBadges } from "@/lib/revamp/use-profile-badges";
import { ProfileBadges, type ProfileBadgesProps } from "./profile-badges";
import { RevampSiteShell } from "./site-shell";
import { getIsolatedRuntime } from "@/lib/ckb/isolated-runtime.mjs";
import {
  QA_ACHIEVEMENTS_OWNER, QA_ACHIEVEMENTS_PROFILE, QA_ACHIEVEMENTS_PROTOCOL, QA_FIRST_WIN_REGISTRY,
  isQaFirstWinTarget,
  QA_TELEGRAM_BADGE_ADDRESS,
} from "@/lib/revamp/qa-achievements-pins";

const FirstWinAction = lazy(async () => ({
  default: (await import("./first-win-claim-action")).FirstWinClaimAction,
}));
const SubmissionAction = lazy(async () => ({
  default: (await import("./first-win-claim-action")).FirstSubmissionClaimAction,
}));
const TelegramBadgeAction = lazy(async () => ({
  default: (await import("./first-win-claim-action")).TelegramBadgeClaimAction,
}));

export function ProfileBadgesPage() {
  const { open } = ccc.useCcc();
  const protocol = useProtocol();
  const account = useHeaderAccount({ protocolCell: protocol.protocolCell, protocolLoading: protocol.isLoading, protocolError: protocol.error });
  const identity = account.address && account.lockHash ? { address: account.address, lockHash: account.lockHash } : null;
  const badges = useProfileBadges({ protocolCell: protocol.protocolCell, identity });
  const { refresh: refreshAccount } = account;
  const { retry: retryBadges } = badges;
  const { refreshProtocolData } = protocol;
  const refresh = useCallback(() => {
    refreshAccount();
    retryBadges();
    void refreshProtocolData().catch(() => {});
  }, [refreshAccount, retryBadges, refreshProtocolData]);
  let firstSubmissionReviewHref: string | undefined;
  let restrictedTelegramBadgeId: string | undefined;
  const claimActions: NonNullable<ProfileBadgesProps["claimActions"]> = [];
  try {
    const runtime = getIsolatedRuntime();
    if (runtime?.network === "testnet" && runtime.profileHash === QA_ACHIEVEMENTS_PROFILE &&
      runtime.protocol?.typeHash === QA_ACHIEVEMENTS_PROTOCOL &&
      protocol.protocolCell?.cellOutput.type?.hash() === QA_ACHIEVEMENTS_PROTOCOL && identity &&
      badges.definitionsStatus === "ready") {
      // Only the designated QA account has a Telegram proof to check.
      if (identity.address !== QA_TELEGRAM_BADGE_ADDRESS)
        restrictedTelegramBadgeId = `${QA_FIRST_WIN_REGISTRY}:2`;
      if (identity.lockHash !== QA_ACHIEVEMENTS_OWNER && badges.badges.some(badge => !badge.claimed && badge.classification === "first-submission"))
        firstSubmissionReviewHref = `/revamp/profile/badges/first-submission?address=${encodeURIComponent(identity.address)}`;
      for (const badge of badges.badges) {
        if (badge.claimable !== true || badge.claimed !== false) continue;
        const {classification, id} = badge;
        let Action;
        if (classification === "first-submission" && id === `${QA_FIRST_WIN_REGISTRY}:0` && firstSubmissionReviewHref) {
          Action = SubmissionAction;
        } else if (classification === "first-quest-win" && id === `${QA_FIRST_WIN_REGISTRY}:1` &&
            badge.earnedAt && isQaFirstWinTarget(identity.address, identity.lockHash)) {
          Action = FirstWinAction;
        } else if (classification === "telegram-verification" && id === `${QA_FIRST_WIN_REGISTRY}:2` &&
            identity.address === QA_TELEGRAM_BADGE_ADDRESS) {
          Action = TelegramBadgeAction;
        } else continue;
        claimActions.push({
          badgeId: id, classification,
          render: (onConfirmed, renderInfo) => <Suspense fallback={<>
            {renderInfo("Checking your claim status…")}<span role="status">Checking approval…</span>
          </>}>
            <Action address={identity.address} onConfirmed={onConfirmed} renderInfo={renderInfo} />
          </Suspense>,
        });
      }
    }
  } catch { /* Invalid or other runtime profiles cannot enable QA claim actions. */ }
  return <RevampSiteShell><ProfileBadges connected={account.isConnected}
    scopeKey={`${identity?.lockHash ?? ""}:${protocol.protocolCell?.cellOutput.type?.hash() ?? ""}`}
    loading={account.isConnected && (protocol.isLoading || !identity && account.isLoading || badges.isLoading)}
    error={protocol.error ?? badges.error ?? (!identity && account.isConnected && !account.isLoading ? account.error ?? "The current wallet could not be loaded." : null)}
    badges={badges.badges} definitionsStatus={badges.definitionsStatus} eligibilityUnavailableReason={badges.eligibilityUnavailableReason}
    telegramPending={badges.telegramPending}
    restrictedTelegramBadgeId={restrictedTelegramBadgeId}
    firstSubmissionPending={badges.firstSubmissionPending}
    firstWinPending={badges.firstWinPending}
    firstSubmissionReviewHref={firstSubmissionReviewHref}
    claimActions={claimActions}
    onClaimed={retryBadges}
    onConnect={open} onRetry={refresh}
  /></RevampSiteShell>;
}
