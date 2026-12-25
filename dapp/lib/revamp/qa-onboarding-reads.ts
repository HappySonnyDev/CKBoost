import { ccc } from "@ckb-ccc/connector-react";
import { DiscoveryTimeoutError } from "./discovery-loader";
import { DISCOVERY_RPC_URLS } from "./discovery-read-client";
import { withProfileDeadline } from "./profile-model";

// Keep wallet requests out of the replayable Testnet read path. This is
// only for looking up the selected account before presenting a preview.
export async function readPreviewAccount<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await withProfileDeadline(read, undefined, 15_000);
  } catch (error) {
    if (!(error instanceof DiscoveryTimeoutError)) throw error;
    throw new Error("The wallet did not return the connected account. Unlock it and check this site's connection, then try again. No signature was requested.");
  }
}

type Step = <T>(stage: "profile" | "funding" | "verification", read: () => Promise<T>) => Promise<T>;
class PreviewReadError extends Error {}

function transportFailure(error: unknown) {
  // CCC's HTTPS transport uses an AbortController for its own timeout.
  // Never switch nodes on RPC error objects, malformed data or failed checks.
  return error instanceof DiscoveryTimeoutError ||
    (error instanceof DOMException && (error.name === "AbortError" || error.name === "TimeoutError")) ||
    (error instanceof TypeError && /^(?:Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?|fetch failed)$/i.test(error.message));
}

// A preview needs at least five sequential HTTPS rounds (index, funding,
// pool, canonical parents and headers). The hosted transport allows 12s
// per round. Bound the entire read including at most one clean restart.
export async function readOnboardingPreview<T>(
  client: ccc.Client,
  active: () => boolean,
  build: (reader: ccc.Client, step: Step) => Promise<T>
): Promise<T> {
  const deadline = Date.now() + 70_000;
  const primary = client.url;
  const backup = DISCOVERY_RPC_URLS.testnet.find(url => url !== primary && url !== primary + "/");
  function checkActive() {
    if (!active() || client.url !== primary) throw new Error("Your wallet or review changed. Reopen this profile.");
  }
  const step: Step = async (stage, read) => {
    checkActive();
    try {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new DiscoveryTimeoutError();
      const result = await withProfileDeadline(read, undefined, Math.min(remaining, stage === "profile" ? 15_000 : 28_000));
      checkActive();
      return result;
    } catch (error) {
      if (!transportFailure(error)) throw error;
      throw new PreviewReadError(`The Testnet ${stage} check could not finish. Check your connection and try again. No signature was requested.`);
    }
  };
  try {
    return await build(client, step);
  } catch (error) {
    if (!(error instanceof PreviewReadError) || !backup || deadline - Date.now() < 12_000) throw error;
    checkActive();
    // Re-read the protocol, inputs and all proofs together on the second
    // public Testnet endpoint. Never install it as the wallet's client.
    return build(new ccc.ClientPublicTestnet({ url: backup, fallbacks: [], timeout: 12_000 }), step);
  }
}
