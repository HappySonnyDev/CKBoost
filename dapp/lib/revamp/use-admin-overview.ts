"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { ccc } from "@ckb-ccc/connector-react";
import { useProtocol } from "@/lib/providers/protocol-provider";
import { currentDeployment } from "@/lib/ckb/current-deployment";
import { makeProfileReadScope, withProfileDeadline, type ProfileReadScope } from "./profile-model";
import { getDiscoveryReadClient } from "./discovery-read-client";
import { shouldRetryDiscovery } from "./discovery-loader";
import { readAdminRegistry } from "./admin-registry-service";
import { campaignRejectionFor } from "./admin-registry-model";
import { readCampaignReviewRegistry } from "./admin-campaigns-model";
import { readAdminTipCapability } from "./admin-tipping-capability";
import { buildAdminTipRows, legacyTipSettings, type AdminTipRow } from "./admin-tipping-model";
import { useTipDeadline } from "./use-tip-deadline";
import { useAdminTabSession } from "./admin-tab-session";
import { mergeAdminActivity } from "./admin-activity";
import { adminNeedActions, adminRecordedActivity, isOverviewAdmin, readAdminCurrentSnapshot, readAdminFunding, readAdminFundingSeries, readAdminOverviewMetrics,
  type AdminPeriod, type AdminResource, type AdminActionItem, type AdminActivityItem } from "./admin-overview-model";

export type AdminOverviewAccess = "checking" | "disconnected" | "denied" | "allowed" | "error";
const ids = new WeakMap<object, number>(); let sequence = 1;
function objectId(value: object | undefined): number {if (!value) return 0; const existing = ids.get(value); if (existing) return existing; const id = sequence++; ids.set(value, id); return id;}
const message = (error: unknown) => error instanceof Error ? error.message : "The Admin overview could not be loaded.";
function resource<T>(query: {data: T | undefined;isPending: boolean;isFetching: boolean;error: Error | null}, enabled: boolean): AdminResource<T> {
  return {data: enabled && !query.error ? query.data ?? null : null, loading: enabled && (query.isPending || query.isFetching), error: enabled && query.error ? message(query.error) : null};
}

/** Read-only overview. Admin access is checked from the authoritative protocol
 * cell, never the provider's editable local whitelist or a cached role label. */
export function useAdminOverview() {
  const signer = ccc.useSigner(), {client: walletClient, signerInfo, open} = ccc.useCcc();
  const protocol = useProtocol();
  const [period, setPeriod] = useState<AdminPeriod>("weekly"), [revision, setRevision] = useState(0);
  const configuration = useMemo(() => {
    try {const network = currentDeployment.getCurrentNetwork(); return {network, client: getDiscoveryReadClient(network), error: null};}
    catch (error) {return {network: null, client: null, error: message(error)};}
  }, [walletClient]);
  const protocolCell = protocol.protocolCell;
  const protocolKey = protocolCell ? `${protocolCell.cellOutput.type?.hash()}:${protocolCell.outPoint.txHash}:${protocolCell.outPoint.index}:${ccc.hashCkb(protocolCell.outputData)}` : "pending";
  // Some connectors replace the account in place. A fresh mount must also
  // resolve its own Admin identity before showing a previous wallet's data.
  const tabSession = useAdminTabSession();
  const connection = useMemo(() => ({signer, signerInfo, walletClient, revision}), [signer, signerInfo, walletClient, revision]);
  useEffect(() => tabSession ? undefined : signer?.onReplaced?.(() => setRevision(value => value + 1)), [tabSession, signer, revision]);
  const sessionKey = [objectId(tabSession ?? connection), revision, objectId(configuration.client ?? undefined), configuration.network, protocolKey].join(":");
  const currentSession = useRef(sessionKey); currentSession.current = sessionKey;
  const rootKey = ["revamp-admin-overview", sessionKey] as const;
  const scopeEnabled = Boolean(signer && protocolCell && !protocol.isLoading && !protocol.error && configuration.client);
  const scopeQuery = useQuery<ProfileReadScope, Error>({
    queryKey: [...rootKey, "scope"], enabled: scopeEnabled, retry: false, staleTime: 30_000, refetchOnWindowFocus: true,
    queryFn: ({signal}) => withProfileDeadline(async () => {
      if (!signer || !protocolCell || !configuration.client || !configuration.network) throw new Error("Connect a wallet and load the current protocol.");
      const address = await signer.getRecommendedAddressObj();
      if (currentSession.current !== sessionKey) throw new Error("The wallet or protocol changed.");
      return makeProfileReadScope(configuration.client, protocolCell, address, configuration.network);
    }, signal, 12_000),
  });
  const scope = scopeEnabled && !scopeQuery.error ? scopeQuery.data ?? null : null;
  const error = protocol.error ?? configuration.error ?? (scopeQuery.error ? message(scopeQuery.error) : null);
  const allowed = Boolean(scope && isOverviewAdmin(scope));
  const access: AdminOverviewAccess = !signer ? "disconnected" : error ? "error" : !scope ? "checking" : allowed ? "allowed" : "denied";
  const key = [...rootKey, scope?.protocolHash ?? null, scope?.lockHash ?? null] as const;
  const current = useRef({sessionKey, signer, scope}); current.current = {sessionKey, signer, scope};
  async function guard(captured = current.current) {
    if (!captured.scope || !captured.signer || current.current.sessionKey !== captured.sessionKey || current.current.signer !== captured.signer || !isOverviewAdmin(captured.scope)) throw new Error("The current wallet is not authorized for this overview.");
    const lockHash = (await captured.signer.getRecommendedAddressObj()).script.hash().toLowerCase();
    if (current.current.sessionKey !== captured.sessionKey || lockHash !== captured.scope.lockHash.toLowerCase()) {
      if (current.current.sessionKey === captured.sessionKey) setRevision(value => value + 1);
      throw new Error("The wallet account changed. Reopen the Admin overview.");
    }
  }
  const recordsQuery = useQuery({
    queryKey: [...key, "current-records"], enabled: allowed, retry: shouldRetryDiscovery, staleTime: 30_000, refetchOnWindowFocus: true,
    queryFn: ({signal}) => withProfileDeadline(async signal => {const captured = current.current; await guard(captured); const result = await readAdminCurrentSnapshot(scope!, signal); await guard(captured); return result;}, signal, 20_000),
  });
  const snapshot = allowed && !recordsQuery.error ? recordsQuery.data ?? null : null;
  const needsReviews = Boolean(scope?.network === "testnet" && process.env.NEXT_PUBLIC_CKBOOST_ADMIN_REGISTRY && snapshot?.campaigns.length);
  const reviewsQuery = useQuery({
    queryKey:[...key, "campaign-reviews", recordsQuery.dataUpdatedAt], enabled:needsReviews, retry:false, staleTime:30_000,
    queryFn:({signal}) => withProfileDeadline(async active => {
      const captured = current.current;
      await guard(captured);
      const result = await readCampaignReviewRegistry(scope!, active);
      await guard(captured);
      return result;
    },signal,20_000),
  });
  // Only proposals without an explicit lifetime depend on the live policy.
  // Keep this read independent of activity, funding and historical metrics.
  const needsPolicy = Boolean(snapshot?.tippings.some(({data}) =>
    data.status !== "granted" && !data.status.startsWith("rejected:") &&
    !data.metadata.contribution_type_tags.some(tag => tag.startsWith("ckboost:expiration-seconds:"))));
  const policyQuery = useQuery({
    queryKey: [...key, "tipping-policy"], enabled: needsPolicy, retry: false, staleTime: 30_000,
    queryFn: ({signal}) => withProfileDeadline(async active => {
      const captured = current.current;
      await guard(captured);
      const registry = await readAdminRegistry(scope!, active);
      const capability = await readAdminTipCapability(scope!, registry, active);
      await guard(captured);
      return registry.available && capability.available ? registry.data!.tipping : legacyTipSettings(scope!);
    }, signal, 30_000),
  });
  const fundingQuery = useQuery({
    queryKey: [...key, "funding", recordsQuery.dataUpdatedAt], enabled: Boolean(allowed && snapshot), retry: shouldRetryDiscovery, staleTime: 30_000, refetchOnWindowFocus: false,
    queryFn: ({signal}) => withProfileDeadline(async signal => {const captured = current.current; await guard(captured); const result = await readAdminFunding(scope!, snapshot!, signal); await guard(captured); return result;}, signal, 20_000),
  });
  // Keep the balances visible while replaying each pool independently. A
  // partial index or reorg may invalidate one series without hiding the other.
  const historyEnabled = Boolean(snapshot && fundingQuery.data?.nativeOutpoints && !fundingQuery.error);
  const [campaign, tipping] = useQueries({queries: (["campaign", "tipping"] as const).map(pool => ({
    queryKey: [...key, "funding-history", pool, recordsQuery.dataUpdatedAt, fundingQuery.dataUpdatedAt],
    enabled: historyEnabled, retry: false, staleTime: 30_000, refetchOnWindowFocus: false,
    queryFn: ({signal}: {signal: AbortSignal}) => withProfileDeadline(async active => {
      const captured = current.current;
      await guard(captured);
      const result = await readAdminFundingSeries(scope!, snapshot!, fundingQuery.data!, pool, active);
      await guard(captured);
      return result;
    }, signal, 45_000),
  }))});
  // Historical proof is independent of the current records, action links and
  // funding. Changing the selected rolling period only reloads this query.
  const metricsQuery = useQuery({
    queryKey: [...key, "period", period, recordsQuery.dataUpdatedAt], enabled: Boolean(allowed && snapshot), retry: false, staleTime: 30_000, refetchOnWindowFocus: false,
    queryFn: ({signal}) => withProfileDeadline(async signal => {const captured = current.current; await guard(captured); const result = await readAdminOverviewMetrics(scope!, snapshot!, period, signal); await guard(captured); return result;}, signal, 45_000),
  });
  const metrics = resource(metricsQuery, Boolean(allowed && snapshot));
  const registrations = metrics.data?.registrations;
  const needsBadges = Boolean(registrations?.length && scope?.protocol.protocol_config.achievement_type_hashes?.length);
  const badgesQuery = useQuery({
    queryKey: [...key, "activity-badges", recordsQuery.dataUpdatedAt], enabled: needsBadges,
    retry: false, staleTime: 30_000, refetchOnWindowFocus: false,
    queryFn: ({signal}) => withProfileDeadline(async active => {
      const captured = current.current;
      const {readAdminAchievements} = await import("./admin-rewards-model");
      await guard(captured);
      const definitions = await readAdminAchievements(scope!, active);
      await guard(captured);
      return definitions;
    }, signal, 20_000),
  });
  const badges = resource(badgesQuery, needsBadges);
  const currentResource = resource(recordsQuery, allowed);
  let actionsData: AdminActionItem[] | null = null, activityData: AdminActivityItem[] | null = null, recordsError = currentResource.error;
  try {if (scope && snapshot) activityData = adminRecordedActivity(scope, snapshot);}
  catch (error) {recordsError = message(error);}
  const policy = resource(policyQuery, needsPolicy);
  const reviews = resource(reviewsQuery, needsReviews);
  let actionError = recordsError ?? policy.error ?? reviews.error;
  let tips: AdminTipRow[] | null = null;
  try {
    if (scope && snapshot && !actionError && (!needsPolicy || policy.data) && (!needsReviews || reviews.data)) {
      tips = snapshot.tippings.length
        ? buildAdminTipRows(scope, snapshot.tippings, policy.data ?? legacyTipSettings(scope))
        : [];
      const campaigns = snapshot.campaigns.filter(row => !campaignRejectionFor(reviews.data?.rejections,row));
      actionsData = adminNeedActions(scope, {...snapshot, campaigns, tippings: tips});
    }
  } catch (error) {actionError = message(error);}
  const [, setNow] = useState(0);
  useTipDeadline(tips, setNow);
  const actions: AdminResource<AdminActionItem[]> = {data: actionError ? null : actionsData, loading: currentResource.loading || policy.loading || reviews.loading, error: actionError};
  const missingRegistrations = metrics.error || metrics.data?.newUsers.unavailableReason;
  const activity: AdminResource<AdminActivityItem[]> = {
    data: recordsError || !activityData ? null : mergeAdminActivity(activityData, registrations ?? [], badges.data ?? []),
    loading: currentResource.loading || metrics.loading || badges.loading,
    error: recordsError ?? (missingRegistrations ? "Registration and badge activity unavailable." :
      badges.error ? "Badge activity unavailable." : null),
  };
  const funding = resource(fundingQuery, Boolean(allowed && snapshot));
  if (funding.data && historyEnabled) funding.data = {
    ...funding.data, campaignHistory: campaign.isSuccess ? campaign.data : null,
    tippingHistory: tipping.isSuccess ? tipping.data : null,
    historyStatus: {campaign: campaign.status, tipping: tipping.status},
    historyUnavailableReason: "No confirmed native CKB funding changes.",
  };
  if (allowed && recordsError) funding.error = recordsError;
  if (allowed && recordsError) metrics.error = recordsError;
  return {access, error, period, onPeriodChange: (value: AdminPeriod) => setPeriod(value), metrics, actions, funding, activity,
    protocolTypeHash: scope?.protocolHash ?? null,
    metricsDescription: metrics.data?.coverageNote ?? "Rolling 7/90/365-day periods. Registration, campaign creation and verified submission history for current records.",
    currentDataDescription: "Charts show native CKB changes with six confirmations for current campaigns and the tipping pool. Typed-cell storage is excluded. Activity shows up to 20 campaign and tip records, live profile registrations and badge claims for those profiles.",
    onConnect: open, onRetry: () => {setRevision(value => value + 1); void protocol.refreshProtocolData().catch(() => {});},
    onRetryMetrics: () => {if (allowed && snapshot) void metricsQuery.refetch();},
    onRetryActions: () => {if (allowed) void (policy.error ? policyQuery.refetch() : reviews.error ? reviewsQuery.refetch() : recordsQuery.refetch());},
    onRetryFunding: () => {if (allowed && snapshot) void fundingQuery.refetch(); else if (allowed) void recordsQuery.refetch();},
    onRetryActivity: () => {
      if (!allowed) return;
      if (!recordsError && snapshot && missingRegistrations) void metricsQuery.refetch();
      else if (!recordsError && badges.error) void badgesQuery.refetch();
      else void recordsQuery.refetch();
    },
  };
}
