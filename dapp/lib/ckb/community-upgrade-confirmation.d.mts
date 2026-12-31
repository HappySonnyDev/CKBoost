import type {IsolatedRuntimeConfig} from './isolated-runtime.mjs';
export function communityUpgradeBundle(base:IsolatedRuntimeConfig,value:unknown,blockNumber:bigint):Record<string,unknown>;
export function confirmCommunityUpgrade(base:IsolatedRuntimeConfig,receipt:unknown,client:unknown):Promise<{bundle:Record<string,unknown>;runtime:IsolatedRuntimeConfig;confirmations:number}>;
