import type {QueryClient} from "@tanstack/react-query";
import type {ccc} from "@ckb-ccc/connector-react";
import {currentDeployment, getCurrentProtocolTypeScript} from "@/lib/ckb/current-deployment";
import {DISCOVERY_FRESHNESS_MS} from "./discovery-loader";

export const publicProtocolKey = (scope: readonly string[]) =>
  ["revamp-discovery", "protocol", ...scope] as const;

/** Reuse only a completed discovery read for display. A wallet RPC may
 * include local pending cells, so it never writes into this public cache. */
export function cachedPublicProtocol(cache: QueryClient, client: ccc.Client) {
  const network = currentDeployment.getCurrentNetwork();
  if (client.addressPrefix !== (network === "testnet" ? "ckt" : "ckb")) return;
  const type = getCurrentProtocolTypeScript();
  const key = publicProtocolKey([network, type.codeHash.toLowerCase(), type.hashType, type.args.toLowerCase()]);
  const state = cache.getQueryState<{cell: ccc.Cell}>(key);
  if (!state?.data || state.status !== "success" || state.isInvalidated || state.fetchStatus !== "idle" ||
      state.dataUpdatedAt <= Date.now() - DISCOVERY_FRESHNESS_MS) return;
  const {cell} = state.data;
  return cell.cellOutput.type?.eq(type) ? cell.clone() : undefined;
}
