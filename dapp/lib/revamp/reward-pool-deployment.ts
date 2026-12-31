import release from "@/config/qa/reward-pool-code.json";
import type {ccc} from "@ckb-ccc/connector-react";
import type {IsolatedRuntimeConfig} from "@/lib/ckb/isolated-runtime.mjs";
import {assertRewardQaRuntime, REWARD_QA_PROFILE, REWARD_QA_PROTOCOL} from "./reward-qa-scope";

export type PoolCode = {
  typeHash: ccc.Hex; transactionHash: ccc.Hex; index: string; dataHash: ccc.Hex; contractSize: number;
};

// Add only a confirmed, independently verified fresh Type ID. A local receipt,
// query parameter, environment override or wallet cannot activate a new lock.
export function poolCodesFor(runtime: IsolatedRuntimeConfig): PoolCode[] {
  const independent = release.independent as PoolCode | null;
  const prior = runtime.claimablePool as PoolCode;
  if (runtime.network !== "testnet" || runtime.profileHash !== REWARD_QA_PROFILE ||
      runtime.protocol.typeHash !== REWARD_QA_PROTOCOL || !independent) return [prior];
  if (![independent.typeHash, independent.transactionHash].every(hash => /^0x[0-9a-f]{64}$/.test(hash)) ||
      independent.typeHash === prior.typeHash || independent.transactionHash === prior.transactionHash ||
      independent.dataHash !== prior.dataHash || independent.contractSize !== prior.contractSize ||
      independent.index !== "0x0") throw new Error("Invalid independent reward pool deployment.");
  // First entry is for new approvals. Spent and live historical outputs keep
  // their original code hash, dependency and recycler wallet.
  return [independent, prior];
}

export function recoveryPoolCodes(): PoolCode[] {
  return poolCodesFor(assertRewardQaRuntime());
}

// Never create a pool with a new lock unless its executable can still be proved
// against the reviewed outpoint. Failure must not fall back to another lock.
export async function verifyPoolForApproval(client: ccc.Client, protocol: ccc.Cell | null, lockCode: ccc.Hex) {
  const runtime = assertRewardQaRuntime();
  const [pin] = poolCodesFor(runtime);
  if (client.addressPrefix !== "ckt" || client.url.replace(/\/$/,"") !== runtime.rpcUrl.replace(/\/$/,"") ||
      protocol?.cellOutput.type?.hash() !== REWARD_QA_PROTOCOL || lockCode !== pin.typeHash) {
    throw new Error("The new pool does not match the independent QA deployment.");
  }
  const {verifyOriginalClaimPins} = await import("./completion-claim-code");
  await verifyOriginalClaimPins(client, [{
    typeHash:pin.typeHash, dataHash:pin.dataHash, byteLength:pin.contractSize,
    outPoint:{txHash:pin.transactionHash,index:pin.index},
  }], () => true);
}
