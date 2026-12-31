import type { FundingUpgradeBundle, FundingReclaimAuthorization } from "./qa-funding-upgrade-runtime.mjs";
export interface IsolatedPublicScript {codeHash:string;hashType:"type";args:string}
export interface IsolatedRuntimeRecord {transactionHash:string;index:string;deployedAt:string;contractName:string;typeHash:string;dataHash:string;contractSize:number;isTypeId:true;typeScript?:IsolatedPublicScript;tag:string}
export interface IsolatedRuntimeConfig {
  schema:"ckboost-isolated-testnet-runtime/v1"|"ckboost-isolated-testnet-runtime/v2"|"ckboost-isolated-testnet-runtime/v3"|"ckboost-isolated-testnet-runtime/v4"|"ckboost-isolated-testnet-runtime/v5"|"ckboost-isolated-testnet-runtime/v6";network:"testnet";profileHash:string;rpcUrl:string;executorUrl:string;
  protocol:{typeScript:IsolatedPublicScript;typeHash:string;creationOutPoint:{txHash:string;index:"0x0"};initialDataHash:string};
  current:{testnet:Record<string,IsolatedRuntimeRecord|null>;mainnet:Record<string,null>};claimablePool:IsolatedRuntimeRecord;
  communityAuthorization?:{releaseId:string;revisionHash:string;transactionHash:string;blockNumber:string;codes:Record<string,unknown>[]};
  fundingReclaim?: FundingReclaimAuthorization;
  leaderboardClaim?:{profileHash:string;protocolHash:string;typeScript:IsolatedPublicScript;outPoint:{txHash:string;index:string};dataHash:string;byteLength:number};
  revisionHash?:string;reviewerAuthorization?:{schema:string;releaseId:string;transactionHash:string;blockNumber:string;revisionHash:string;codes:Record<string,unknown>[]};
  adminRegistry?:Record<string,unknown>;adminTipping?:Record<string,unknown>;adminActivation?:{protocolOutPoint:{txHash:string;index:string};protocolDataHash:string};
  sources:{protocolManifest:Record<string,unknown>;protocolCodeManifest:Record<string,unknown>;campaignCodeManifest:Record<string,unknown>;profile:Record<string,unknown>;userCodeDeploymentManifest?:Record<string,unknown>;effectiveProfile?:Record<string,unknown>;parentProfileHash?:string;codeUpgradeManifests?:{protocolLock:Record<string,unknown>;campaignType:Record<string,unknown>};adminParentProfileHash?:string;adminUpgradeBundle?:Record<string,unknown>;reviewerUpgradeBundle?:Record<string,unknown>;communityUpgradeBundle?:Record<string,unknown>;fundingUpgradeBundle?:FundingUpgradeBundle};
}
export const ISOLATED_QA_PINS:readonly {name:string;codeHash:string;txHash:string;index:string;dataHash:string;dataBytes:number}[];
export function canonical(value:unknown):string;
export function makeIsolatedRuntimeConfig(protocolManifest:unknown,protocolCodeManifest:unknown,campaignCodeManifest:unknown,explicitProfile?:unknown):IsolatedRuntimeConfig;
export function makeIndependentUserRuntimeConfig(baseV1:unknown,verifiedUserCodeDeployment:unknown):IsolatedRuntimeConfig;
export function makeUpgradedIsolatedRuntimeConfig(baseV2:unknown,protocolLockUpgrade:unknown,campaignTypeUpgrade:unknown):IsolatedRuntimeConfig;
export function makeAdminUpgradedIsolatedRuntimeConfig(baseV3:unknown,confirmedAdminBundle:unknown):IsolatedRuntimeConfig;
export function validateIsolatedRuntimeConfig(value:unknown):IsolatedRuntimeConfig;
export function getIsolatedRuntime(environment?:Record<string,string|undefined>):IsolatedRuntimeConfig|null;
export function isolatedRuntimeEnvironment(value:unknown):Record<string,string>;

export function makeReviewerUpgradedIsolatedRuntimeConfig(baseV4:unknown,confirmedBundle:unknown):IsolatedRuntimeConfig;

export function makeCommunityUpgradedIsolatedRuntimeConfig(baseV5:unknown,confirmedBundle:unknown):IsolatedRuntimeConfig;
export function makeFundingUpgradedIsolatedRuntimeConfig(
  baseV6: unknown, confirmedBundle: unknown, executable?: Uint8Array
): IsolatedRuntimeConfig & { fundingReclaim: FundingReclaimAuthorization };
