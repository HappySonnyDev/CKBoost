import { ccc } from "@ckb-ccc/connector-react";
import { cccA } from "@ckb-ccc/core/advanced";
import type { Network } from "@/lib/ckb/deployment-manager";

declare global {
  interface Window {
    ckboostLeaderboardRead?: (payload: cccA.JsonRpcPayload) => Promise<unknown>;
  }
}

export const DISCOVERY_TRANSPORT_TIMEOUT_MS = 4_000;
export const DISCOVERY_RPC_URLS: Record<Network, readonly string[]> = {
  testnet: ["https://testnet.ckbapp.dev/", "https://testnet.ckb.dev/"],
  mainnet: ["https://mainnet.ckbapp.dev/", "https://mainnet.ckb.dev/"],
};
const clients = new Map<Network, ccc.Client>();

/** Home's public reads never wait for the wallet client's WebSocket fallback.
 * This client is private to discovery; it is never installed into the wallet
 * provider or used to sign/send transactions. Two bounded HTTPS transports
 * complete before the existing 12-second UI request deadline.
 */
export function getDiscoveryReadClient(network: Network): ccc.Client {
  const cached = clients.get(network);
  if (cached) return cached;
  const [url, ...fallbacks] = DISCOVERY_RPC_URLS[network];
  const config = {url, fallbacks, timeout: DISCOVERY_TRANSPORT_TIMEOUT_MS};
  // Only the standalone QA leaderboard starts its public reads before the
  // bundle loads. Keep the SDK's normal HTTPS fallback for misses and retries.
  const preload = network === "testnet" && typeof window !== "undefined" && window.ckboostLeaderboardRead;
  let transport: cccA.Transport | undefined;
  if (preload) {
    const fallback = new cccA.TransportFallback([url, ...fallbacks].map(endpoint =>
      new cccA.TransportHttp(endpoint, config.timeout)));
    transport = {
      async request(payload) {
        return await window.ckboostLeaderboardRead?.(payload) ?? fallback.request(payload);
      },
    };
  }
  const client = network === "mainnet" ? new ccc.ClientPublicMainnet(config) :
    new ccc.ClientPublicTestnet(transport ? {...config, transport} : config);
  clients.set(network, client);
  return client;
}
