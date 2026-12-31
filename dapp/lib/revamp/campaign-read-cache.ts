import type {QueryClient} from "@tanstack/react-query";
import type {ProfileReadScope} from "./profile-model";
import {ccc} from "@ckb-ccc/connector-react";
import {
  discoveryCampaignId, readDiscoveryCampaignBatch, readDiscoveryCampaignExact, type DiscoveryCampaignScope,
} from "./discovery-cells";
import {
  DISCOVERY_FRESHNESS_MS, DiscoveryCampaignUnavailableError, loadDiscoveryCampaigns,
  shouldRetryDiscovery, type DiscoveryCampaignSnapshot,
} from "./discovery-loader";

/** Display reads only. Membership comes from the caller's current protocol.
 * No owner lists, user data or unpublished campaigns enter the public cache. */
export type CampaignReadScope = DiscoveryCampaignScope & {network: string};
export const campaignRootKey = (scope: CampaignReadScope) =>
  ["revamp-discovery", "campaign", scope.network, scope.protocolTypeHash, scope.campaignCodeHash] as const;
export const campaignKey = (scope: CampaignReadScope, id: string) =>
  [...campaignRootKey(scope), id.toLowerCase()] as const;

/** Rankings and admin views must do their own complete scan. Only share
 * unambiguous approved results, never a pending wallet output or a duplicate. */
export function seedApprovedCampaigns(cache: QueryClient, scope: ProfileReadScope, cells: readonly ccc.Cell[], updatedAt: number) {
  const {network, protocolHash: protocolTypeHash, protocol} = scope;
  const campaignCodeHash = ccc.hexFrom(protocol.protocol_config.script_code_hashes.ckb_boost_campaign_type_code_hash);
  const source = {network, protocolTypeHash, campaignCodeHash};
  const approved = new Set<string>(protocol.campaigns_approved.map(id => ccc.hexFrom(id)));
  const publicCells = new Map<string, ccc.Cell | null>();
  for (const cell of cells) {
    const id = discoveryCampaignId(cell, source);
    if (id && approved.has(id)) publicCells.set(id, publicCells.has(id) ? null : cell);
  }
  for (const [id, cell] of publicCells) {
    const key = campaignKey(source, id);
    const previous = cache.getQueryState(key);
    if (cell && !previous?.isInvalidated && (previous?.dataUpdatedAt ?? 0) < updatedAt) {
      cache.setQueryData(key, cell, {updatedAt});
    }
  }
}

export function freshCampaign(cache: QueryClient, scope: CampaignReadScope, id: string, maxAge: number) {
  const state = cache.getQueryState<ccc.Cell>(campaignKey(scope, id));
  return state?.status === "success" && !state.isInvalidated && state.dataUpdatedAt > Date.now() - maxAge
    ? state.data : undefined;
}

export function cachedCampaigns(cache: QueryClient, scope: CampaignReadScope, ids: readonly string[], maxAge: number) {
  const initialRecords: {id: string; cell: ccc.Cell}[] = [];
  const freshIds: string[] = [];
  for (const id of ids) {
    const fresh = freshCampaign(cache, scope, id, maxAge);
    const cell = fresh ?? cache.getQueryData<ccc.Cell>(campaignKey(scope, id));
    if (cell) initialRecords.push({id, cell});
    if (fresh) freshIds.push(id);
  }
  return {initialRecords, freshIds};
}

export function readCampaignList({
  client, scope, cache, ids, approvedIds, signal, onProgress, maxAge = DISCOVERY_FRESHNESS_MS,
}: {
  client: ccc.Client;
  scope: CampaignReadScope;
  cache?: QueryClient;
  ids: readonly string[];
  approvedIds: readonly string[];
  signal?: AbortSignal;
  onProgress?: (snapshot: DiscoveryCampaignSnapshot<ccc.Cell>) => void;
  maxAge?: number;
}) {
  const approved = new Set(approvedIds);
  const cached = cache && cachedCampaigns(cache, scope, ids.filter(id => approved.has(id)), maxAge);
  return loadDiscoveryCampaigns<ccc.Cell>({
    ids, ...cached, signal, onProgress,
    fetchBatch: async (missing, accept) => {
      // A warm list with a single gap should not repeat a whole prefix scan.
      if (cached?.freshIds.length && missing.length === 1) return;
      await readDiscoveryCampaignBatch({client, scope, ids: missing, signal, onRecord: record => {
        if (signal?.aborted) return;
        if (cache && approved.has(record.id)) cache.setQueryData(campaignKey(scope, record.id), record.cell);
        accept(record);
      }});
    },
    fetchCampaign: async id => {
      const read = async (active?: AbortSignal) => {
        const cell = await readDiscoveryCampaignExact(client, scope, id, active);
        if (!cell) throw new DiscoveryCampaignUnavailableError();
        return cell;
      };
      if (!cache || !approved.has(id)) return read(signal);
      return cache.fetchQuery({
        queryKey: campaignKey(scope, id), staleTime: maxAge, gcTime: 5 * 60_000,
        retry: shouldRetryDiscovery, retryDelay: 300, queryFn: ({signal}) => read(signal),
      });
    },
  });
}

/** Invalidate derived views after confirmation, without unmounting receipts
 * or refetching offscreen pages. Keep unrelated individual campaigns warm. */
export function invalidateCampaignReads(cache: QueryClient | undefined, protocol: string | undefined,
  {id, actor, membership = false}: {id?: string; actor?: string; membership?: boolean}) {
  if (!cache || !protocol) return;
  const changed = id?.toLowerCase();
  const affected = {predicate: ({queryKey: key}: {queryKey: readonly unknown[]}) => {
    switch (key[0]) {
      case "revamp-discovery":
        if (key[1] === "protocol") return membership;
        if (key[1] === "campaigns") return membership || (!!changed && Array.isArray(key.at(-1)) && (key.at(-1) as string[]).includes(changed));
        return key[1] === "campaign" && key[3] === protocol && key.at(-1) === changed;
      case "revamp-admin-campaign-cells":
      case "revamp-admin-campaigns":
        return key[2] === protocol;
      case "revamp-admin-overview":
        return key[2] === protocol && (key[4] === "current-records" || key[4] === "campaign-reviews");
      case "revamp-profile":
      case "public-contributor":
      case "revamp-admin-users":
        if (!key.includes(protocol)) return false;
        if (actor && key.includes(actor) && key.at(-1) === "identity") return true;
        return key.includes("campaigns") || key.includes("approved-campaigns");
      case "contributor-popover":
        return key[1] === protocol;
      case "revamp-public-leaderboard":
        return key[2] === protocol && key.at(-1) === "history";
      default: return false;
    }
  }};
  void cache.cancelQueries(affected);
  void cache.invalidateQueries({...affected, refetchType: "none"});
}
