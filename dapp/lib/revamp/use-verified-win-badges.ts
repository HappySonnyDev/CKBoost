"use client";

import { useEffect, useMemo, useState } from "react";
import type { ccc } from "@ckb-ccc/connector-react";
import type { ProfileBadgeIdentity, ProfileBadgeResult } from "./profile-badges";
import { isQaFirstWinTarget, QA_ACHIEVEMENTS_OWNER, QA_ACHIEVEMENTS_PROTOCOL, QA_FIRST_WIN_REGISTRY, QA_TELEGRAM_BADGE_ADDRESS } from "./qa-achievements-pins";

type Proof<T> = {
  source: ProfileBadgeResult; client: ccc.Client; protocolCell: ccc.Cell;
  address: string; lockHash: string; result: T; signal: AbortSignal;
};

function needsHistory(b: ProfileBadgeResult["badges"][number]) {
  return b.claimed && !!b.claimedAt && !b.earnedAt &&
    (b.classification === "first-submission" || b.classification === "telegram-verification");
}

// Keep optional proof reads separate from the registry request. A missing
// proof must never obscure claims or reuse another profile's eligibility.
function useBadgeProofs(
  ownProfile: boolean,
  result: ProfileBadgeResult | null | undefined,
  client: ccc.Client | undefined,
  protocolCell: ccc.Cell | null | undefined,
  identity: ProfileBadgeIdentity | null | undefined,
) {
  const [verified, setVerified] = useState<Proof<ProfileBadgeResult> | null>(null);
  const [submission, setSubmission] = useState<Proof<boolean> | null>(null);
  const [history, setHistory] = useState<Proof<Map<string, number>> | null>(null);
  const address = identity?.address, lockHash = identity?.lockHash;
  const enabled = process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA === "1" && !!result && !!client &&
    client.addressPrefix === "ckt" && !!protocolCell && !!address && !!lockHash &&
    result.badges.some(badge => badge.classification === "first-quest-win" && badge.id === `${QA_FIRST_WIN_REGISTRY}:1`) &&
    protocolCell.cellOutput.type?.hash() === QA_ACHIEVEMENTS_PROTOCOL;
  const checkingTelegram = enabled && address === QA_TELEGRAM_BADGE_ADDRESS && result.definitionsStatus === "ready" &&
    result.badges.some(badge => badge.id === `${QA_FIRST_WIN_REGISTRY}:2` && badge.classification === "telegram-verification" &&
      !badge.claimed && badge.claimable === null);
  const first = result?.badges[0];
  const checkingWin = ownProfile && enabled && isQaFirstWinTarget(address, lockHash) && result.definitionsStatus === "ready" &&
    result.badges.some(badge => badge.id === `${QA_FIRST_WIN_REGISTRY}:1` && badge.classification === "first-quest-win" &&
      !badge.claimed && badge.claimedAt === null && badge.claimable === null);
  const checkingSubmission = ownProfile && enabled && lockHash.toLowerCase() !== QA_ACHIEVEMENTS_OWNER &&
    result.definitionsStatus === "ready" && first?.id === `${QA_FIRST_WIN_REGISTRY}:0` &&
    first.classification === "first-submission" && !first.claimed && first.claimedAt === null && first.claimable === null;
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const request = {source: result, client, protocolCell, address, lockHash, signal};
    if (result.badges.some(needsHistory)) {
      void import("./qa-claimed-badge-history").then(module =>
        module.readClaimedBadgeDates(result, client, protocolCell, {address, lockHash}, signal)
      ).catch(() => new Map<string, number>()).then(dates => {
        if (!signal.aborted) setHistory({...request, result:dates});
      });
    }
    if (checkingSubmission) {
      void import("./qa-first-submission-badge-eligibility").then(module => !signal.aborted &&
        module.isQaFirstSubmissionVerified(result, client, protocolCell, {address, lockHash}, signal)
      ).catch(() => false).then(eligible => {
        if (!signal.aborted) setSubmission({...request, result: eligible});
      });
    }
    // The two independently verified QA fixtures belong to distinct accounts.
    // Load only the proof for this wallet, keeping the original claimed rows
    // visible if the optional proof request fails or the account changes.
    // Historical reads also cover a spent verification output. Only a new
    // claim needs the proof bound to the exact, still-live original output.
    if (address === QA_TELEGRAM_BADGE_ADDRESS && result.badges.some(b =>
        b.classification === "telegram-verification" && b.claimed)) return () => controller.abort();
    const verify = address === QA_TELEGRAM_BADGE_ADDRESS
      ? import("./qa-telegram-badge-eligibility").then(module => module.verifyQaTelegramBadge)
      : import("./qa-first-win-eligibility").then(module => module.verifyQaFirstWinBadge);
    void verify.then(verifyBadges => signal.aborted ? result :
      verifyBadges(result, client, protocolCell, {address, lockHash}, signal)
    ).catch(() => result).then(enriched => {
      // An unchanged or failed proof ends the wait, leaving the original retry state.
      if (!signal.aborted && (checkingTelegram || checkingWin || enriched !== result))
        setVerified({...request, result: enriched});
    });
    return () => controller.abort();
  }, [enabled, checkingTelegram, checkingWin, checkingSubmission, result, client, protocolCell, address, lockHash]);
  // Derive pending on the registry's first render, before the proof effect starts.
  const current = <T,>(proof: Proof<T> | null) => enabled && proof && !proof.signal.aborted && proof.source === result &&
    proof.client === client && proof.protocolCell === protocolCell && proof.address === address && proof.lockHash === lockHash
    ? proof.result : undefined;
  const enriched = current(verified), eligible = current(submission), dates = current(history);
  // The two proofs may finish in either order. Never replace a newer badge
  // row with the rest of the snapshot from a different optional read.
  const visible = useMemo(() => {
    let base = enriched ?? result;
    if (enabled && base?.badges.some(needsHistory) && (!dates || dates.size)) {
      base = {...base, badges:base.badges.map(b => {
        if (!needsHistory(b)) return b;
        if (!dates) return {...b, historyPending:true};
        return dates.has(b.id) ? {...b, earnedAt:dates.get(b.id)} : b;
      })};
    }
    if (!checkingSubmission || !eligible || !base || base.badges[0] !== first) return base;
    const badges = [{...first, claimable: true}, ...base.badges.slice(1)];
    return {...base, badges, eligibilityUnavailableReason: badges.some(b => b.claimable === null) ? base.eligibilityUnavailableReason : null};
  }, [checkingSubmission, eligible, first, enriched, result, dates, enabled]);
  return { result: visible, telegramPending: checkingTelegram && !enriched,
    firstWinPending: checkingWin && !enriched,
    firstSubmissionPending: checkingSubmission && eligible === undefined };
}

export function useBadgeEligibility(
  result: ProfileBadgeResult | null | undefined, client: ccc.Client | undefined,
  protocolCell: ccc.Cell | null | undefined, identity: ProfileBadgeIdentity | null | undefined,
) {
  return useBadgeProofs(true, result, client, protocolCell, identity);
}

export function useVerifiedWinBadges(...args: Parameters<typeof useBadgeEligibility>) {
  return useBadgeProofs(false, ...args).result;
}
