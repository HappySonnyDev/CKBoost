"use client";

import {getLatestDisplayName} from "@/lib/profile/profile-data";
import {validOnboardingName} from "@/lib/revamp/onboarding-name";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import Link from "next/link";
import {useCallback, useMemo, useState} from "react";
import dynamic from "next/dynamic";
import {ccc} from "@ckb-ccc/connector-react";
import type {ProfileRewardRow} from "@/lib/revamp/profile-model";
import type {CompletionClaimReceipt} from "@/lib/revamp/completion-claims";
import { useProtocol } from "@/lib/providers/protocol-provider";
import { useProfileWorkspace } from "@/lib/revamp/use-profile-workspace";
import { useProfileBadges } from "@/lib/revamp/use-profile-badges";
import { ProfileWorkspace, profileClaimedBadges } from "./profile-workspace";
import { RevampSiteShell } from "./site-shell";
import { RevampButton } from "./ui";
import {SigningProgress} from "./signing-progress";
import {RewardPoolManagement} from "./reward-pool-management";
import { useProfileTipGrants } from "@/lib/revamp/use-profile-tip-grants";
import { ProfileActivity } from "./profile-activity";
import claimStyles from "./profile-task-claims.module.css";
import {qaNameEnabled} from "@/lib/revamp/qa-profile-name-scope";

const QaOnboarding = dynamic(() => import("./qa-onboarding").then(m => m.QaOnboarding), {ssr: false});

// Keep the panel stylesheet in the route even on a cold load of the wallet chunk.
const TaskClaims = dynamic(() => import("./profile-task-claims").then(m => m.ProfileTaskClaims), {
  ssr: false,
  loading: () => <div className={claimStyles.panel}><LoadingSkeleton label="Loading task rewards…"/></div>,
});

export function ProfilePage() {
  const workspace = useProfileWorkspace();
  const signer = ccc.useSigner();
  const {scope} = workspace;
  const qaClaims = process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA === "1" && scope?.network === "testnet";
  const participated = workspace.campaigns.data?.participated;
  const campaignIds = useMemo(() => {
    if (!qaClaims || !scope || !participated) return [];
    // Historical submissions can include campaigns outside the current allowlist.
    const approved = new Set<string>(scope.protocol.campaigns_approved.map(id => ccc.hexFrom(id)));
    return [...new Set(participated.map(c => c.id).filter(id => approved.has(id)))].sort();
  }, [qaClaims, scope, participated]);
  const [claims, setClaims] = useState<{actor: string; count: number; history: ProfileRewardRow[]}>();
  const actor = scope?.lockHash;
  const [editing, setEditing] = useState<{actor:string; avatarOnly:boolean}>();
  const onboarding = process.env.NODE_ENV === "development" && qaClaims && typeof window !== "undefined" && qaNameEnabled(location.host);
  const updateCount = useCallback((count: number) => {
    if (actor) setClaims(old => ({actor, count, history: old?.actor === actor ? old.history : []}));
  }, [actor]);
  function confirmed(receipt: CompletionClaimReceipt) {
    if (receipt.actorLockHash !== actor) return;
    const hash = receipt.transactionHash;
    const amount = BigInt(receipt.amountUnits);
    const row: ProfileRewardRow = {
      id: hash, campaignId: null, campaignTitle: "Quest reward claimed", amount,
      assetLabel: receipt.asset === "points" ? "points" : receipt.asset === "qaudt" ? "QAUDT" : "tCKB",
      amountLabel: receipt.asset === "ckb" ? ccc.fixedPointToString(amount) + " tCKB" : undefined,
      transactionHash: hash, explorerUrl: "https://pudge.explorer.nervos.org/transaction/" + hash, occurredAt: null,
    };
    setClaims(old => ({actor, count: 0, history: [row, ...(old?.actor === actor ? old.history : [])]}));
    workspace.onRetryPoints();
    workspace.onRetryRewards();
  }
  const tips = useProfileTipGrants(workspace.scope);
  const { protocolCell } = useProtocol();
  const badges = useProfileBadges({ protocolCell, identity: workspace.identity });
  const claimed = profileClaimedBadges(badges.badges);
  const missingQaVerifier = process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA === "1"
    && !process.env.NEXT_PUBLIC_API_AUTHENTICATOR_ADDRESS?.trim();
  async function saveName(name: string) {
    try { await workspace.onSaveName(name); }
    catch (error) {
      if (error instanceof Error && error.message === "Telegram validation failed at server") {
        throw new Error("The profile verification service is unavailable. Your saved name is unchanged. Please try again later.");
      }
      throw error;
    }
  }
  const operation = workspace.nameOperation;
  return <RevampSiteShell>
    {!onboarding && operation && operation.phase !== "idle" && operation.phase !== "error" &&
      <SigningProgress title="Update display name" txHash={operation.txHash}
        stage={operation.phase === "signing" ? "wallet" : operation.phase === "verifying" ? "preparing" : operation.phase}
        detail={operation.phase === "verifying" ? "Verifying the profile before requesting your signature…" : undefined}/>}
    {onboarding && actor && workspace.identity?.lockHash === actor &&
      <QaOnboarding key={actor} identity={workspace.identity} editing={Boolean(actor && editing?.actor === actor)} avatarOnly={editing?.avatarOnly} dismiss={() => setEditing(undefined)} />}
    <ProfileWorkspace {...workspace}
    tipHistory={tips.history}
    onTabChange={tab => {workspace.onTabChange(tab); tips.onTabChange(tab);}}
    activitiesContent={workspace.scope?<ProfileActivity key={workspace.scope.lockHash} scope={workspace.scope} tipHistory={tips.history} submissions={workspace.activities.data??[]} badges={badges.badges}/>:undefined}
    onSaveName={saveName}
    onEditProfile={onboarding && actor ? () => setEditing({actor,avatarOnly:false}) : undefined}
    onEditAvatar={onboarding && actor && validOnboardingName(getLatestDisplayName(workspace.identity?.user?.profile_data) ?? "")
      ? () => setEditing({actor,avatarOnly:true}) : undefined}
    nameSaveUnavailable={missingQaVerifier && !onboarding}
    rewardsDescription={workspace.rewardsLabel}
    rewardViews={qaClaims && signer && scope && scope.lockHash === workspace.identity?.lockHash
      ? children => <RewardPoolManagement key={scope.lockHash} signer={signer} actor={scope.lockHash}
          protocolHash={scope.protocolHash}>{children}</RewardPoolManagement> : undefined}
    claimsPanel={qaClaims && scope && <TaskClaims key={scope.lockHash} scope={scope}
      userId={workspace.identity?.lockHash === scope.lockHash ? workspace.identity.userTypeId : null}
      campaignIds={campaignIds} loadingCampaigns={!participated && workspace.campaigns.loading}
      retryCampaigns={workspace.campaigns.error ? workspace.onRetryCampaigns : undefined}
      onCount={updateCount} onConfirmed={confirmed} onWinnerConfirmed={workspace.onWinnerConfirmed}/>}
    claimCount={qaClaims && claims?.actor === actor ? claims?.count : undefined}
    confirmedClaims={qaClaims && claims?.actor === actor ? claims?.history : undefined}
    rewardsActions={!qaClaims && <RevampButton asChild size="small" variant="secondary"><Link prefetch={false} href="/profile">Manage reward claims</Link></RevampButton>}
    achievements={{ data: workspace.identity && !badges.isLoading && !badges.error ? claimed : null, loading: badges.isLoading, error: badges.error }}
    achievementDefinitionsStatus={badges.definitionsStatus}
    onRetryAchievements={badges.retry}
  /></RevampSiteShell>;
}
