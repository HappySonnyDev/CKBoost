import type {QueryClient} from "@tanstack/react-query";
import {ccc} from "@ckb-ccc/connector-react";
import {readProfilePages, type ProfileReadScope} from "./profile-model";
import {seedApprovedCampaigns} from "./campaign-read-cache";
import {discoveryAbortError} from "./discovery-loader";

export type AdminCampaignRead = {
  cache: QueryClient;
  session: {signal: AbortSignal; id: number};
};

/** Only for the two guarded Admin list readers. A public subset is never
 * enough to compute pending approvals. Detail / pre-sign reads stay live. */
export async function readAdminCampaignCells(scope: ProfileReadScope, signal?: AbortSignal, shared?: AdminCampaignRead) {
  const {network, protocolHash, lockHash, protocolCell} = scope;
  const codeHash = ccc.hexFrom(scope.protocol.protocol_config.script_code_hashes.ckb_boost_campaign_type_code_hash);
  const read = (active?: AbortSignal) => readProfilePages(scope, {
    script: {codeHash, hashType:"type", args:"0x"}, scriptType:"type", scriptSearchMode:"prefix", withData:true,
  }, `admin-campaigns:${protocolHash}:${codeHash}`, active);
  if (!shared) return read(signal);

  const {session, cache} = shared;
  const key = ["revamp-admin-campaign-cells", network, protocolHash, codeHash, lockHash,
    protocolCell.outPoint.txHash, protocolCell.outPoint.index.toString(), session.id] as const;
  const cells = await cache.fetchQuery({
    queryKey: key, staleTime: 15_000, gcTime: 30_000, retry: false,
    queryFn: () => read(session.signal),
  });
  if (signal?.aborted || session.signal.aborted) throw discoveryAbortError();

  // Seed approved cells only, without extending their lifetime on tab switches.
  const updatedAt = cache.getQueryState(key)?.dataUpdatedAt;
  if (updatedAt) seedApprovedCampaigns(cache, scope, cells, updatedAt);
  return cells;
}
