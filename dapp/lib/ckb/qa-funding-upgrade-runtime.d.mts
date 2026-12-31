import type { IsolatedPublicScript, IsolatedRuntimeConfig } from "./isolated-runtime.mjs";

export interface FundingUpgradeBundle {
  schema: "ckboost-qa-funding-upgrade-confirmed/v1";
  network: "testnet";
  parentRevisionHash: string;
  profileHash: string;
  protocolHash: string;
  transactionHash: string;
  blockNumber: string;
  transactionSkeletonHex: string;
  funds: {
    outPoint: { txHash: string; index: string };
    cellOutput: { capacity: string; lock: IsolatedPublicScript };
    outputData: "0x";
  };
  dataHash: string;
  byteLength: number;
}

export interface FundingReclaimAuthorization {
  parentRevisionHash: string;
  revisionHash: string;
  transactionHash: string;
  blockNumber: string;
  index: "0x0";
  typeHash: string;
  dataHash: string;
  byteLength: number;
}

export function deriveFundingUpgradedRuntime(
  base: unknown, bundle: unknown, executable?: Uint8Array
): IsolatedRuntimeConfig & { fundingReclaim: FundingReclaimAuthorization };
export function reviewedCommunityRevision(runtime: IsolatedRuntimeConfig): string | undefined;
