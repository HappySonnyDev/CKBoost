import { QA_FUNDING_RELEASE as release } from "./qa-funding-release-pins.mjs";
import { makeFundingUpgradedIsolatedRuntimeConfig, validateIsolatedRuntimeConfig } from "./isolated-runtime.mjs";

/** Reconstruct the parent from its full public source history, then verify the
 * isolated FundingLock transition. No RPC, wallet or runtime selection here. */
export function deriveFundingUpgradedRuntime(base, bundle, executable) {
  return makeFundingUpgradedIsolatedRuntimeConfig(base, bundle, executable);
}

/** For checks tied to the original V6 revision, accept only an unchanged V6
 * or a fully reconstructed, immutable child. Never trust a parent field alone. */
export function reviewedCommunityRevision(runtime) {
  if (runtime?.fundingReclaim === undefined && runtime?.sources?.fundingUpgradeBundle === undefined) return runtime?.revisionHash;
  if (!runtime?.fundingReclaim || !runtime.sources?.fundingUpgradeBundle || !release.verified) return undefined;
  try {
    const checked = validateIsolatedRuntimeConfig(runtime);
    return checked.fundingReclaim?.parentRevisionHash;
  } catch {
    return undefined;
  }
}
