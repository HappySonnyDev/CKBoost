"use client";

import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import { ccc } from "@ckb-ccc/connector-react";
import { profileBadgeScope, readProfileBadges, type ProfileBadgeIdentity, type ProfileBadgeResult } from "./profile-badges";
import { useBadgeEligibility } from "./use-verified-win-badges";

export type { ProfileBadge, ProfileBadgeIdentity } from "./profile-badges";

export interface ProfileBadgesOptions {
  protocolCell: ccc.Cell | null;
  identity: ProfileBadgeIdentity | null;
}

export function useProfileBadges({ protocolCell, identity }: ProfileBadgesOptions) {
  const signer = ccc.useSigner();
  const { client } = ccc.useCcc();
  const [revision, setRevision] = useState(0);
  const scope = useMemo(() => {
    if (!protocolCell) return { key: null, error: null };
    try { return { key: profileBadgeScope(protocolCell).key, error: null }; }
    catch (error) { return { key: null, error: error instanceof Error ? error.message : "The badge configuration is unavailable." }; }
  }, [protocolCell]);
  const address = identity?.address;
  const lockHash = identity?.lockHash;
  const identityKey = address && lockHash ? `${address}:${lockHash.toLowerCase()}` : null;
  const [state, setState] = useState<{
    signer: ccc.Signer; client: ccc.Client; key: string; revision: number;
    result: ProfileBadgeResult | null; error: string | null;
  } | null>(null);
  const key = scope.key && identityKey ? `${scope.key}:${identityKey}` : null;

  // Cancel the previous wallet's read as soon as the new scope commits.
  useLayoutEffect(() => {
    if (!signer || !protocolCell || !address || !lockHash || !key) return;
    let cancelled = false;
    const captured = { signer, client, key, revision };
    const isCurrent = () => !cancelled;
    const work = async () => {
      const checkWallet = async () => {
        const wallet = await signer.getRecommendedAddressObj();
        if (!isCurrent() || wallet.script.hash().toLowerCase() !== lockHash.toLowerCase()) throw new Error("The wallet account changed. Refresh the profile to reload badges.");
      };
      await checkWallet();
      const result = await readProfileBadges({ client, protocolCell, identity: { address, lockHash }, isCurrent });
      if (!isCurrent()) return;
      await checkWallet();
      if (isCurrent()) setState({ ...captured, result, error: null });
    };
    const timer = setTimeout(() => {
      if (!isCurrent()) return;
      setState({ ...captured, result: null, error: "Badges could not be loaded in time. Try again." });
      cancelled = true;
    }, 15_000);
    work().catch(error => {
      if (isCurrent()) setState({ ...captured, result: null, error: error instanceof Error ? error.message : "Badges could not be loaded." });
    }).finally(() => clearTimeout(timer));
    return () => { cancelled = true; clearTimeout(timer); };
  }, [signer, client, protocolCell, address, lockHash, key, revision]);

  const visible = signer && state?.signer === signer && state.client === client && state.key === key && state.revision === revision ? state : null;
  const { result, telegramPending, firstSubmissionPending, firstWinPending } = useBadgeEligibility(visible?.result, client, protocolCell, identity);
  const retry = useCallback(() => setRevision(value => value + 1), []);
  return {
    badges: result?.badges ?? [],
    definitionsStatus: result?.definitionsStatus ?? null,
    isLoading: Boolean(signer && identity && key && !visible),
    telegramPending,
    firstSubmissionPending,
    firstWinPending,
    error: scope.error || visible?.error || null,
    eligibilityUnavailableReason: result?.eligibilityUnavailableReason ?? null,
    retry,
  };
}
