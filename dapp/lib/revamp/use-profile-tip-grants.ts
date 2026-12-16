"use client";

import {useMemo, useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {readPublicTips, tipRewardLabel, type AdminTipReward} from "./admin-tipping-model";
import {readProfileTipGrants, type ProfileTipGrant} from "./profile-tip-grants";
import {withProfileDeadline, type ProfileReadScope} from "./profile-model";

export type ProfileTipPayment = {
  transactionHash: string;
  occurredAt: number;
  title: string;
  explorerUrl: string;
  amounts: {id: string; kind: AdminTipReward["asset"]["kind"]; label: string}[];
};

export type ProfileTipHistory = {
  payments: ProfileTipPayment[];
  loading: boolean;
  error: string | null;
  retry: () => void;
};

function payment(grant: ProfileTipGrant): ProfileTipPayment {
  return {
    transactionHash: grant.transactionHash,
    occurredAt: grant.at,
    title: grant.title || "Tip received",
    explorerUrl: `https://testnet.explorer.nervos.org/transaction/${grant.transactionHash}`,
    amounts: grant.rewards.map(reward => ({
      id: reward.asset.id,
      kind: reward.asset.kind,
      label: !reward.precisionKnown ? `${reward.amount} base units · ${reward.asset.symbol}`
        : tipRewardLabel(reward),
    })),
  };
}

// Read the public proposal list once for both tabs. Only verified payments
// depend on the profile being viewed, never on the connected viewer.
export function useProfileTipGrants(scope: ProfileReadScope | null | undefined) {
  const [active, setActive] = useState(false);
  const supported = useMemo(() => {
    if (scope?.network !== "testnet") return false;
    const runtime = getIsolatedRuntime();
    return Boolean(runtime?.communityAuthorization && runtime.protocol.typeHash === scope.protocolHash);
  }, [scope?.network, scope?.protocolHash]);
  const enabled = supported && active;
  const key = ["revamp-public-tipping", scope?.network, scope?.protocolHash, scope?.protocolCell.outPoint.txHash];
  const options = {retry: false, refetchOnWindowFocus: false};
  const records = useQuery({
    ...options, queryKey: [...key, "records", "all"], enabled,
    queryFn: ({signal}) => withProfileDeadline(s => readPublicTips(scope!, s), signal, 60_000),
  });
  const payouts = useQuery({
    ...options, staleTime: 30_000,
    queryKey: [...key, "profile-grants", scope?.lockHash, records.data?.map(record => record.cell.outPoint.txHash)],
    enabled: enabled && !!records.data,
    queryFn: ({signal}) => withProfileDeadline(s => readProfileTipGrants(scope!, records.data!, s), signal, 90_000),
  });
  const payments = useMemo(() => payouts.data?.grants.map(payment) ?? [], [payouts.data]);
  const history: ProfileTipHistory | undefined = enabled ? {
    payments,
    loading: records.isFetching || payouts.isFetching,
    error: records.error || payouts.error ? "Community tips could not be loaded."
      : payouts.data?.incomplete ? "Some community tips could not be verified." : null,
    retry: () => {if (records.error) void records.refetch(); else void payouts.refetch();},
  } : undefined;
  return {history, onTabChange: (tab: string) => setActive(tab === "activities" || tab === "rewards")};
}
