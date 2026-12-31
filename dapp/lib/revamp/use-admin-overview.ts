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
import { adminNeedActions, adminRecordedActivity, isOverviewAdmin, overviewCoverageNote, readAdminCurrentSnapshot, readAdminFunding, readAdminFundingSeries, readAdminOverviewMetrics,
  type AdminPeriod, type AdminOverviewMetrics, type AdminResource, type AdminActionItem, type AdminActivityItem } from "./admin-overview-model";

export type AdminOverviewAccess = "checking" | "disconnected" | "denied" | "allowed" | "error";
const ids = new WeakMap<object, number>(); let sequence = 1;
function objectId(value: object | undefined): number {if (!value) return 0; const existing = ids.get(value); if (existing) return existing; const id = sequence++; ids.set(value, id); return id;}
const HISTORY_STALE_MS = 120_000;
const message = (error: unknown) => error instanceof Error ? error.message : "The Admin overview could not be loaded.";
function resource<T>(query: {data: T | undefined;isPending: boolean;error: Error | null}, enabled: boolean): AdminResource<T> {
  return {data: enabled && !query.error ? query.data ?? null : null, loading: enabled && query.isPending, error: enabled && query.error ? message(query.error) : null};
}

/** Read-only overview. Admin access is checked from the authoritative protocol
 * cell, never the provider's editable local whitelist or a cached role label. */
export function useAdminOverview(visible = true) {
  const signer = ccc.useSigner(), {client: walletClient, signerInfo, open} = ccc.useCcc();
  const protocol = useProtocol();
  const [revision, setRevision] = useState(0);
  const configuration = useMemo(() => {
    try {const network = currentDeployment.getCurrentNetwork(); return {network, client: getDiscoveryReadClient(network), error: null};}
    catch (error) {return {network: null, client: null, error: message(error)};}
  }, []);
  const protocolCell = protocol.protocolCell;
  const protocolKey = protocolCell ? `${protocolCell.cellOutput.type?.hash()}:${protocolCell.outPoint.txHash}:${protocolCell.outPoint.index}:${ccc.hashCkb(protocolCell.outputData)}` : "pending";
  // Some connectors replace the account in place. A fresh mount must also
  // resolve its own Admin identity before showing a previous wallet's data.
  const tabSession = useAdminTabSession();
  // Reading QueryFunctionContext.signal opts into React Query's cancellation
  // on the last observer leaving. Only standalone views need that behavior.
  const readSignal = (context: {signal: AbortSignal}) => tabSession?.signal ?? context.signal;
  const connection = useMemo(() => ({signer, signerInfo, walletClient, revision}), [signer, signerInfo, walletClient, revision]);
  useEffect(() => tabSession ? undefined : signer?.onReplaced?.(() => setRevision(value => value + 1)), [tabSession, signer, revision]);
  const sessionKey = [objectId(tabSession ?? connection), revision, objectId(configuration.client ?? undefined), configuration.network, protocolKey].join(":");
  const currentSession = useRef(sessionKey); currentSession.current = sessionKey;
  const rootKey = ["revamp-admin-overview", sessionKey] as const;
  const [visit, setVisit] = useState<{key: string; period: AdminPeriod} | null>(() =>
    visible ? {key: sessionKey, period: "weekly"} : null);
  if (visible && visit?.key !== sessionKey) setVisit({key: sessionKey, period: "weekly"});
  const period = visit?.key === sessionKey ? visit.period : "weekly";
  // A first visit starts the pipeline for this wallet and protocol. Off-tab,
  // finish missing stages only. Re-enabling a settled observer on return lets
  // React Query refresh stale entries in place without polling other tabs.
  const whenNeeded = (ready: boolean) => (query: {state: {status: string}}) =>
    ready && (visible || query.state.status === "pending");
  const scopeEnabled = Boolean((visible || visit?.key === sessionKey) && signer && protocolCell && !protocol.isLoading && !protocol.error && configuration.client);
  const scopeQuery = useQuery<ProfileReadScope, Error>({
    queryKey: [...rootKey, "scope"], enabled: whenNeeded(scopeEnabled), retry: false, staleTime: 30_000, refetchOnWindowFocus: true,
    queryFn: context => withProfileDeadline(async () => {
      if (!signer || !protocolCell || !configuration.client || !configuration.network) throw new Error("Connect a wallet and load the current protocol.");
      const address = await signer.getRecommendedAddressObj();
      if (currentSession.current !== sessionKey) throw new Error("The wallet or protocol changed.");
      return makeProfileReadScope(configuration.client, protocolCell, address, configuration.network);
    }, readSignal(context), 12_000),
  });
  const scope = scopeEnabled && !scopeQuery.error ? scopeQuery.data ?? null : null;
  const error = protocol.error ?? configuration.error ?? (scopeQuery.error ? message(scopeQuery.error) : null);
  const allowed = Boolean(scope && isOverviewAdmin(scope));
  const access: AdminOverviewAccess = !signer ? (protocol.isLoading ? "checking" : "disconnected") : error ? "error" : !scope ? "checking" : allowed ? "allowed" : "denied";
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
    queryKey: [...key, "current-records"], enabled: whenNeeded(allowed), retry: shouldRetryDiscovery, staleTime: 30_000, refetchOnWindowFocus: true,
    queryFn: context => withProfileDeadline(async signal => {const captured = current.current; await guard(captured); const result = await readAdminCurrentSnapshot(scope!, signal, tabSession && !revision ? {cache: context.client, session: tabSession} : undefined); await guard(captured); return result;}, readSignal(context), 20_000),
  });
  const snapshot = allowed && !recordsQuery.error ? recordsQuery.data ?? null : null;
  // Key dependent reads by their actual inputs. Refreshing an unchanged
  // snapshot must not evict verified history or re-run both funding pools.
  const campaignIds = snapshot?.campaigns.map(row => row.id).sort();
  const creationDates = snapshot?.campaigns.map(row => String(row.data.created_at)).sort();
  const needsReviews = Boolean(scope?.network === "testnet" && process.env.NEXT_PUBLIC_CKBOOST_ADMIN_REGISTRY && snapshot?.campaigns.length);
  const reviewsQuery = useQuery({
    queryKey:[...key, "campaign-reviews"], enabled: whenNeeded(needsReviews), retry:false, staleTime:30_000,
    queryFn:context => withProfileDeadline(async active => {
      const captured = current.current;
      await guard(captured);
      const result = await readCampaignReviewRegistry(scope!, active);
      await guard(captured);
      return result;
    },readSignal(context),20_000),
  });
  // Only proposals without an explicit lifetime depend on the live policy.
  // Keep this read independent of activity, funding and historical metrics.
  const needsPolicy = Boolean(snapshot?.tippings.some(({data}) =>
    data.status !== "granted" && !data.status.startsWith("rejected:") &&
    !data.metadata.contribution_type_tags.some(tag => tag.startsWith("ckboost:expiration-seconds:"))));
  const policyQuery = useQuery({
    queryKey: [...key, "tipping-policy"], enabled: whenNeeded(needsPolicy), retry: false, staleTime: 30_000,
    queryFn: context => withProfileDeadline(async active => {
      const captured = current.current;
      await guard(captured);
      const registry = await readAdminRegistry(scope!, active);
      const capability = await readAdminTipCapability(scope!, registry, active);
      await guard(captured);
      return registry.available && capability.available ? registry.data!.tipping : legacyTipSettings(scope!);
    }, readSignal(context), 30_000),
  });
  const fundingQuery = useQuery({
    queryKey: [...key, "funding", campaignIds], enabled: whenNeeded(Boolean(allowed && snapshot)), retry: shouldRetryDiscovery, staleTime: 30_000, refetchOnWindowFocus: false,
    queryFn: context => withProfileDeadline(async signal => {const captured = current.current; await guard(captured); const result = await readAdminFunding(scope!, snapshot!, signal); await guard(captured); return result;}, readSignal(context), 20_000),
  });
  const metricsQuery = useQuery<Record<AdminPeriod, AdminOverviewMetrics>>({
    queryKey: [...key, "metrics", creationDates], enabled: whenNeeded(Boolean(allowed && snapshot)), retry: false,
    staleTime: query => {
      const weekly = query.state.data?.weekly;
      return weekly?.newUsers.retryable || weekly?.questParticipants.retryable ? 30_000 : HISTORY_STALE_MS;
    },
    refetchOnWindowFocus: false,
    queryFn: context => withProfileDeadline(async signal => {
      const captured = current.current;
      await guard(captured);
      const result = await readAdminOverviewMetrics(scope!, snapshot!, signal);
      await guard(captured);
      return result;
    }, readSignal(context), 45_000, "Overview history timed out."),
  });
  // Keep the balances visible while replaying each pool independently. A
  // partial index or reorg may invalidate one series without hiding the other.
  // Let registrations and submissions use the four shared RPC slots first
  // on cold loads. An error also releases the queue for the charts.
  const historyEnabled = Boolean(snapshot && fundingQuery.data?.nativeOutpoints && !fundingQuery.error);
  const [campaign, tipping] = useQueries({queries: (["campaign", "tipping"] as const).map(pool => ({
    queryKey: [...key, "funding-history", pool, pool === "campaign" ? campaignIds : null,
      fundingQuery.data?.nativeOutpoints?.[pool].slice().sort()],
    enabled: whenNeeded(historyEnabled && !metricsQuery.isPending), retry: false, staleTime: HISTORY_STALE_MS, refetchOnWindowFocus: false,
    queryFn: (context: {signal: AbortSignal}) => withProfileDeadline(async active => {
      const captured = current.current;
      await guard(captured);
      const result = await readAdminFundingSeries(scope!, snapshot!, fundingQuery.data!, pool, active);
      await guard(captured);
      return result;
    }, readSignal(context), 45_000),
  }))});
  const periods = resource(metricsQuery, Boolean(allowed && snapshot));
  const metrics = {...periods, data: periods.data?.[period] ?? null};
  const registrations = metrics.data?.registrations;
  const hasBadges = Boolean(scope?.protocol.protocol_config.achievement_type_hashes?.length);
  const needsBadges = Boolean(registrations?.length && hasBadges);
  const badgesQuery = useQuery({
    queryKey: [...key, "activity-badges"], enabled: whenNeeded(needsBadges),
    retry: false, staleTime: HISTORY_STALE_MS, refetchOnWindowFocus: false,
    queryFn: context => withProfileDeadline(async active => {
      const captured = current.current;
      const {readAdminAchievements} = await import("./admin-rewards-model");
      await guard(captured);
      const definitions = await readAdminAchievements(scope!, active);
      await guard(captured);
      return definitions;
    }, readSignal(context), 20_000),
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
  const registrationIssue = !missingRegistrations ? null :
    /timed? ?out|timeout/i.test(missingRegistrations) ? "Registration history timed out." :
    /40-profile/.test(missingRegistrations) ? "Registration history exceeds the 40-profile limit." :
    "Registrations could not be verified.";
  const activity: AdminResource<AdminActivityItem[]> = {
    data: recordsError || !activityData ? null : mergeAdminActivity(activityData, registrations ?? [], badges.data ?? []),
    loading: currentResource.loading || metrics.loading || badges.loading,
    error: recordsError ?? (registrationIssue
      ? registrationIssue + (hasBadges ? " Badge activity depends on this history." : "")
      : badges.error ? "Badge activity unavailable." : null),
  };
  const funding = resource(fundingQuery, Boolean(allowed && snapshot));
  if (currentResource.loading) {
    metrics.loading = true;
    funding.loading = true;
  }
  if (funding.data && historyEnabled) funding.data = {
    ...funding.data, campaignHistory: campaign.isSuccess ? campaign.data : null,
    tippingHistory: tipping.isSuccess ? tipping.data : null,
    historyStatus: {campaign: campaign.status, tipping: tipping.status},
    historyUnavailableReason: "No confirmed native CKB funding changes.",
  };
  if (allowed && recordsError) funding.error = recordsError;
  if (allowed && recordsError) metrics.error = recordsError;
  return {access, error, period, onPeriodChange: (value: AdminPeriod) => setVisit({key: sessionKey, period: value}), metrics, actions, funding, activity,
    protocolTypeHash: scope?.protocolHash ?? null,
    metricsDescription: metrics.data?.coverageNote ?? overviewCoverageNote(period),
    currentDataDescription: "Charts show native CKB changes with six confirmations for current campaigns and the tipping pool. Typed-cell storage is excluded. Activity shows up to 20 campaign and tip records, live profile registrations and badge claims for those profiles.",
    onConnect: open, onRetry: () => {setRevision(value => value + 1); void protocol.refreshProtocolData().catch(() => {});},
    onRetryMetrics: () => {if (allowed) void (snapshot ? metricsQuery : recordsQuery).refetch({cancelRefetch: false});},
    onRetryActions: () => {if (allowed) void (policy.error ? policyQuery.refetch() : reviews.error ? reviewsQuery.refetch() : recordsQuery.refetch());},
    onRetryFunding: () => {
      if (!allowed) return;
      if (!snapshot) {void recordsQuery.refetch({cancelRefetch: false}); return;}
      if (historyEnabled && (campaign.isError || tipping.isError)) {
        if (campaign.isError) void campaign.refetch({cancelRefetch: false});
        if (tipping.isError) void tipping.refetch({cancelRefetch: false});
      } else void fundingQuery.refetch({cancelRefetch: false});
    },
    onRetryActivity: () => {
      if (!allowed) return;
      if (!recordsError && snapshot && missingRegistrations) void metricsQuery.refetch({cancelRefetch: false});
      else if (!recordsError && badges.error) void badgesQuery.refetch({cancelRefetch: false});
      else void recordsQuery.refetch();
    },
  };
}
