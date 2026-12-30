import release from "@/config/community-tipping-release.json";
import {COMMUNITY_RELEASE}from"@/lib/ckb/community-release-pins.mjs";
import {QA_FUNDING_RELEASE} from "@/lib/ckb/qa-funding-release-pins.mjs";
import {reviewedCommunityRevision} from "@/lib/ckb/qa-funding-upgrade-runtime.mjs";
import {ccc} from "@ckb-ccc/connector-react";
import {ADMIN_TIP_RELEASE_PINS,type AdminTipReleasePin} from "@/lib/ckb/admin-tipping-release-pins";
import {getIsolatedRuntime,ISOLATED_QA_PINS} from "@/lib/ckb/isolated-runtime.mjs";
import {readProfilePages,withProfileDeadline,type ProfileReadScope} from "./profile-model";
import {decodeAdminRegistry,registryHash} from "./admin-registry-model";
import type {AdminRegistrySnapshot} from "./admin-registry-service";
import type {AdminTippingExecutionPolicy} from "@/lib/services/tipping-service";
import {REVIEWER_ACCESS_RELEASE}from"@/lib/ckb/reviewer-access-release-pins.mjs";
import {reviewedQaDeploymentReaders} from "./reviewed-qa-deployment";
import {DISCOVERY_RPC_URLS} from "./discovery-read-client";
import {logProtocolCheck} from "./admin-protocol-diagnostics";

const TYPE_ID="0x00000000000000000000000000000000000000000000000000545950455f4944";
const QA_LOCK="0xe91b5a78463c293318331c21d372e031eb9ffad87b379fbe0563222fcdd28815";
export const ADMIN_TIP_PAIRING_REQUIRED="Independent tip settings require the paired, reviewed Tipping/Funding contract and SDK deployment. The current VM still uses protocol settings; saving is disabled until exact code and registry capability evidence is installed.";
export interface AdminTipDeploymentManifest {
  schema:"ckboost-admin-tipping-deployment/v1";network:"testnet";releaseId:string;
  protocolTypeHash:ccc.Hex;registryTypeHash:ccc.Hex;
  scripts:Record<"tippingType"|"fundingLock"|"protocolLock",ccc.ScriptLike>;
}
export interface AdminTipCapability {available:boolean;unavailableReason:string|null;manifest:AdminTipDeploymentManifest|null}
// The v6 Admin capability reader authenticates the reviewed executable bytes
// against the canonical deployment and exact indexed and live outputs. Bind
// this workflow's own pins first, without downloading those large cells again.
export function communityDeploymentError(scope:ProfileReadScope):string|null {
 const r=getIsolatedRuntime(),proof=r?.communityAuthorization;
 if(!release.verified||r?.schema!=="ckboost-isolated-testnet-runtime/v6"||r.network!=="testnet"||
    r.profileHash!==release.profileHash||r.protocol.typeHash!==release.protocolHash||
    scope.protocolHash!==release.protocolHash||scope.network!=="testnet"||scope.client.addressPrefix!=="ckt"||
    !proof||proof.releaseId!==release.releaseId||!r.revisionHash||proof.revisionHash!==reviewedCommunityRevision(r))
  return "The community proposal workflow requires the reviewed independent QA contract upgrade.";
 const fields={ckboostTippingType:"ckb_boost_tipping_type_code_hash",ckboostFundingLock:"ckb_boost_funding_lock_code_hash",ckboostProtocolLock:"ckb_boost_protocol_lock_code_hash"} as const;
 for(const name of ["ckboostTippingType","ckboostFundingLock","ckboostProtocolLock"] as const){
  const replacement=name==="ckboostFundingLock"?r.fundingReclaim:undefined;
  const expected=replacement?QA_FUNDING_RELEASE:release.codes[name],code=r.current.testnet[name];
  if(!expected||!code||code.dataHash!==expected.dataHash||code.contractSize!==expected.byteLength||
     code.transactionHash!==(replacement??proof).transactionHash||code.typeHash!==ccc.hexFrom(scope.protocol.protocol_config.script_code_hashes[fields[name]])||
     !(replacement?[{name,...replacement}]:proof.codes).some(c=>c.name===name&&c.transactionHash===code.transactionHash&&c.index===code.index&&c.typeHash===code.typeHash&&c.dataHash===code.dataHash))
   return "The independent QA community proposal contract upgrade is awaiting deployment confirmation.";
 }
 return null;
}
export function reviewerCompatibleTipHashes(scope:ProfileReadScope,pin:AdminTipReleasePin){
 const r=getIsolatedRuntime();if(r?.schema==="ckboost-isolated-testnet-runtime/v6"){
  const proof=r.communityAuthorization,p=COMMUNITY_RELEASE;
  if(!p.verified||r.profileHash!==p.profileHash||scope.protocolHash!==p.protocolHash||pin.registryTypeHash!==p.registryTypeHash||
    proof?.releaseId!==p.releaseId||!proof.revisionHash||proof.revisionHash!==reviewedCommunityRevision(r))
   throw Error("The QA community upgrade has no exact reviewed financial compatibility proof.");
  for(const name of ["ckboostTippingType","ckboostFundingLock","ckboostProtocolLock"] as const){
   const replacement=name==="ckboostFundingLock"?r.fundingReclaim:undefined;
   const actual=r.current.testnet[name],expected=replacement?QA_FUNDING_RELEASE:p.codes[name];
   if(actual?.dataHash!==expected.dataHash||actual.contractSize!==expected.byteLength||actual.transactionHash!==(replacement??proof).transactionHash||
     !proof.codes.some(c=>c.name===name&&c.dataHash===p.codes[name].dataHash))
    throw Error("The QA community code differs from its reviewed proof.");
  }
  return {tippingType:p.codes.ckboostTippingType.dataHash,fundingLock:r.fundingReclaim?QA_FUNDING_RELEASE.dataHash:p.codes.ckboostFundingLock.dataHash,protocolLock:p.codes.ckboostProtocolLock.dataHash};
 }if(r?.schema!=="ckboost-isolated-testnet-runtime/v5")return pin.dataHashes;
 const p=REVIEWER_ACCESS_RELEASE.codes.ckboostProtocolLock,code=r.current.testnet.ckboostProtocolLock,proof=r.reviewerAuthorization;
 if(!REVIEWER_ACCESS_RELEASE.verified||r.profileHash!==REVIEWER_ACCESS_RELEASE.profileHash||scope.protocolHash!==REVIEWER_ACCESS_RELEASE.protocolTypeHash||pin.registryTypeHash!==REVIEWER_ACCESS_RELEASE.registryTypeHash||!proof||proof.revisionHash!==r.revisionHash||code?.dataHash!==p.dataHash||code.contractSize!==p.byteLength||proof.transactionHash!==code.transactionHash||!proof.codes.some(v=>v.name==="ckboostProtocolLock"&&v.dataHash===p.dataHash&&v.transactionHash===code.transactionHash))throw Error("The QA reviewer authorization upgrade has no exact reviewed financial compatibility proof.");
 return{...pin.dataHashes,protocolLock:p.dataHash};
}
/** A local flag or a new registry is not evidence of a deployed VM upgrade.
 * Only a source-pinned reviewed release can even start the code-cell checks. */
export function declaredAdminTipCapability(scope:ProfileReadScope,raw=process.env.NEXT_PUBLIC_CKBOOST_ADMIN_TIPPING,pins:readonly AdminTipReleasePin[]=ADMIN_TIP_RELEASE_PINS):AdminTipCapability {
  if(!raw)return {available:false,unavailableReason:ADMIN_TIP_PAIRING_REQUIRED,manifest:null};
  if(raw.length>16384)throw new Error("Oversized Admin tipping deployment manifest");
  const runtime=getIsolatedRuntime();if(!runtime||scope.network!=="testnet"||runtime.protocol.typeHash!==scope.protocolHash)throw new Error("Admin tipping V2 is limited to the exact isolated QA protocol");
  const manifest=JSON.parse(raw) as AdminTipDeploymentManifest;
  const pin=pins.find(pin=>pin.releaseId===manifest.releaseId);
  if(!pin||manifest.schema!=="ckboost-admin-tipping-deployment/v1"||manifest.network!=="testnet"||registryHash(manifest.protocolTypeHash)!==scope.protocolHash||pin.protocolTypeHash!==scope.protocolHash||pin.registryTypeHash!==registryHash(manifest.registryTypeHash))throw new Error("This Admin tipping release and registry were not reviewed for this protocol");
  const fields={tippingType:"ckb_boost_tipping_type_code_hash",fundingLock:"ckb_boost_funding_lock_code_hash",protocolLock:"ckb_boost_protocol_lock_code_hash"} as const;
  for(const name of ["tippingType","fundingLock","protocolLock"] as const){
    const script=ccc.Script.from(manifest.scripts[name]);
    if(script.codeHash!==TYPE_ID||script.hashType!=="type"||ccc.bytesFrom(script.args).length!==32||ccc.hexFrom(scope.protocol.protocol_config.script_code_hashes[fields[name]])!==script.hash())throw new Error("A V2 code identity does not match the current protocol");
    if(name==="protocolLock"&&script.hash()!==QA_LOCK)throw new Error("Only the dedicated QA Protocol Lock can be upgraded");
    if(name!=="protocolLock"&&ISOLATED_QA_PINS.some((shared:{codeHash:string})=>shared.codeHash===script.hash()))throw new Error("Shared historical Tip/Funding code cannot be installed as independent V2 code");
    registryHash(pin.dataHashes[name]);
  }
  return {available:true,unavailableReason:null,manifest};
}
// The hosted QA code proof downloads a ~1 MB deployment transaction. Give
// just the deployment and its block header longer than the small protocol
// lookup, on the same node. Never share proof results across wallet checks.
function tipDeploymentScope(scope: ProfileReadScope): ProfileReadScope {
  const url = DISCOVERY_RPC_URLS.testnet.find(endpoint =>
    scope.client.url === endpoint || scope.client.url === endpoint.slice(0, -1));
  if (!url || scope.network !== "testnet" || scope.client.addressPrefix !== "ckt") return scope;
  return {...scope, client: new ccc.ClientPublicTestnet({url, fallbacks: [], timeout: 12_000})};
}

/** Full live code/data identity proof, independent of an environment flag. */
export async function readAdminTipCapability(scope:ProfileReadScope,registry:AdminRegistrySnapshot,signal?:AbortSignal):Promise<AdminTipCapability> {
  const declared=declaredAdminTipCapability(scope);if(!declared.available||!declared.manifest)return declared;
  const manifest=declared.manifest,pin=ADMIN_TIP_RELEASE_PINS.find(pin=>pin.releaseId===manifest.releaseId)!,dataHashes=reviewerCompatibleTipHashes(scope,pin);
  if(!registry.available||!registry.cell||!registry.data||registry.cell.cellOutput.type?.hash()!==manifest.registryTypeHash||!registry.cell.cellOutput.lock.eq(registry.cell.cellOutput.type!)||registry.data.protocolTypeHash!==scope.protocolHash)throw new Error("The reviewed tipping policy registry is not the current exact registry");
  const runtime=getIsolatedRuntime();
  if(runtime?.schema==="ckboost-isolated-testnet-runtime/v6"){
    const deployment=runtime.communityAuthorization;
    if(!deployment)throw new Error("The reviewed QA tipping deployment proof is unavailable.");
    const deploymentScope=tipDeploymentScope(scope);
    const readers=reviewedQaDeploymentReaders(deploymentScope,signal);
    async function readCode(stage: string, read: NonNullable<ReturnType<typeof readers.get>>) {
      try {
        return await read();
      } catch (error) {
        const aborted=error instanceof Error && ["AbortError","TimeoutError","DiscoveryTimeoutError"].includes(error.name);
        logProtocolCheck({flow:"tipping", stage, endpoint:deploymentScope.client.url,
          protocolTx:scope.protocolCell.outPoint.txHash, result:aborted?"unavailable":"error",
          reason:signal?.aborted?"cancelled":aborted?"timeout-or-abort":"proof-failed"});
        throw error;
      }
    }
    const read=readers.get(deployment.transactionHash as ccc.Hex);
    if(!read)throw new Error("The reviewed QA tipping deployment proof is unavailable.");
    const {transaction:communityTransaction}=await readCode("community-deployment", read);
    const names={tippingType:"ckboostTippingType",fundingLock:"ckboostFundingLock",protocolLock:"ckboostProtocolLock"} as const;
    await Promise.all((["tippingType","fundingLock","protocolLock"] as const).map(async name=>{
      const code=runtime.current.testnet[names[name]],type=ccc.Script.from(manifest.scripts[name]);
      const replacement=name==="fundingLock"?runtime.fundingReclaim:undefined;
      if(!code||code.transactionHash!==(replacement??deployment).transactionHash)throw new Error(`The reviewed ${name} deployment outpoint is missing.`);
      const fundingReader=replacement && readers.get(replacement.transactionHash as ccc.Hex);
      if(replacement && !fundingReader)throw new Error("The reviewed QA funding deployment proof is unavailable.");
      const transaction=fundingReader?(await readCode("funding-deployment", fundingReader)).transaction:communityTransaction;
      const outPoint=ccc.OutPoint.from({txHash:code.transactionHash,index:code.index}),index=Number(outPoint.index);
      const output=transaction.outputs[index],data=transaction.outputsData[index];
      if(!output?.type?.eq(type)||!data||ccc.bytesFrom(data).length!==code.contractSize||ccc.hashCkb(data)!==dataHashes[name])throw new Error(`The ${name} executable differs from the reviewed release.`);
      // The confirmed transaction hash binds the bytes to this immutable outpoint.
      const [indexed,live]=await Promise.all([
        readProfilePages(scope,{script:type,scriptType:"type",scriptSearchMode:"exact",withData:false},`admin-tip-capability-outpoint:${scope.protocolHash}:${type.hash()}`,signal),
        withProfileDeadline(()=>scope.client.getCellLiveNoCache(outPoint,false,true),signal),
      ]);
      const cells=indexed.filter(cell=>cell.cellOutput.type?.eq(type));
      if(cells.length!==1||!cells[0].outPoint.eq(outPoint)||!cells[0].cellOutput.eq(output))throw new Error(`The reviewed ${name} executable is missing, ambiguous or changed in the index.`);
      if(!live?.outPoint.eq(outPoint)||!live.cellOutput.eq(output))throw new Error(`The reviewed ${name} executable is no longer live.`);
    }));
    return declared;
  }
  await Promise.all((["tippingType","fundingLock","protocolLock"] as const).map(async name=>{
    const type=ccc.Script.from(manifest.scripts[name]);
    const cells=(await readProfilePages(scope,{script:type,scriptType:"type",scriptSearchMode:"exact",withData:true},`admin-tip-capability:${scope.protocolHash}:${type.hash()}`,signal)).filter(cell=>cell.cellOutput.type?.eq(type));
    if(cells.length!==1||ccc.hashCkb(cells[0].outputData)!==dataHashes[name])throw new Error(`The ${name} executable is missing, ambiguous or differs from the reviewed release`);
    const live=await withProfileDeadline(()=>scope.client.getCellLive(cells[0].outPoint),signal);
    if(!live||!live.outPoint.eq(cells[0].outPoint)||!live.cellOutput.type?.eq(type)||ccc.hashCkb(live.outputData)!==dataHashes[name])throw new Error(`The reviewed ${name} executable is no longer live`);
  }));
  return declared;
}
/** Signed time is an application policy assertion. CKB has no trustless VM
 * wall clock/upper-bound expiry opcode; this does not claim otherwise. */
export async function makeAdminTipExecutionPolicy(scope:ProfileReadScope,registry:AdminRegistrySnapshot,signal?:AbortSignal):Promise<AdminTippingExecutionPolicy|null> {
  const capability=await readAdminTipCapability(scope,registry,signal);if(!capability.available)return null;
  const header=await scope.client.getTipHeader(),now=Date.now(),at=header?Number(header.timestamp):NaN;
  if(!Number.isSafeInteger(at)||Math.abs(now-at)>600_000)throw new Error("The latest Testnet header or local clock is too stale to sign a tip approval");
  const data=decodeAdminRegistry(registry.cell!.outputData);if(data.protocolTypeHash!==scope.protocolHash)throw new Error("Foreign tipping registry");
  return {protocolTypeHash:scope.protocolHash,registryTypeHash:capability.manifest!.registryTypeHash,registryCell:registry.cell!,declaredAtMs:BigInt(Math.max(now,at))};
}
