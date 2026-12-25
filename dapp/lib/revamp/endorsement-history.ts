import { ccc } from "@ckb-ccc/connector-react";
import { ADMIN_TIP_RELEASE_PINS } from "@/lib/ckb/admin-tipping-release-pins";
import { COMMUNITY_RELEASE } from "@/lib/ckb/community-release-pins.mjs";
import { getIsolatedRuntime, type IsolatedRuntimeRecord } from "@/lib/ckb/isolated-runtime.mjs";
import { decodeAdminRegistry } from "./admin-registry-model";
import type { AdminTipHistory } from "./admin-tipping-model";
import { coalesceDiscoveryRead, runDiscoveryRequest } from "./discovery-loader";
import type { ProfileReadScope } from "./profile-model";

/** Only collected after verifying the block, proposal lineage and single new signer. */
export interface EndorsementSource {
  event: AdminTipHistory;
  blockNumber: bigint;
  deps: ccc.CellDep[];
}

const MAX_PARENT_READS = 12;
const MAX_EVENT_DEPS = 16;
const LOOKUP_MS = 3_000;

// Testnet wallet dependencies cannot be a Registry. Ignore known executables
// to avoid transferring the large binaries for each proposal history.
const OMNILOCK = "0xec18bf0d857c981c3d1f4e17999b9b90c484b303378e94de1a57b0872f5d4602";
const SECP_GROUP = "0xf8de3bb47d055cdf460d93a2a6e1b05f7432f9777c8c474abf4eec1d4aee5d37";

function historicalCodes(scope: ProfileReadScope, type: ccc.Script) {
  const runtime = getIsolatedRuntime();
  const { protocolHash, registryTypeHash } = COMMUNITY_RELEASE;
  if (scope.network !== "testnet" || scope.client.addressPrefix !== "ckt" || scope.protocolHash !== protocolHash ||
      runtime?.protocol.typeHash !== protocolHash || runtime.adminTipping?.registryTypeHash !== registryTypeHash) return;

  // A Type ID survives code upgrades. Require a reviewed executable at the
  // event's exact outpoint before applying the Registry-era approval formula.
  const financial = runtime.sources.adminUpgradeBundle?.financial as Record<string, IsolatedRuntimeRecord> | undefined;
  const reviewed = [runtime.current.testnet.ckboostTippingType, financial?.tippingType].filter(code =>
    code && code.typeHash === type.codeHash && (
      (COMMUNITY_RELEASE.verified && COMMUNITY_RELEASE.codes.ckboostTippingType.dataHash === code.dataHash) ||
      ADMIN_TIP_RELEASE_PINS.some(pin => pin.protocolTypeHash === protocolHash && pin.registryTypeHash === registryTypeHash &&
        pin.dataHashes.tippingType === code.dataHash)
    )
  );
  if (!reviewed.length) return;
  const binaries = [...Object.values(runtime.current.testnet), ...Object.values(financial ?? {})];
  const matches = (outPoint: ccc.OutPoint, code: IsolatedRuntimeRecord | null | undefined) =>
    code && outPoint.txHash === code.transactionHash && outPoint.index === BigInt(code.index);
  return {
    registryTypeHash,
    isTipping: (dep: ccc.CellDep) => dep.depType === "code" && reviewed.some(code => matches(dep.outPoint, code)),
    isCandidate: ({ outPoint, depType }: ccc.CellDep) => depType === "code" &&
      !(outPoint.txHash === OMNILOCK && outPoint.index === 0n) && !outPoint.eq(scope.protocolCell.outPoint) &&
      !binaries.some(code => matches(outPoint, code)),
  };
}

/** Optional, read-only enrichment. The committed event binds the exact parent
 * transaction hash and index even after a subsequent policy edit spent it.
 * Never consult live settings or infer the historical threshold from payout. */
export async function readEndorsementThresholds(
  scope: ProfileReadScope, type: ccc.Script, events: EndorsementSource[], signal?: AbortSignal
): Promise<void> {
  if (!events.length) return;
  let codes;
  try { codes = historicalCodes(scope, type); } catch { return; }
  if (!codes) return;
  const { registryTypeHash, isTipping, isCandidate } = codes;
  const { client } = scope;
  const parents = new Map<ccc.Hex, ReturnType<ccc.Client["getTransactionNoCache"]>>();
  function parent(hash: ccc.Hex) {
    const existing = parents.get(hash);
    if (existing) return existing;
    if (parents.size >= MAX_PARENT_READS) return;
    const pending = runDiscoveryRequest(client, () =>
      coalesceDiscoveryRead(client, "tip-history:" + hash, () => client.getTransactionNoCache(hash)),
      { signal, timeoutMs: LOOKUP_MS });
    parents.set(hash, pending);
    return pending;
  }

  // Schedule all unique reads together in the bounded discovery pool. An
  // unverifiable dependency only removes the denominator from that event.
  await Promise.all(events.map(async ({ event, blockNumber, deps }) => {
    try {
      const data = event.data;
      if (!data || event.kind !== "endorsed" || deps.length > MAX_EVENT_DEPS || !deps.some(isTipping)) return;
      if (deps.some(dep => dep.depType === "depGroup" &&
          (dep.outPoint.txHash !== SECP_GROUP || dep.outPoint.index !== 0n))) return;
      const candidates = deps.filter(isCandidate);
      const resolved = await Promise.all(candidates.map(dep => parent(dep.outPoint.txHash)));
      let required: number | undefined;
      for (const [i, dep] of candidates.entries()) {
        const response = resolved[i];
        if (!response || response.status !== "committed" || response.blockNumber == null ||
            response.blockNumber > blockNumber || response.transaction.hash() !== dep.outPoint.txHash) return;
        const index = Number(dep.outPoint.index);
        const output = response.transaction.outputs[index];
        if (!output) return;
        if (output.type?.hash() !== registryTypeHash) continue;
        if (required !== undefined || !output.lock.eq(output.type)) return;
        const registry = decodeAdminRegistry(response.transaction.outputsData[index]);
        if (registry.protocolTypeHash !== scope.protocolHash) return;
        required = registry.tipping.thresholdsShannons.filter(value => data.rewards.ckb_amount >= BigInt(value)).length;
      }
      // The first supporter is the approving admin, not an endorsement.
      const count = data.supporter_lock_hashes.length - 1;
      if (required !== undefined && data.status === (count >= required ? "granted" : "approved")) {
        event.requiredEndorsements = required;
      }
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }));
}
