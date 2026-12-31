import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {readDiscoveryCampaignExact, readDiscoveryProtocol} from "./discovery-cells";
import {readProfilePages, withProfileDeadline, type ProfileReadScope} from "./profile-model";
import {isOverviewAdmin, type AdminCampaignRecord} from "./admin-overview-model";
import {createContributorSigner} from "./contributor-transaction";
import {observeAdminTransactionAttempt} from "./admin-pending-transaction";
import {assertQaRejectionBody, isQaCampaignDecision, readQaDecisionCell} from "./qa-campaign-decision";
import {campaignRejectionFor, decodeAdminRegistry, encodeAdminRegistry, registryCanonical, registryHash, rejectionDecision, rejectionTarget, type AdminCampaignRejection, type AdminRegistryData, type AdminTipSettings, type PendingCampaignRejection} from "./admin-registry-model";
import type {AdminUsersRegistryAdapter, AdminUserVerificationPayload} from "./admin-users-model";
import type {AdminRewardPeriod} from "./admin-rewards-model";
import {rewardPeriodPools} from "./reward-period-pools";
import {assertVerificationSuccessor, logVerification, PROTOCOL_CHANGED, sameCellVersion, verificationClient} from "./admin-verification-protocol";

const MISSING = "This protocol's Admin registry has not been deployed. Manual verification, reward periods and independent tip settings await the final reviewed QA upgrade batch.";
export interface AdminRegistryPin {
  schema: "ckboost-admin-registry-deployment/v1"; network: "testnet"; protocolTypeHash: ccc.Hex;
  typeScript: ccc.ScriptLike; codeTypeScript: ccc.ScriptLike; codeDataHash: ccc.Hex;
}
const point = (cell: ccc.Cell) => `${cell.outPoint.txHash}:${cell.outPoint.index}`;
function pinFor(scope: ProfileReadScope): AdminRegistryPin | null {
  const raw = process.env.NEXT_PUBLIC_CKBOOST_ADMIN_REGISTRY;
  if (!raw) return null;
  if (raw.length > 8192) throw new Error("Invalid Admin registry deployment manifest.");
  const runtime = getIsolatedRuntime();
  if (!runtime || scope.network !== "testnet" || runtime.protocol.typeHash !== scope.protocolHash) throw new Error("Admin registry operations are limited to the explicit isolated QA protocol.");
  const pin = JSON.parse(raw) as AdminRegistryPin;
  const script = ccc.Script.from(pin.typeScript), code = ccc.Script.from(pin.codeTypeScript), args = ccc.bytesFrom(script.args);
  if (pin.schema !== "ckboost-admin-registry-deployment/v1" || pin.network !== scope.network || registryHash(pin.protocolTypeHash) !== scope.protocolHash || script.hashType !== "type" || script.codeHash !== code.hash() || args.length !== 64 || ccc.hexFrom(args.slice(32)) !== scope.protocolHash || code.codeHash !== "0x00000000000000000000000000000000000000000000000000545950455f4944" || code.hashType !== "type" || ccc.bytesFrom(code.args).length !== 32) throw new Error("Admin registry identity does not match this QA protocol.");
  registryHash(pin.codeDataHash); return pin;
}
export interface AdminRegistrySnapshot {
  available: boolean; unavailableReason: string | null; cell: ccc.Cell | null; data: AdminRegistryData | null; transactionHash: ccc.Hex | null;
}
/** Search by the complete manifest-pinned type; bytecode/prefix matches never
 * select an attestation registry. Missing capability cannot become empty data. */
export async function readProtocolAdminRegistry(scope: ProfileReadScope, signal?: AbortSignal): Promise<AdminRegistrySnapshot> {
  if (scope.protocolCell.cellOutput.type?.hash() !== scope.protocolHash || ccc.hexFrom(ProtocolData.encode(scope.protocol)) !== scope.protocolCell.outputData) throw new Error("The protocol registry read scope does not match its canonical current cell.");
  const pin = pinFor(scope); if (!pin) return {available:false,unavailableReason:MISSING,cell:null,data:null,transactionHash:null};
  const script = ccc.Script.from(pin.typeScript), codeType = ccc.Script.from(pin.codeTypeScript);
  // Both identities are fixed by the same reviewed manifest. Check the code
  // and registry together before accepting either as current policy.
  const [codeRows,registryRows] = await Promise.all([
    readProfilePages(scope,{script:codeType,scriptType:"type",scriptSearchMode:"exact",withData:true},`admin-registry-code:${codeType.hash()}`,signal),
    readProfilePages(scope,{script,scriptType:"type",scriptSearchMode:"exact",withData:true},`admin-registry:${scope.protocolHash}:${script.hash()}`,signal),
  ]);
  const codeCells = codeRows.filter(cell => cell.cellOutput.type?.eq(codeType));
  if (codeCells.length !== 1 || ccc.hashCkb(codeCells[0].outputData) !== pin.codeDataHash) throw new Error("The registry executable does not match its reviewed deployment manifest.");
  const cells = registryRows.filter(cell => cell.cellOutput.type?.eq(script));
  if (cells.length !== 1) throw new Error(cells.length ? "The Admin registry is ambiguous." : "The pinned Admin registry is unavailable. No shared registry fallback is allowed.");
  const cell = cells[0];
  if (!cell.cellOutput.lock.eq(script)) throw new Error("The Admin registry has an unexpected authorization lock.");
  const matches = (actual:ccc.Cell|undefined,indexed:ccc.Cell) => Boolean(actual&&actual.outPoint.eq(indexed.outPoint)&&actual.cellOutput.capacity===indexed.cellOutput.capacity&&actual.cellOutput.lock.eq(indexed.cellOutput.lock)&&actual.cellOutput.type?.eq(indexed.cellOutput.type!)&&actual.outputData===indexed.outputData);
  const [live,liveCode] = await Promise.all([cell,codeCells[0]].map(indexed=>withProfileDeadline(()=>scope.client.getCellLive(indexed.outPoint,true),signal)));
  if (!matches(live,cell) || !matches(liveCode,codeCells[0])) throw new Error("The reviewed registry state or executable is no longer live. Reload current policy.");
  const data = decodeAdminRegistry(cell.outputData);
  if (data.protocolTypeHash !== scope.protocolHash) throw new Error("The Admin registry belongs to another protocol.");
  return {available:true,unavailableReason:null,cell,data,transactionHash:cell.outPoint.txHash};
}
/** Administrative consumers keep their role boundary. The public reader above
 * proves identities only; reading on-chain policy never grants an Admin role. */
export async function readAdminRegistry(scope: ProfileReadScope, signal?: AbortSignal): Promise<AdminRegistrySnapshot> {
  if (!isOverviewAdmin(scope)) throw new Error("Only current platform administrators can read the Admin registry.");
  return readProtocolAdminRegistry(scope,signal);
}
async function freshAdmin(scope: ProfileReadScope, signer: ccc.Signer, check: () => Promise<void>) {
  await check();
  const signerClient = signer.client;
  const actual = await signer.getRecommendedAddressObj();
  if (actual.script.hash() !== scope.lockHash || signer.client.addressPrefix !== (scope.network === "testnet" ? "ckt" : "ckb")) throw new Error("The Admin wallet or network changed.");
  const cell = await withProfileDeadline(signal => readDiscoveryProtocol(scope.client,scope.protocolCell.cellOutput.type!,signal));
  const data = ProtocolData.decode(cell.outputData);
  if (cell.cellOutput.type?.hash() !== scope.protocolHash || ccc.hexFrom(ProtocolData.encode(data)) !== cell.outputData || !data.protocol_config.admin_lock_hash_vec.some(value => ccc.hexFrom(value) === scope.lockHash)) throw new Error("This wallet is no longer an administrator in the selected protocol.");
  await check();
  const latest = await signer.getRecommendedAddressObj();
  if (signer.client !== signerClient || latest.script.hash() !== scope.lockHash || signer.client.addressPrefix !== (scope.network === "testnet" ? "ckt" : "ckb")) throw new Error("The Admin wallet or network changed.");
  return {...scope,protocolCell:cell,protocol:data};
}
type PendingRegistryWrite = {schema:"ckboost-admin-registry-pending/v1";transactionHash:ccc.Hex;resultHash:ccc.Hex;actionHash:ccc.Hex;rejectionTarget?:ccc.Hex;settingsTarget?:ccc.Hex};
const receiptKey = (scope:ProfileReadScope,script:ccc.Script) => `ckboost:admin-registry-pending:${scope.network}:${scope.protocolHash}:${script.hash()}:${scope.lockHash}`;
// A scope-bound hint permits recovery before the node has indexed the body.
// Neither the settings nor any signer details are copied to storage.
const settingsTarget = (key:string,saved:PendingRegistryWrite) => ccc.hashCkb(ccc.bytesFrom(registryCanonical(["tip-settings",key,saved.transactionHash,saved.actionHash,saved.resultHash]),"utf8"));
const settingsActionHash = (settings:AdminTipSettings) => ccc.hashCkb(ccc.bytesFrom(registryCanonical({kind:"tip-settings",settings}),"utf8"));
const busy = new Set<string>();
const pendingInMemory = new Map<string,PendingRegistryWrite>();
function parsePending(raw: string): PendingRegistryWrite {
  if (raw.length > 2048) throw new Error("Invalid saved registry transaction. Inspect it before resubmitting.");
  const value = JSON.parse(raw) as PendingRegistryWrite;
  if (value.schema !== "ckboost-admin-registry-pending/v1") throw new Error("Unsupported saved registry transaction.");
  if (value.rejectionTarget!==undefined) registryHash(value.rejectionTarget);
  if (value.settingsTarget!==undefined) {
    registryHash(value.settingsTarget);
    if (value.rejectionTarget!==undefined) throw new Error("The registry receipt has conflicting actions. Inspect it before resubmitting.");
  }
  registryHash(value.transactionHash); registryHash(value.resultHash); registryHash(value.actionHash); return value;
}
const samePending = (a: PendingRegistryWrite, b: PendingRegistryWrite) => a.schema === b.schema && a.transactionHash === b.transactionHash && a.resultHash === b.resultHash && a.actionHash === b.actionHash && a.rejectionTarget===b.rejectionTarget && a.settingsTarget===b.settingsTarget;
function readPending(key: string, remember=true): PendingRegistryWrite | null {
  const memory = pendingInMemory.get(key), raw = typeof localStorage === "undefined" ? null : localStorage.getItem(key);
  const stored = raw ? parsePending(raw) : null;
  if (memory && stored && !samePending(memory,stored)) throw new Error("Conflicting registry receipts exist. Inspect them before signing or clearing either update.");
  const value = memory ?? stored;
  if (value?.settingsTarget && settingsTarget(key,value)!==value.settingsTarget) throw new Error("The saved tip settings receipt changed or belongs to a different wallet or protocol.");
  if (value && remember) pendingInMemory.set(key,value);
  return value;
}
// Decode only the exact attempted transaction. A pending body identifies a
// possible check, never a successful review. Confirmation still verifies the
// canonical block, live registry and complete original action hash.
async function savedRegistryBody(scope:ProfileReadScope, script:ccc.Script, saved:PendingRegistryWrite, signal?:AbortSignal) {
  const response = await withProfileDeadline(()=>scope.client.getTransactionNoCache(saved.transactionHash),signal,5000);
  const tx = response?.transaction ? ccc.Transaction.fromBytes(response.transaction.toBytes()) : null;
  const output = tx?.outputs[0], encoded = tx?.outputsData[0];
  if (!tx || tx.hash()!==saved.transactionHash || !output?.type?.eq(script) || !output.lock.eq(script) ||
      !encoded || ccc.hashCkb(encoded)!==saved.resultHash) return;
  const data = decodeAdminRegistry(encoded);
  if (data.protocolTypeHash!==scope.protocolHash) return;
  return {data,tx};
}
async function savedRejection(scope:ProfileReadScope, script:ccc.Script, saved:PendingRegistryWrite, signal?:AbortSignal) {
  const body=await savedRegistryBody(scope,script,saved,signal);
  if (!body) return;
  const {data,tx}=body;
  return data.campaignRejections?.find(decision=>decision.adminLockHash===scope.lockHash &&
    tx.cellDeps.some(dep=>dep.depType==="code" && dep.outPoint.eq(decision.outPoint)) &&
    ccc.hashCkb(ccc.bytesFrom(registryCanonical({kind:"campaign-rejection",decision}),"utf8"))===saved.actionHash);
}
export async function readPendingCampaignRejection(scope:ProfileReadScope, signal?:AbortSignal):Promise<PendingCampaignRejection|undefined> {
  if (scope.network!=="testnet" || !isOverviewAdmin(scope)) return;
  const pin = pinFor(scope);
  if (!pin) return;
  const script=ccc.Script.from(pin.typeScript), key=receiptKey(scope,script);
  // Peeking at the shared receipt must not retain an unrelated write from a
  // different tab, or break the queue when storage is disabled. A confirmation
  // always reopens the key with the strict conflict checks in readPending.
  let saved=pendingInMemory.get(key);
  if (!saved) {
    try {
      const raw=typeof localStorage==="undefined"?null:localStorage.getItem(key);
      if (raw) saved=parsePending(raw);
    } catch {return;}
  }
  if (!saved || saved.settingsTarget) return;
  if (saved.rejectionTarget) return {target:saved.rejectionTarget,transactionHash:saved.transactionHash};
  // Legacy receipts and unrelated registry actions have no target. Only
  // associate one if the original body identifies a specific rejection.
  const decision=await savedRejection(scope,script,saved,signal).catch(()=>undefined);
  if (decision) return {target:rejectionTarget(decision),transactionHash:saved.transactionHash};
}
export async function readPendingAdminTipSettings(scope:ProfileReadScope, signal?:AbortSignal):Promise<ccc.Hex|null> {
  if (scope.network!=="testnet" || !isOverviewAdmin(scope)) return null;
  const pin=pinFor(scope);
  if (!pin) return null;
  const script=ccc.Script.from(pin.typeScript), key=receiptKey(scope,script);
  const saved=readPending(key,false);
  if (!saved || saved.rejectionTarget) return null;
  if (saved.settingsTarget) return saved.transactionHash;
  // Legacy registry writes share this key. Never treat another action as
  // settings just because every registry output also contains a policy.
  const body=await savedRegistryBody(scope,script,saved,signal);
  if (!body) throw new Error("The saved registry transaction cannot yet be identified. Reload its receipt before editing tip settings.");
  return settingsActionHash(body.data.tipping)===saved.actionHash?saved.transactionHash:null;
}
function clearPending(key: string, saved: PendingRegistryWrite) {
  const current = readPending(key,false);
  if (!current || !samePending(current,saved)) throw new Error("The registry receipt changed during confirmation. Nothing was cleared or submitted.");
  pendingInMemory.set(key,saved);
  // No asynchronous boundary between the storage identity check and removal.
  // Keep the memory copy if removal fails or a conflicting receipt appears.
  if (typeof localStorage !== "undefined") {
    const raw = localStorage.getItem(key);
    if (raw && !samePending(parsePending(raw),saved)) throw new Error("The stored registry receipt changed. Nothing was cleared or submitted.");
    localStorage.removeItem(key);
    if (localStorage.getItem(key) !== null) throw new Error("The confirmed registry receipt could not be cleared. Nothing new was submitted.");
  }
  pendingInMemory.delete(key);
}
// Compare published settings separately from receipt identity. A fresh form
// generates a new id, but only an exact action hash can confirm a saved write.
function equivalentPeriod(periods: AdminRewardPeriod[], requested: AdminRewardPeriod) {
  const settings=(period: AdminRewardPeriod)=>{
    const {asset, totalAmount, tiers, additionalPools, ...schedule}=period;
    if (!additionalPools) return registryCanonical({...period,id:""});
    // Reordering the same asset allocations does not create another period.
    const pools=[{asset,totalAmount,tiers},...additionalPools].map(registryCanonical).sort();
    return registryCanonical({...schedule,id:"",pools});
  };
  const requestedSettings=settings(requested);
  return periods.find(period => settings(period)===requestedSettings);
}
function existingPeriodMessage(id: string) {
  return `A reward period with these settings already exists. View the existing period (${id}) in Rewards & Recognition → Leaderboard. No new period was submitted.`;
}
export class AdminRegistryPreviousUpdateConfirmedError extends Error {
  readonly newChangeNotSubmitted = true;
  constructor(readonly transactionHash: ccc.Hex, readonly existingPeriodId?: string) {
    super(existingPeriodId
      ? existingPeriodMessage(existingPeriodId)
      : `The previous registry update is confirmed: ${transactionHash}. This new change was not submitted. Review the current registry and reward periods, then explicitly submit again only if this is a distinct change.`);
    this.name = "AdminRegistryPreviousUpdateConfirmedError";
  }
}
const REGISTRY_CONFIRMATIONS = 6;
async function confirmRegistryWrite(scope: ProfileReadScope, signer: ccc.Signer, saved: PendingRegistryWrite, script: ccc.Script, check: () => Promise<void>, verifiesAction?: (data: AdminRegistryData) => boolean, awaitConfirmation = false, verifyBody?: (tx:ccc.Transaction,data:AdminRegistryData)=>Promise<void>) {
  await freshAdmin(scope,signer,check);
  // A just-submitted transaction normally starts pending. Preserve the usual
  // six-confirmation wait before reading its final committed body. Resolving a
  // different old action is a quick read-only probe, never a new send or wait.
  if (awaitConfirmation) {
    const confirmed = await signer.client.waitTransaction(saved.transactionHash,REGISTRY_CONFIRMATIONS,300_000,2000);
    if (!confirmed) throw new Error(`Registry update awaiting confirmation: ${saved.transactionHash}. Retry confirmation before signing again.`);
    await check();
  }
  const response = await withProfileDeadline(() => scope.client.getTransactionNoCache(saved.transactionHash));
  const tx = response?.transaction ? ccc.Transaction.fromBytes(response.transaction.toBytes()) : null;
  const output = tx?.outputs[0], encoded = tx?.outputsData[0];
  if (!response || response.status !== "committed" || response.blockNumber == null || !tx || tx.hash() !== saved.transactionHash || !output?.type?.eq(script) || !output.lock.eq(script) || tx.outputs.filter(value => value.type?.eq(script)).length !== 1 || !encoded || ccc.hashCkb(encoded) !== saved.resultHash) throw new Error("The registry update is not yet independently confirmed and indexed. Retry confirmation before submitting a new change.");
  const committed = decodeAdminRegistry(encoded);
  if (committed.protocolTypeHash !== scope.protocolHash) throw new Error("The confirmed registry update belongs to another protocol.");
  // Reloaded forms may refer to a different action and skip waitTransaction.
  // Never clear a receipt on the strength of a committed status alone.
  const height = response.blockNumber;
  const [header, tip] = await withProfileDeadline(() => Promise.all([
    scope.client.getHeaderByNumberNoCache(height), scope.client.getTipHeader(),
  ]));
  if (!response.blockHash || !header || header.number !== height || header.hash !== response.blockHash) {
    throw new Error("The registry transaction is not in the canonical block. Keep its receipt and check again.");
  }
  // Match CCC waitTransaction on this same registry path, including after reload.
  if (!tip || tip.number - height < BigInt(REGISTRY_CONFIRMATIONS)) {
    throw new Error("The registry update is awaiting six confirmations. Keep its receipt and check again.");
  }
  const fresh = await freshAdmin(scope,signer,check), current = await withProfileDeadline(signal => readAdminRegistry(fresh,signal));
  if (!current.available || !current.cell?.cellOutput.type?.eq(script) || !current.cell.cellOutput.lock.eq(script) || !current.data || current.data.protocolTypeHash !== scope.protocolHash || BigInt(current.data.revision) < BigInt(committed.revision) || current.data.revision === committed.revision && (current.cell.outPoint.txHash !== saved.transactionHash || current.cell.outPoint.index !== 0n || ccc.hashCkb(current.cell.outputData) !== saved.resultHash)) throw new Error("The confirmed registry update has no verified current state or legitimate successor. Retry confirmation.");
  if (verifiesAction && (!verifiesAction(committed) || !verifiesAction(current.data))) throw new Error("The committed or current registry does not contain the requested change. Review current evidence before submitting again.");
  await verifyBody?.(tx,committed);
  // A stable Signer object may have changed accounts during the transaction or
  // current-state reads. Such a read must never clear the previous Admin's key.
  await freshAdmin(scope,signer,check);
  await check();
  return current.data;
}
type RegistryAction = AdminUserVerificationPayload
  | {kind: "campaign-rejection"; decision: AdminCampaignRejection}
  | {kind: "reward-period"; period: AdminRewardPeriod}
  | {kind: "tip-settings"; settings: AdminTipSettings};
type PeriodWriteOptions = {
  onStage?: (stage: "wallet" | "submitting" | "confirming") => void;
  onPending?: (hash: ccc.Hex) => void;
  /** Fail closed if a receipt is missing, replaced, or belongs to another action. */
  confirmOnly?: ccc.Hex;
};

function registryScope(scope:ProfileReadScope,signer:ccc.Signer,isCurrent:()=>Promise<void>) {
  const pin = pinFor(scope); if (!pin) throw new Error(MISSING);
  const script = ccc.Script.from(pin.typeScript), key = receiptKey(scope,script);
  const signerClient = signer.client, readClient = scope.client, protocolHash = scope.protocolHash, lockHash = scope.lockHash;
  const checkCurrent = async () => {
    await isCurrent();
    const currentPin = pinFor(scope);
    if (signer.client !== signerClient || scope.client !== readClient || scope.protocolHash !== protocolHash || scope.lockHash !== lockHash || !currentPin || !ccc.Script.from(currentPin.typeScript).eq(script) || !ccc.Script.from(currentPin.codeTypeScript).eq(pin.codeTypeScript) || currentPin.codeDataHash !== pin.codeDataHash) throw new Error("The wallet, protocol or registry scope changed. Nothing was cleared or submitted.");
  };
  return {pin,script,key,checkCurrent};
}

/** Recovery is a read path. It cannot fall through to a wallet write even
 * when storage is empty, the hash changed, or another Admin updated policy. */
export async function checkAdminTipSettings(scope:ProfileReadScope,signer:ccc.Signer,hash:ccc.Hex,isCurrent:()=>Promise<void>) {
  const {script,key,checkCurrent}=registryScope(scope,signer,isCurrent);
  if (busy.has(key)) throw new Error("An Admin registry update is already in progress.");
  busy.add(key);
  try {
    const saved=readPending(key,false);
    if (!saved || saved.transactionHash!==hash || saved.rejectionTarget) throw new Error("The original tip settings receipt is missing or changed. Reload the receipt before checking again.");
    await confirmRegistryWrite(scope,signer,saved,script,checkCurrent,
      data=>settingsActionHash(data.tipping)===saved.actionHash,false,
      async(tx,committed)=>withProfileDeadline(async()=>{
        // The local hint is not authority. Prove the actor and that the
        // original registry update changed only tipping and its revision.
        const {assertActorNetCapacitySpend}=await import("ssri-ckboost");
        await assertActorNetCapacitySpend(signer,tx,scope.lockHash);
        const point=tx.inputs[0]?.previousOutput;
        const previous=point&&await scope.client.getCell(point);
        if (!previous?.outPoint.eq(point) || !previous.cellOutput.lock.eq(script) || !previous.cellOutput.type?.eq(script)) throw new Error("The original tip settings registry input could not be verified.");
        const before=decodeAdminRegistry(previous.outputData);
        const expected={...before,revision:(BigInt(before.revision)+1n).toString(),tipping:committed.tipping};
        if (registryCanonical(before.tipping)===registryCanonical(committed.tipping) || encodeAdminRegistry(expected)!==tx.outputsData[0]) throw new Error("The original registry transaction does not match a tip settings change.");
      }));
    clearPending(key,saved);
    return {transactionHash:saved.transactionHash};
  } finally {busy.delete(key);}
}

/** Protocol/user/campaign cells are dependencies, never funding inputs.
 * A QA rejection also rolls the shared decision cell forward unchanged. */
async function saveRegistry(scope: ProfileReadScope, signer: ccc.Signer, action: RegistryAction, update: (data: AdminRegistryData, fresh: ProfileReadScope) => Promise<void> | void, isCurrent: () => Promise<void>, verifiesAction: (data: AdminRegistryData) => boolean, validateTarget?: (fresh: ProfileReadScope) => Promise<void>, options?: PeriodWriteOptions): Promise<{transactionHash:string}> {
  const {pin,script,key,checkCurrent}=registryScope(scope,signer,isCurrent);
  if (busy.has(key)) throw new Error("An Admin registry update is already in progress."); busy.add(key);
  const verification = "schema" in action && action.schema === "ckboost-admin-user-verification/v1";
  let stage = "registry", version: ccc.Cell | undefined;
  try {
    const actionHash = ccc.hashCkb(ccc.bytesFrom(registryCanonical(action),"utf8"));
    const tipSettings="kind" in action && action.kind==="tip-settings";
    let saved = readPending(key,false);
    if (saved && (saved.settingsTarget || tipSettings)) {
      const savedSettings=saved.settingsTarget || (!saved.rejectionTarget && saved.actionHash===actionHash);
      if (tipSettings && savedSettings) options?.onPending?.(saved.transactionHash);
      throw new Error(savedSettings
        ? "Check the saved transaction in Tip settings before submitting a new change."
        : "A different registry transaction is pending. Check its confirmation before editing tip settings.");
    }
    if (saved) pendingInMemory.set(key,saved);
    if (options?.confirmOnly !== undefined &&
        (!saved || saved.transactionHash !== options.confirmOnly || saved.actionHash !== actionHash)) {
      const label = "kind" in action && action.kind === "campaign-rejection" ? "campaign rejection" : "reward period";
      throw new Error(`The original ${label} receipt is missing or changed. No transaction was signed or sent.`);
    }
    // Keep registryScope's guard bound to the original wallet, client and
    // deployment even when a direct adapter call needs its own pinned reader.
    const reader = verification ? await verificationClient(scope.client) : scope.client;
    const preview = verification && reader === scope.client ? scope.protocolCell : undefined;
    if (reader !== scope.client) scope = {...scope, client:reader};
    if (saved) {
      stage = "confirmation";
      const sameAction = saved.actionHash === actionHash;
      if (sameAction) options?.onPending?.(saved.transactionHash);
      options?.onStage?.("confirming");
      const current = await confirmRegistryWrite(scope,signer,saved,script,checkCurrent,sameAction ? verifiesAction : undefined,sameAction);
      clearPending(key,saved);
      if (sameAction) return {transactionHash:saved.transactionHash};
      // A refreshed period form may have a new random id/action hash for an
      // already published period. Resolving one receipt never authorizes a
      // second signature in this click, even when the next action is different.
      const existing = "kind" in action && action.kind === "reward-period"
        ? equivalentPeriod(current.periods, action.period) : undefined;
      throw new AdminRegistryPreviousUpdateConfirmedError(saved.transactionHash, existing?.id);
    }
    let retry: {protocol: ccc.Cell; registry?: ccc.Cell} | undefined;
    for (let attempt = 1; attempt <= 2; attempt++) {
      stage = "prepare-protocol";
      const fresh = await freshAdmin(scope,signer,checkCurrent);
      version = fresh.protocolCell;
      if (verification) logVerification(scope.client, stage, "ok", version, attempt);
      if (retry && !sameCellVersion(retry.protocol, version)) throw new Error(PROTOCOL_CHANGED);
      if (!retry && preview && !sameCellVersion(preview, version)) {
        await assertVerificationSuccessor(scope.client, preview, version);
        retry = {protocol:version};
        continue;
      }
      stage = "prepare-registry";
      const previous = await withProfileDeadline(signal => readAdminRegistry(fresh,signal));
      if (!previous.cell || !previous.data) throw new Error(MISSING);
      if (retry?.registry && !sameCellVersion(retry.registry, previous.cell)) throw new Error("The registry changed during preview. Reload before signing.");
      stage = "prepare-user";
      const next = decodeAdminRegistry(encodeAdminRegistry(previous.data)); await update(next,fresh); next.revision = (BigInt(next.revision)+1n).toString();
      stage = "registry-code";
      const encoded = encodeAdminRegistry(next);
      const codeType = ccc.Script.from(pin.codeTypeScript);
      const codeCells = (await readProfilePages(fresh,{script:codeType,scriptType:"type",scriptSearchMode:"exact",withData:true},`admin-registry-code:${codeType.hash()}`)).filter(cell => cell.cellOutput.type?.eq(codeType));
      if (codeCells.length !== 1 || ccc.hashCkb(codeCells[0].outputData) !== pin.codeDataHash) throw new Error("The registry executable does not match its reviewed deployment manifest.");
      const output = ccc.CellOutput.from({lock:script,type:script},encoded); if (output.capacity < previous.cell.cellOutput.capacity) output.capacity = previous.cell.cellOutput.capacity;
      const registry = previous.cell;
      const tx = ccc.Transaction.from({inputs:[{previousOutput:registry.outPoint}],outputs:[output],outputsData:[encoded],cellDeps:[{outPoint:codeCells[0].outPoint,depType:"code"},{outPoint:fresh.protocolCell.outPoint,depType:"code"}]});
      const target = "kind" in action && action.kind === "campaign-rejection" ? ccc.OutPoint.from(action.decision.outPoint) : null;
      if (target) tx.addCellDeps({outPoint:target, depType:"code"});
      // Approval references this same outpoint. Replacing it invalidates a
      // concurrent approval even when the two administrators use different wallets.
      const decision = target && isQaCampaignDecision(fresh) ? await readQaDecisionCell(fresh, registry.outPoint) : undefined;
      if (decision) {
        tx.addInput(decision);
        tx.addOutput(decision.cellOutput, decision.outputData);
      }
      const validateRejection = decision && target
        ? (body:ccc.Transaction) => assertQaRejectionBody(body, fresh, registry, decision, output, encoded, target) : undefined;
      const initialPoint = point(registry), initialData = ccc.hashCkb(registry.outputData);
      const protectReceipt = verification || tipSettings || Boolean(decision);
      const check = async (current?: ProfileReadScope) => {
        current ??= await freshAdmin(scope,signer,checkCurrent);
        if (!sameCellVersion(current.protocolCell, fresh.protocolCell)) {
          if (verification) logVerification(scope.client, stage, "conflict", current.protocolCell);
          throw new Error(PROTOCOL_CHANGED);
        }
        const [live, currentDecision] = await Promise.all([
          scope.client.getCellLive(registry.outPoint),
          decision && readQaDecisionCell(current, registry.outPoint),
          validateTarget?.(current),
        ]);
        if (!live || point(live) !== initialPoint || ccc.hashCkb(live.outputData) !== initialData || !live.cellOutput.type?.eq(script)) throw new Error("The registry changed during preview. Reload before signing.");
        if (decision && (!currentDecision?.outPoint.eq(decision.outPoint) || !currentDecision.cellOutput.eq(decision.cellOutput) || currentDecision.outputData !== decision.outputData))
          throw new Error("The QA campaign decision changed. Reload before rejecting.");
        if (protectReceipt && !saved && readPending(key,false)) throw new Error("A registry receipt appeared. Reload it before signing.");
      };
      const {guardPrivilegedActorSigner,assertActorNetCapacitySpend} = await import("ssri-ckboost");
      const {sendTransactionWithFeeRetry} = await import("@/lib/ckb/transaction-wrapper");
      const expectedResultHash = ccc.hashCkb(encoded);
      const remember = (transactionHash:ccc.Hex):PendingRegistryWrite => {
        if (saved && saved.transactionHash !== transactionHash) throw new Error(`A registry transaction was already submitted or attempted: ${saved.transactionHash}. Confirm it before signing another body.`);
        // Do not overwrite another tab's receipt between the last check,
        // submission and a delayed acknowledgement of the same transaction.
        if (protectReceipt && saved) return saved;
        if (protectReceipt && readPending(key,false)) throw new Error("A registry receipt appeared. Reload it before submitting a new change.");
        const firstAttempt = !saved;
        saved = {schema:"ckboost-admin-registry-pending/v1",transactionHash,resultHash:expectedResultHash,actionHash};
        if ("kind" in action && action.kind==="campaign-rejection") saved.rejectionTarget=rejectionTarget(action.decision);
        if (tipSettings) saved.settingsTarget=settingsTarget(key,saved);
        pendingInMemory.set(key,saved);
        // Browser storage can be unavailable; retain the active session's exact
        // attempt even then. A receipt alone never passes the checks below.
        try {if (typeof localStorage !== "undefined") localStorage.setItem(key,JSON.stringify(saved));} catch {/* In-memory receipt prevents another send in this session. */}
        if (firstAttempt) options?.onPending?.(transactionHash);
        return saved;
      };
      let reviewedBody: ccc.Hex | undefined;
      const observed = observeAdminTransactionAttempt(signer,async actual => {
        stage = "submission";
        options?.onStage?.("submitting");
        await check(); await assertActorNetCapacitySpend(signer,actual,scope.lockHash);
        if (validateRejection) {
          if (actual.hash() !== reviewedBody) throw Error("The QA rejection changed after wallet review.");
          await validateRejection(actual);
          const cycles = await withProfileDeadline(() => signer.client.estimateCycles(actual.clone()), undefined, 20_000,
            "Checking the signed QA rejection timed out. Nothing was broadcast.");
          if (!(cycles > 0n)) throw new Error("The signed QA rejection failed validation. Nothing was broadcast.");
          await check();
        }
        if (target && (![target, fresh.protocolCell.outPoint].every(point => actual.cellDeps.some(dep => dep.depType === "code" && dep.outPoint.eq(point))) ||
            actual.inputs.some(input => input.previousOutput.eq(target) || input.previousOutput.eq(fresh.protocolCell.outPoint)))) {
          throw new Error("The campaign or protocol dependency changed before submission.");
        }
        if (!actual.outputs[0]?.type?.eq(script) || !actual.outputs[0].lock.eq(script) || ccc.hashCkb(actual.outputsData[0]) !== expectedResultHash) throw new Error("The registry transaction changed before submission. Rebuild it before signing.");
        // The wallet can change during the async target and capacity checks.
        // Reject it before recording a send attempt or forwarding signed bytes.
        if (verification) await checkCurrent();
        remember(actual.hash());
      }, () => options?.onStage?.("wallet"));
      stage = "before-wallet";
      const current = await freshAdmin(scope,signer,checkCurrent);
      // Only a first-attempt change before wallet review can rebuild all
      // dependencies. Discard this unsigned body and recheck the target.
      if (verification && !retry && !sameCellVersion(current.protocolCell, fresh.protocolCell)) {
        await assertVerificationSuccessor(scope.client, fresh.protocolCell, current.protocolCell);
        retry = {protocol:current.protocolCell, registry};
        continue;
      }
      await check(current);
      if (verification) logVerification(scope.client, stage, "ok", current.protocolCell, attempt);
      stage = "wallet";
      const guarded = guardPrivilegedActorSigner(createContributorSigner(observed,check,() => {}),scope.lockHash);
      // The registry size and fee are known only after CCC completes funding.
      // Check the final body before the wallet and again at submission.
      const checked = validateRejection ? new Proxy(guarded, {get(wallet,key) {
        if (key === "sendTransaction") return async (...args: Parameters<ccc.Signer["sendTransaction"]>) => {
          const actual = ccc.Transaction.fromBytes(ccc.Transaction.from(args[0]).toBytes());
          await validateRejection(actual);
          reviewedBody = actual.hash();
          args[0] = actual;
          return wallet.sendTransaction(...args);
        };
        const value = Reflect.get(wallet,key,wallet);
        return typeof value === "function" ? value.bind(wallet) : value;
      }}) : guarded;
      // Do not share the reviewed registry/decision objects with wallet preparation.
      const transactionHash = await sendTransactionWithFeeRetry(checked,decision ? tx.clone() : tx,{
        preserveOutputCapacityIndices:new Set(decision ? [0,1] : [0]), allowFeeRetry:false,
      });
      saved = remember(transactionHash);
      break;
    }
    if (!saved) throw new Error("The registry transaction receipt is unavailable. Inspect the attempted update before signing again.");
    stage = "confirmation";
    options?.onStage?.("confirming");
    await confirmRegistryWrite(scope,signer,saved,script,checkCurrent,verifiesAction,true);
    clearPending(key,saved);
    return {transactionHash:saved.transactionHash};
  } catch (error) {
    if (verification) logVerification(scope.client, stage, "error", version);
    const attempted = pendingInMemory.get(key);
    if (attempted) throw new Error(`${error instanceof Error ? error.message : "Registry update could not be verified."} Pending transaction: ${attempted.transactionHash}. Retry confirmation before signing again.`);
    throw error;
  } finally {busy.delete(key);}
}
/** The unapproved protocol and exact campaign version are read-only deps.
 * A concurrent approval or campaign edit invalidates the signed rejection. */
export async function saveAdminCampaignRejection(
  scope: ProfileReadScope, signer: ccc.Signer, record: AdminCampaignRecord, reason: string,
  isCurrent: () => Promise<void>, options?: PeriodWriteOptions,
) {
  const pin=pinFor(scope);
  if (!pin || !isOverviewAdmin(scope) || !record.cell.cellOutput.type)
    throw new Error("Campaign rejection requires the isolated QA registry and a current administrator.");
  const decision=rejectionDecision(record,scope.lockHash,reason);
  if (options?.confirmOnly!==undefined && !decision.reason) {
    await isCurrent();
    const script=ccc.Script.from(pin.typeScript), saved=readPending(receiptKey(scope,script));
    if (!saved || saved.transactionHash!==options.confirmOnly ||
        (saved.rejectionTarget && saved.rejectionTarget!==rejectionTarget(decision)))
      throw new Error("The original campaign rejection receipt is missing or changed. No transaction was signed or sent.");
    options={...options,confirmOnly:saved.transactionHash};
    const original=await savedRejection(scope,script,saved);
    if (!original || !campaignRejectionFor([original],record))
      throw new Error("The saved rejection could not be verified yet. Keep the receipt and check again.");
    await isCurrent();
    decision.reason=original.reason;
  }
  const verifyTarget = async (fresh: ProfileReadScope) => {
    const {adminCampaignRows} = await import("./admin-campaigns-model");
    const cell = await withProfileDeadline(signal => readDiscoveryCampaignExact(fresh.client, {
      protocolTypeHash:fresh.protocolHash, campaignCodeHash:ccc.hexFrom(fresh.protocol.protocol_config.script_code_hashes.ckb_boost_campaign_type_code_hash),
    }, record.id, signal));
    if (!cell || !campaignRejectionFor([decision], {id:record.id, cell}) || !cell.cellOutput.lock.eq(record.cell.cellOutput.lock))
      throw new Error("The campaign changed after review. Reload before rejecting.");
    const row = adminCampaignRows(fresh, [{...record,cell}])[0];
    if (!row.ownerLockHash || row.status !== "under-review") throw new Error("Only a verified campaign still under review can be rejected.");
  };
  return saveRegistry(scope, signer, {kind:"campaign-rejection", decision}, async (data, fresh) => {
    await verifyTarget(fresh);
    if (campaignRejectionFor(data.campaignRejections, record)) throw new Error("This campaign version was already rejected.");
    data.campaignRejections = [...(data.campaignRejections ?? []).filter(entry => entry.campaignId !== record.id), decision];
  }, isCurrent, data => data.campaignRejections?.some(entry => registryCanonical(entry) === registryCanonical(decision)) ?? false, verifyTarget, options);
}

export const adminUsersRegistryAdapter: AdminUsersRegistryAdapter = {
  async read(scope,signal) {
    const result = await readAdminRegistry(scope,signal);
    // This transaction contains the current attestation state. It is not proof
    // that every entry was originally created in this same transaction.
    return {protocolTypeHash:scope.protocolHash,available:result.available,unavailableReason:result.unavailableReason,attestations:result.data?.attestations.map(entry => ({...entry,transactionHash:result.transactionHash!})) ?? []};
  },
  async save(scope,signer,payload:AdminUserVerificationPayload,isCurrent,onStage) {
    if (payload.schema !== "ckboost-admin-user-verification/v1" || payload.protocolTypeHash !== scope.protocolHash || payload.verified !== true) throw new Error("Invalid manual verification request.");
    registryHash(payload.userTypeId); registryHash(payload.userTypeHash); registryHash(payload.walletLockHash); registryHash(payload.expectedUserDataHash); registryHash(payload.expectedUserOutPoint?.txHash);
    if (typeof payload.expectedUserOutPoint.index !== "string" || !/^(?:0|[1-9][0-9]*|0x(?:0|[1-9a-f][0-9a-f]*))$/.test(payload.expectedUserOutPoint.index) || BigInt(payload.expectedUserOutPoint.index) > 0xffffffffn) throw new Error("Invalid User output index.");
    const userOutPoint = {txHash:payload.expectedUserOutPoint.txHash,index:`0x${BigInt(payload.expectedUserOutPoint.index).toString(16)}`};
    const validateTarget = async (fresh:ProfileReadScope) => {
      const {readAdminUser} = await import("./admin-users-model"), target = await readAdminUser(fresh,payload.userTypeId);
      if (!target || target.typeHash !== payload.userTypeHash || target.lockHash !== payload.walletLockHash || point(target.cell) !== `${userOutPoint.txHash}:${BigInt(userOutPoint.index)}` || ccc.hashCkb(target.cell.outputData) !== payload.expectedUserDataHash) throw new Error("The target profile changed. Review it again before verification.");
    };
    return saveRegistry(scope,signer,payload,async (data,fresh) => {
      await validateTarget(fresh);
      if (data.attestations.some(entry => entry.userTypeHash === payload.userTypeHash && entry.walletLockHash === payload.walletLockHash)) throw new Error("This user is already manually verified.");
      data.attestations = data.attestations.filter(entry => entry.userTypeHash !== payload.userTypeHash);
      data.attestations.push({userTypeId:payload.userTypeId,userTypeHash:payload.userTypeHash,walletLockHash:payload.walletLockHash,verified:true,verifiedAt:Date.now(),verifiedByLockHash:fresh.lockHash,userOutPoint,userDataHash:payload.expectedUserDataHash});
    },isCurrent,data => data.attestations.some(entry => entry.userTypeId === payload.userTypeId && entry.userTypeHash === payload.userTypeHash && entry.walletLockHash === payload.walletLockHash && entry.verifiedByLockHash === scope.lockHash && entry.verified === true && entry.userDataHash === payload.expectedUserDataHash && entry.userOutPoint.txHash === userOutPoint.txHash && entry.userOutPoint.index === userOutPoint.index),validateTarget,{onStage});
  },
};
export async function readAdminRewardPeriods(scope:ProfileReadScope,signal?:AbortSignal) {
  const result = await readAdminRegistry(scope,signal); return {available:result.available,unavailableReason:result.unavailableReason,periods:result.data?.periods ?? []};
}
export async function saveAdminRewardPeriod(scope:ProfileReadScope,signer:ccc.Signer,period:AdminRewardPeriod,isCurrent:()=>Promise<void>,options?:PeriodWriteOptions) {
  const validateAsset=async(fresh:ProfileReadScope)=>{
    // The form's asset catalogue is a preview, never authority for a later
    // signature. Rebuild from the actual freshly read protocol at preparation
    // and at the client broadcast boundary (including accepted full scripts).
    const {readAdminRewardsAssets}=await import("./admin-rewards-model");
    const assets=await readAdminRewardsAssets(fresh);
    for(const {asset:selected} of rewardPeriodPools(period)){
      const actual=assets.find(asset=>asset.id===selected.id);
      if(!actual||actual.kind!==selected.kind||actual.decimals!==selected.decimals||actual.symbol!==selected.symbol||
        (actual.typeScript?!selected.typeScript||!ccc.Script.from(actual.typeScript).eq(selected.typeScript):Boolean(selected.typeScript)))throw new Error("The selected reward asset is no longer accepted by the current protocol. Reload the asset list and review the period again.");
    }
  };
  return saveRegistry(scope,signer,{kind:"reward-period",period},async(data,fresh) => {
    const existing = equivalentPeriod(data.periods,period);
    if (existing) throw new Error(existingPeriodMessage(existing.id));
    if (data.periods.some(item => item.id === period.id)) throw new Error("This reward period ID is already in use.");
    await validateAsset(fresh);
    data.periods.push(period);
  },isCurrent,data => data.periods.some(existing => registryCanonical(existing) === registryCanonical(period)),validateAsset,options);
}
export async function saveAdminTipSettings(scope:ProfileReadScope,signer:ccc.Signer,settings:AdminTipSettings,isCurrent:()=>Promise<void>,reviewed:AdminTipSettings,options?:Pick<PeriodWriteOptions,"onPending"|"onStage">) {
  return saveRegistry(scope,signer,{kind:"tip-settings",settings},data => {
    // Compare at the final registry read, after handling any existing receipt.
    if(registryCanonical(data.tipping)!==registryCanonical(reviewed))throw new Error("Tip settings changed while editing. Reload and review the current settings before signing.");
    if(registryCanonical(settings)===registryCanonical(reviewed))throw new Error("Tip settings have not changed.");
    data.tipping = settings;
  },isCurrent,data => registryCanonical(data.tipping) === registryCanonical(settings),undefined,options);
}
