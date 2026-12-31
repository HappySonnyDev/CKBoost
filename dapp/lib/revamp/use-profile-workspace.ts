"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ccc } from "@ckb-ccc/connector-react";
import { useProtocol } from "@/lib/providers/protocol-provider";
import { usePendingTransactions } from "@/lib/providers/pending-transaction-provider";
import { currentDeployment } from "@/lib/ckb/current-deployment";
import { createContributorSigner } from "./contributor-transaction";
import { getDiscoveryReadClient } from "./discovery-read-client";
import { DiscoveryTimeoutError, shouldRetryDiscovery } from "./discovery-loader";
import {walletProfileIdentityKey} from "./wallet-profile-cache";
import { makeProfileReadScope, profileRoleLabel, readProfileCampaigns, readProfileIdentity, readProfilePoints, readProfileRewards, withProfileDeadline,
  type ProfileCampaignRow, type ProfileIdentity, type ProfileResource, type ProfileReadScope } from "./profile-model";

const objectIds = new WeakMap<object, number>();
let nextId = 1;
const objectId = (value: object | undefined): number => {
  if (!value) return 0;
  const saved = objectIds.get(value); if (saved) return saved;
  const id = nextId++; objectIds.set(value, id); return id;
};
const message = (error: unknown) => error instanceof Error ? error.message : "The profile could not be loaded. Please retry.";
interface QueryState<T> {data: T | undefined; isPending: boolean; isFetching: boolean; error: Error | null}
// A refetch can have both data and an error. Keep the last successful read
// for this exact query on timeout, without marking it fresh or verified.
function profileReadError(query: QueryState<unknown>) {
  return query.data !== undefined && query.error instanceof DiscoveryTimeoutError ? null : query.error;
}
function resource<T>(query: QueryState<T>, enabled: boolean): ProfileResource<T> {
  return {data: enabled && !query.error ? query.data ?? null : null, loading: enabled && (query.isPending || query.isFetching), error: enabled && query.error ? message(query.error) : null};
}
export type ProfileNamePhase = "idle" | "preparing" | "verifying" | "signing" | "submitting" | "confirming" | "confirmed" | "error";
export type ProfileStatus = "disconnected" | "loading" | "ready" | "no-user" | "error";

/** Current scoped chain facts only. No legacy UserProvider/CampaignProvider,
 * transaction-history provider or Nostr body fetch is mounted here. */
export function useProfileWorkspace() {
  const signer = ccc.useSigner();
  const {client: walletClient, signerInfo, open} = ccc.useCcc();
  const {protocolCell, isLoading: protocolLoading, error: protocolError, refreshProtocolData} = useProtocol();
  const {confirmationTarget} = usePendingTransactions();
  const queryClient = useQueryClient();
  const [rewardsRequested, setRewardsRequested] = useState(false);
  const [revision, setRevision] = useState(0);
  // Some connectors replace the account in place. Drop the old session even
  // if its address recheck is still waiting for the wallet.
  useEffect(() => signer?.onReplaced?.(() => setRevision(value => value + 1)), [signer, revision]);
  const [nameOperation, setNameOperation] = useState<{scopeKey: string;phase: ProfileNamePhase;txHash?: ccc.Hex;error?: string} | null>(null);
  const nameInFlight = useRef(new Set<string>());
  const pendingNames = useRef(new Map<string, {name: string;txHash: ccc.Hex}>());
  const configuration = useMemo(() => {
    try {
      const network = currentDeployment.getCurrentNetwork();
      const client = getDiscoveryReadClient(network);
      return {network, client, error: null};
    } catch (error) { return {network: null, client: null, error: message(error)}; }
  }, [walletClient]);
  const protocolKey = protocolCell ? `${protocolCell.cellOutput.type?.hash()}:${protocolCell.outPoint.txHash}:${protocolCell.outPoint.index}:${ccc.hashCkb(protocolCell.outputData)}` : "pending";
  const sessionKey = [objectId(signer), objectId(signerInfo), objectId(walletClient), objectId(configuration.client ?? undefined), configuration.network, protocolKey, revision].join(":");
  // A reconnect may reuse all connector objects. Resolve the address again
  // before reusing data keyed by the confirmed wallet and protocol below.
  const session = useMemo(() => ({sessionKey}), [sessionKey]);
  const currentSession = useRef(session); currentSession.current = session;
  const rootKey = ["revamp-profile", sessionKey] as const;
  const retryRefresh = (key: readonly unknown[], failures: number, error: Error) =>
    failures === 0 && error instanceof DiscoveryTimeoutError && queryClient.getQueryData(key) !== undefined;
  async function readSnapshot<T>(key: readonly unknown[], read: (signal: AbortSignal) => Promise<T>, signal: AbortSignal, timeout?: number) {
    try {
      return await withProfileDeadline(read, signal, timeout);
    } catch (error) {
      // A timeout cannot clear an earlier disconnect or invalid profile.
      // Only a successful read can make that cached snapshot usable again.
      const previous = queryClient.getQueryState(key)?.error;
      if (error instanceof DiscoveryTimeoutError && previous) throw previous;
      throw error;
    }
  }
  const walletKey = [...rootKey, objectId(session), "scope"] as const;
  const scopeEnabled = Boolean(signer && protocolCell && !protocolLoading && !protocolError && configuration.client);
  const scopeQuery = useQuery<ProfileReadScope, Error>({
    queryKey: walletKey, enabled: scopeEnabled, gcTime: 0, staleTime: 30_000, refetchOnWindowFocus: true,
    retry: (count, error) => retryRefresh(walletKey, count, error),
    queryFn: ({signal, queryKey}) => readSnapshot(queryKey, async () => {
      if (!signer || !protocolCell || !configuration.client || !configuration.network) throw new Error("Connect the wallet and load the current protocol.");
      const address = await signer.getRecommendedAddressObj();
      if (currentSession.current !== session) throw new Error("The wallet or protocol changed.");
      // Rechecking focus can return a fresh CCC Script for the same address.
      // Preserve an in-flight claim only within this signer and protocol session.
      const previous = queryClient.getQueryData<ProfileReadScope>(queryKey);
      if (previous && previous.client === configuration.client && previous.network === configuration.network &&
          previous.protocolCell === protocolCell && previous.address === address.toString() &&
          previous.lockHash === address.script.hash() && previous.walletLock.eq(address.script)) {
        return previous;
      }
      return makeProfileReadScope(configuration.client, protocolCell, address, configuration.network);
    }, signal, 12_000),
  });
  const scopeError = profileReadError(scopeQuery);
  const scope = scopeEnabled && !scopeError ? scopeQuery.data ?? null : null;
  const key = [...rootKey, scope?.protocolHash ?? null, scope?.lockHash ?? null] as const;
  const scopeKey = JSON.stringify(key);
  // Stable across refreshes, protocol outpoint updates and client replacement:
  // those change read snapshots, not the identity of an outstanding operation.
  const operationKey = scope ? JSON.stringify([scope.network, scope.protocolHash, scope.lockHash]) : "unresolved-wallet";
  const currentScope = useRef({sessionKey, scopeKey, signer, scope}); currentScope.current = {sessionKey, scopeKey, signer, scope};
  async function assertCurrent(captured = currentScope.current) {
    if (!captured.signer || !captured.scope || currentScope.current.sessionKey !== captured.sessionKey || currentScope.current.scopeKey !== captured.scopeKey || currentScope.current.signer !== captured.signer) throw new Error("The wallet or protocol changed. Reopen the current profile.");
    const lockHash = (await captured.signer.getRecommendedAddressObj()).script.hash().toLowerCase();
    if (currentScope.current.sessionKey !== captured.sessionKey || currentScope.current.scopeKey !== captured.scopeKey || lockHash !== captured.scope.lockHash.toLowerCase()) {
      if (currentScope.current.sessionKey === captured.sessionKey) setRevision(value => value + 1);
      throw new Error("The wallet account changed. Reload the current profile.");
    }
  }
  const identityKey = scope && signer && revision === 0
    ? walletProfileIdentityKey(signer, walletClient, scope.protocolCell, scope.lockHash)
    : [...key, "identity"] as const;
  const identityQuery = useQuery<ProfileIdentity, Error>({
    queryKey: identityKey, enabled: Boolean(scope), staleTime: 30_000,
    // Catch up after a timed-out post-save refresh without rereading a
    // healthy profile on every tab switch.
    refetchOnWindowFocus: ({state}) => state.data !== undefined && state.error instanceof DiscoveryTimeoutError,
    retry: (count, error) => shouldRetryDiscovery(count, error) || retryRefresh(identityKey, count, error),
    queryFn: ({signal, queryKey}) => readSnapshot(queryKey, async signal => {
      const captured = currentScope.current;
      await assertCurrent(captured);
      const result = await readProfileIdentity(scope!, signal);
      await assertCurrent(captured);
      return result;
    }, signal),
  });
  const pointsQuery = useQuery({
    queryKey: [...key, "points"], enabled: Boolean(scope), staleTime: 30_000, refetchOnWindowFocus: false, retry: shouldRetryDiscovery,
    queryFn: ({signal}) => withProfileDeadline(async signal => {const captured = currentScope.current; await assertCurrent(captured); const result = await readProfilePoints(scope!, signal); await assertCurrent(captured); return result;}, signal),
  });
  const identityError = profileReadError(identityQuery);
  const identity = scope && !identityError ? identityQuery.data ?? null : null;
  const campaignsEnabled = Boolean(scope && identity);
  const campaignsQuery = useQuery({
    queryKey: [...key, "campaigns", identity?.userCell?.outPoint.txHash ?? "no-user", identity?.userCell ? ccc.numToHex(identity.userCell.outPoint.index) : null], enabled: campaignsEnabled,
    staleTime: 30_000, refetchOnWindowFocus: false, retry: shouldRetryDiscovery,
    queryFn: ({signal}) => withProfileDeadline(async signal => {const captured = currentScope.current; await assertCurrent(captured); const result = await readProfileCampaigns({...scope!, campaignCache: queryClient}, identity!, signal); await assertCurrent(captured); return result;}, signal, 25_000),
  });
  const includeTaskClaims = process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA === "1" && scope?.network === "testnet" && rewardsRequested;
  const rewardsQuery = useQuery({
    queryKey: [...key, "rewards"], enabled: Boolean(scope && rewardsRequested), staleTime: 30_000, refetchOnWindowFocus: false, retry: false,
    queryFn: ({signal}) => withProfileDeadline(async signal => {const captured = currentScope.current; await assertCurrent(captured); const result = await readProfileRewards(scope!, signal); await assertCurrent(captured); return result;}, signal, includeTaskClaims ? 35_000 : 20_000),
  });
  const taskClaimsQuery = useQuery({
    queryKey: [...key, "task-claims"], enabled: includeTaskClaims, staleTime: 30_000, refetchOnWindowFocus: false, retry: false,
    queryFn: ({signal}) => withProfileDeadline(async signal => {
      const captured = currentScope.current;
      await assertCurrent(captured);
      const {readTaskClaimHistory} = await import("./profile-task-history");
      const history = await readTaskClaimHistory(scope!, signal);
      await assertCurrent(captured);
      return history;
    }, signal, 45_000),
  });
  const taskClaimHistory = includeTaskClaims ? resource(taskClaimsQuery, true) : undefined;
  const winnerClaimsQuery = useQuery({
    queryKey: [...key, "winner-claims"], enabled: includeTaskClaims, staleTime: 30_000, refetchOnWindowFocus: false, retry: false,
    queryFn: ({signal}) => withProfileDeadline(async signal => {
      const captured = currentScope.current;
      await assertCurrent(captured);
      const {readWinnerClaimHistory} = await import("./profile-winner-history");
      const history = await readWinnerClaimHistory(scope!, signal);
      await assertCurrent(captured);
      return history;
    }, signal, 45_000),
  });
  const winnerClaimHistory = includeTaskClaims ? resource(winnerClaimsQuery, true) : undefined;
  function onWinnerConfirmed() {
    if (!includeTaskClaims || currentScope.current.scopeKey !== scopeKey) return;
    // The transport can share an unfinished physical read even after cancellation.
    // Refresh each affected query after its current read settles, independently.
    for (const resource of ["points", "rewards", "winner-claims"]) {
      const filters = {queryKey: [...key, resource], exact: true};
      const query = queryClient.getQueryCache().find(filters);
      const refresh = () => queryClient.invalidateQueries(filters, {cancelRefetch:false});
      if (query?.state.fetchStatus === "fetching" && query.promise) void query.promise.then(refresh, refresh);
      else void refresh();
    }
  }
  const points = resource(pointsQuery, Boolean(scope));
  const campaignResource = resource(campaignsQuery, campaignsEnabled);
  const campaigns: ProfileResource<{participated: ProfileCampaignRow[];created: ProfileCampaignRow[]}> = {...campaignResource, data: campaignResource.data ? {participated: campaignResource.data.participated, created: campaignResource.data.created} : null};
  const activities = {...campaignResource, data: campaignResource.data?.activities ?? null};
  const rewards = resource(rewardsQuery, Boolean(scope && rewardsRequested));
  async function onSaveName(name: string): Promise<void> {
    if (nameInFlight.current.has(operationKey)) throw new Error("A profile update is already in progress.");
    const trimmed = name.trim(); if (!trimmed || trimmed.length > 80) throw new Error("Enter a display name of 1–80 characters.");
    const captured = currentScope.current;
    const pending = pendingNames.current.get(operationKey);
    if (pending && pending.name !== trimmed) throw new Error("A name transaction is still awaiting confirmation. Check it before sending another name.");
    nameInFlight.current.add(operationKey);
    try {
      await assertCurrent(captured);
      const progress = (phase: ProfileNamePhase) => {
        if (currentScope.current.scopeKey === scopeKey) setNameOperation({scopeKey: operationKey, phase});
      };
      // Preserve the existing update_verification_data recipe and proxy policy.
      // The guard checks this account again at the wallet send and client broadcast.
      let txHash = pending?.txHash;
      if (!txHash) {
        progress("preparing");
        const {UserService} = await import("@/lib/services/user-service");
        await assertCurrent(captured);
        const service = new UserService(createContributorSigner(captured.signer!, () => assertCurrent(captured), () => progress("submitting")),
          ccc.hexFrom(captured.scope!.protocol.protocol_config.script_code_hashes.ckb_boost_user_type_code_hash), captured.scope!.protocolHash, true);
        txHash = await service.updateProfileDisplayName(trimmed, progress);
        pendingNames.current.set(operationKey, {name: trimmed, txHash});
      }
      await assertCurrent(captured);
      setNameOperation({scopeKey: operationKey, phase: "confirming", txHash});
      const committed = await captured.signer!.client.waitTransaction(txHash, confirmationTarget, 300_000, 2_000);
      if (!committed) throw new Error("The name transaction is not confirmed yet. Check the transaction before resubmitting.");
      await assertCurrent(captured);
      // Return only after a fresh indexed user cell shows the committed name.
      const updated = await withProfileDeadline(signal => readProfileIdentity(captured.scope!, signal));
      if (updated.displayName !== trimmed) throw new Error("The transaction committed, but the updated name is not indexed yet. Refresh before resubmitting.");
      await assertCurrent(captured);
      queryClient.setQueryData(identityKey, updated);
      if (revision > 0) {
        // The retry session used a separate key. Reopening the wallet menu
        // or remounting the profile should see the confirmed name as well.
        queryClient.setQueryData(walletProfileIdentityKey(captured.signer!, walletClient,
          captured.scope!.protocolCell, captured.scope!.lockHash), updated);
      }
      void queryClient.invalidateQueries({queryKey: [...key, "campaigns"]});
      pendingNames.current.delete(operationKey);
      setNameOperation({scopeKey: operationKey, phase: "confirmed", txHash});
    } catch (error) {
      if (currentScope.current.scopeKey === scopeKey) setNameOperation(previous => ({scopeKey: operationKey, phase: "error", txHash: previous?.txHash, error: message(error)}));
      throw error;
    } finally {nameInFlight.current.delete(operationKey);}
  }
  const error = protocolError ?? configuration.error ?? (scopeError ? message(scopeError) : null) ?? (identityError ? message(identityError) : null);
  const status: ProfileStatus = !signer ? "disconnected" : error ? "error" : !scope || !identity ? "loading" : !identity.userCell ? "no-user" : "ready";
  return {status, error, identity, scope, roleLabel: scope ? profileRoleLabel(scope, campaignResource.data?.reviewerAssigned) : null,
    points, campaigns, activities, rewards, taskClaimHistory, winnerClaimHistory, approvedPoints: campaignResource.data?.approvedPoints ?? null,
    approvedPointsLabel: "Current approved quest Points, including unclaimed rewards; not spendable wallet balance.",
    rewardsLabel: "Positive Points changes within up to 20 matching wallet transactions; not complete earnings history.",
    nameOperation: nameOperation?.scopeKey === operationKey ? nameOperation : null,
    onConnect: open, onRetry: () => {setRevision(value => value + 1); void refreshProtocolData().catch(() => {});},
    onRetryPoints: () => {void pointsQuery.refetch();}, onRetryCampaigns: () => {void campaignsQuery.refetch();}, onRetryActivities: () => {void campaignsQuery.refetch();},
    onRetryRewards: () => {setRewardsRequested(true); void rewardsQuery.refetch(); if (includeTaskClaims) void taskClaimsQuery.refetch();},
    onRetryWinnerHistory: () => {if (includeTaskClaims) void winnerClaimsQuery.refetch();}, onWinnerConfirmed,
    onTabChange: (tab: "campaigns" | "activities" | "rewards") => {if (tab === "rewards") setRewardsRequested(true);}, onSaveName,
  };
}
