import {DiscoveryTimeoutError} from "./discovery-loader";
import {withReviewDeadline} from "./review-request";
import type {PoolGuard, PoolScope} from "./reward-pool-model";

const budget = 60_000;
const transportTimeout = 12_000;

export function poolReadInterrupted(error: unknown) {
  // The CCC HTTPS transport aborts its own fetch on a per-RPC timeout.
  return error instanceof DiscoveryTimeoutError ||
    (error instanceof DOMException && (error.name === "AbortError" || error.name === "TimeoutError")) ||
    (error instanceof TypeError && /^(Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?|fetch failed)$/i.test(error.message));
}

/** For the list and unsigned review only. Invalidate the failed attempt's
 * guard before restarting, and share the original deadline across attempts. */
export function withPoolRead<T>(scope: PoolScope, current: PoolGuard, read: (guard: PoolGuard) => Promise<T>) {
  const {client} = scope.signer;
  const url = client.url;
  const deadline = Date.now() + budget;
  const message = "Couldn’t verify reward pools on Testnet. Refresh the pools and try again. No signature was requested.";
  return withReviewDeadline(async active => {
    const valid = () => active() && scope.signer.client === client && client.url === url &&
      client.addressPrefix === "ckt" && Date.now() < deadline;
    for (let attempt = 0; ; attempt++) {
      let expired = false;
      try {
        if (!valid()) throw new Error(message);
        const result = await read(() => !expired && valid());
        if (!valid()) throw new Error(message);
        return result;
      } catch (error) {
        if (!poolReadInterrupted(error)) throw error;
        if (attempt || !valid() || deadline - Date.now() < transportTimeout + 250) throw new Error(message);
      } finally {
        expired = true;
      }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }, budget, message, current);
}
