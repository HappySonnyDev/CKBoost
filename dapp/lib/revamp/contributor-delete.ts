import { reviewedCommunityRevision } from "@/lib/ckb/qa-funding-upgrade-runtime.mjs";
import { ccc, ssri } from "@ckb-ccc/connector-react";
import { CampaignData, ConnectedTypeID, TransactionRecipe, UserData, type QuestDataLike } from "ssri-ckboost/types";
import { removeQuestSubmissionRecords } from "@/lib/user-submission-records";
import type { CampaignDisplay } from "@/lib/utils/campaign-utils";
import { assertRewardQaRuntime, assertRewardQaScope, REWARD_QA_PROTOCOL } from "./reward-qa-scope";
import { contributorCapabilities, refreshContributorFacts, type ContributorIdentity } from "./contributor-data";
import { checkBeforeSend, withReceiptDeadline } from "./contributor-submission-receipt";

export interface ContributorDeleteScope {campaign: CampaignDisplay | null; identity: ContributorIdentity | null}
export interface ContributorDeleteInput {campaign: CampaignDisplay; identity: ContributorIdentity; quest: QuestDataLike}
export interface DeletionReceipt {
  questId: number;
  txHash: ccc.Hex;
  signedHash: ccc.Hex;
  confirmed: boolean;
}

const REVISION = "0x0673ed0f54bb51f7f2a0d711e30206707d2d657eabb549d23618972fa00963f7";
const hash = /^0x[0-9a-f]{64}$/;
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

function qa(client: ccc.Client) {
  // The hosted QA build replaces only the portable app's 9004 origin check.
  // Keep the separate Next preview local to development builds.
  check(typeof window !== "undefined" && (
    ["http://localhost:9004", "http://127.0.0.1:9004"].includes(window.location.origin) ||
    (process.env.NODE_ENV === "development" &&
      ["http://localhost:9014", "http://127.0.0.1:9014"].includes(window.location.origin))),
    "Submission deletion is only enabled on local QA.");
  const runtime = assertRewardQaRuntime();
  const code = runtime.current.testnet.ckboostUserType;
  check(runtime.schema === "ckboost-isolated-testnet-runtime/v6" && reviewedCommunityRevision(runtime) === REVISION &&
    runtime.executorUrl === "http://127.0.0.1:9091/" && code?.isTypeId && client.addressPrefix === "ckt" &&
    /^(https:\/\/testnet\.ckb(app)?\.dev\/?|wss:\/\/testnet\.ckb(app)?\.dev\/ws)$/.test(client.url),
    "The reviewed QA environment or Testnet wallet changed.");
  return {code, executorUrl: runtime.executorUrl};
}

export function deletionKey(scope?: ContributorDeleteScope) {
  const identity = scope?.identity, campaignId = scope?.campaign?.typeId;
  if (!identity?.userTypeId || !identity.userCell || !identity.user || !campaignId) return null;
  try {
    const {code} = qa(identity.signer.client);
    const type = identity.userCell.cellOutput.type;
    if (identity.protocolHash !== REWARD_QA_PROTOCOL || type?.codeHash !== code.typeHash || type.hashType !== "type" ||
      !hash.test(campaignId) || !hash.test(identity.userTypeId) || identity.userCell.cellOutput.lock.hash() !== identity.lockHash ||
      !type.eq({codeHash:code.typeHash, hashType:"type", args:ConnectedTypeID.encode({type_id:identity.userTypeId, connected_key:REWARD_QA_PROTOCOL})})) return null;
    return ["ckboost:qa-delete:v1", REVISION, identity.lockHash, identity.userTypeId, campaignId].join(":");
  } catch { return null; }
}

// Only retain public identifiers and a digest of the signed bytes. A recovered
// receipt can be checked but never converted back into a broadcastable payload.
export function readDeletion(key: string): DeletionReceipt | null {
  const raw = window.localStorage.getItem(key);
  if (raw === null) return null;
  const r = JSON.parse(raw) as DeletionReceipt;
  check(r && hash.test(r.txHash) && hash.test(r.signedHash) && Number.isSafeInteger(r.questId) && r.questId >= 0 &&
    r.questId <= 0xffffffff && typeof r.confirmed === "boolean", "Invalid deletion receipt. Keep it for review.");
  return r;
}

function store(key: string, value: DeletionReceipt, previous: DeletionReceipt | null) {
  check(JSON.stringify(readDeletion(key)) === JSON.stringify(previous), "Deletion receipt changed. Reload before continuing.");
  const encoded = JSON.stringify(value);
  window.localStorage.setItem(key, encoded);
  check(window.localStorage.getItem(key) === encoded, "Could not save your deletion receipt.");
}

export function archiveDeletion(key: string, receipt: DeletionReceipt) {
  const encoded = JSON.stringify(receipt);
  check(receipt.confirmed && window.localStorage.getItem(key) === encoded, "The deletion receipt changed. Reload this campaign.");
  const archive = key+":confirmed:"+receipt.txHash;
  window.localStorage.setItem(archive,encoded);
  check(window.localStorage.getItem(archive) === encoded && window.localStorage.getItem(key) === encoded,
    "Could not archive this deletion. Keep its confirmation receipt.");
  window.localStorage.removeItem(key);
}

function removal(cell: ccc.Cell, campaignId: ccc.Hex, questId: number, timestamp: bigint) {
  const user = UserData.decode(cell.outputData);
  const removed = removeQuestSubmissionRecords(user.submission_records, campaignId, questId);
  check(removed.removedCount === 1, "The submission is missing or has multiple records. Reload before deleting.");
  return {...user, last_activity_timestamp:timestamp, submission_records:removed.records};
}

function sameCell(a: ccc.Cell | undefined | null, b: ccc.Cell) {
  return a && a.outPoint.eq(b.outPoint) && a.cellOutput.eq(b.cellOutput) && a.outputData === b.outputData;
}

function verifyChange(tx: ccc.Transaction, input: ccc.Cell, expected: ccc.Hex) {
  const {type,lock} = input.cellOutput;
  check(tx.inputs.length === 1 && tx.inputs[0].previousOutput.eq(input.outPoint) && tx.inputs[0].since === 0n &&
    tx.outputs.length >= 1 && tx.outputs.length <= 2 && tx.outputsData.length === tx.outputs.length &&
    tx.outputs[0].type?.eq(type!) && tx.outputs[0].lock.eq(lock) && tx.outputsData[0] === expected &&
    (!tx.outputs[1] || !tx.outputs[1].type && tx.outputs[1].lock.eq(lock) && tx.outputsData[1] === "0x"),
    "The transaction changed the profile, another submission, or the recipient.");
  const witness = ccc.WitnessArgs.fromBytes(tx.witnesses[0]);
  const recipe = TransactionRecipe.decode(witness.outputType!);
  check(tx.witnesses.length === 1 && !witness.inputType && ccc.hexFrom(recipe.method_path) ===
    ccc.hexFrom(ccc.bytesFrom("CKBoostUser.submit_quest", "utf8")) && recipe.arguments.length === 1 &&
    ccc.numFrom(recipe.arguments[0].arg_type) === 2n && ccc.hexFrom(recipe.arguments[0].data) === "0x00000000",
    "The User transaction recipe changed.");
}

type Facts = Awaited<ReturnType<typeof refreshContributorFacts>>;

async function buildDeletion(facts: Facts, questId: number) {
  const {signer,userCell} = facts.identity;
  const {code,executorUrl} = qa(signer.client);
  const outPoint = {txHash:code.transactionHash,index:code.index};
  const cell = userCell!;
  const updated = removal(cell, facts.campaign.typeId as ccc.Hex, questId, BigInt(Date.now()));
  const expected = ccc.hexFrom(UserData.encode(updated));
  const [{ckboost},{sendTransactionWithFeeRetry}] = await Promise.all([import("ssri-ckboost"), import("@/lib/ckb/transaction-wrapper")]);
  const user = new ckboost.User(outPoint, cell.cellOutput.type!, {executor:new ssri.ExecutorJsonRpc(executorUrl)});
  const result = await user.submitQuest(signer, updated);
  const tx = ccc.Transaction.fromBytes(result.res.toBytes());
  verifyChange(tx, cell, expected);
  check(tx.cellDeps.length === 1 && tx.cellDeps[0].depType === "code" && tx.cellDeps[0].outPoint.eq(outPoint) &&
    tx.outputs.length === 1 && !tx.headerDeps.length, "Unexpected dependencies in the profile transaction.");
  // A concurrent approval consumes the referenced campaign, invalidating a
  // stale deletion even if it races the last pre-broadcast read.
  tx.addCellDeps({outPoint:facts.protocolCell.outPoint,depType:"code"}, {outPoint:facts.campaign.cell.outPoint,depType:"code"});
  const required = tx.cellDeps.map(dep => dep.clone());
  let prepared: ccc.Transaction | undefined;
  await sendTransactionWithFeeRetry(signer, tx, {
    captureUnsigned: value => {prepared = ccc.Transaction.fromBytes(value.toBytes());},
    allowFeeRetry: false,
  });
  check(prepared, "Could not prepare your deletion.");
  verifyChange(prepared, cell, expected);
  const fee = cell.cellOutput.capacity - prepared.getOutputsCapacity();
  check(fee > 0n && fee <= 100_000n && required.every(dep => prepared!.cellDeps.some(value => value.eq(dep))),
    "The network fee or transaction dependencies changed.");
  return {prepared,expected};
}

const active = new Set<string>();
export async function deletePendingSubmission(input: ContributorDeleteInput, key: string, current: () => boolean,
  onSigning: () => void, onAttempt: (receipt: DeletionReceipt) => void, onSigned: () => void) {
  const {identity,campaign,quest} = input, {signer,userCell} = identity;
  const client = signer.client, questId = Number(quest.quest_id);
  check(deletionKey(input) === key && userCell && Number.isSafeInteger(questId) && questId >= 0 &&
    ccc.hexFrom(UserData.encode(identity.user!)) === userCell.outputData, "Reload this submission with the original QA wallet.");
  const reviewedUser = userCell.clone();
  const reviewedCampaign = campaign.cell.clone();
  const deletionCheck=<T>(read:()=>Promise<T>,signed=false)=>
    checkBeforeSend("deletion",read,signed,()=>current() && signer.client===client && !readDeletion(key));
  const verify = async (previous?: Facts, signed=false) => {
    check(current() && signer.client === client && !readDeletion(key), "The wallet or saved deletion changed.");
    const {code} = qa(client);
    const facts = await deletionCheck(() => refreshContributorFacts(signer, campaign.typeId as ccc.Hex, identity.protocolHash),signed);
    const {protocolCell,protocol,identity:fresh} = facts, cell = facts.campaign.cell;
    check(deletionKey(facts) === key && fresh.signer === signer && sameCell(fresh.userCell,reviewedUser) &&
      ccc.hexFrom(UserData.encode(fresh.user!)) === reviewedUser.outputData &&
      sameCell(cell,reviewedCampaign) && (!previous || sameCell(previous.protocolCell,protocolCell)),
      "Your submission, campaign or profile changed. Reload before deleting.");
    const [userNow,campaignNow,protocolNow,executable] = await deletionCheck(() => Promise.all([
      client.getCellLiveNoCache(userCell.outPoint,true,true), client.getCellLiveNoCache(cell.outPoint,true,true),
      client.getCellLiveNoCache(protocolCell.outPoint,true,true),
      client.getCellLiveNoCache({txHash:code.transactionHash,index:code.index},true,true),
    ]),signed);
    check(sameCell(userNow,reviewedUser) && sameCell(campaignNow,reviewedCampaign) && sameCell(protocolNow,protocolCell) &&
      executable?.cellOutput.type?.hash() === code.typeHash && ccc.hashCkb(executable.outputData) === code.dataHash,
      "A reviewed submission, campaign, or QA code cell changed.");
    // Read the active address last, even if a network check had to be retried.
    const address = await deletionCheck(() => signer.getRecommendedAddressObj(),signed);
    const capabilities = contributorCapabilities(facts.campaign,protocol,fresh,facts.eligibility.eligible,questId,protocolCell);
    const data = CampaignData.decode(cell.outputData);
    assertRewardQaScope({signer,client,lockHash:identity.lockHash,protocolCell,protocolData:protocol,campaignCell:cell,
      campaignData:data,campaignTypeId:campaign.typeId!,capabilities});
    const quests = data.quests.filter(q => Number(q.quest_id) === questId);
    const now = BigInt(Date.now());
    check(quests.length === 1 && capabilities.canDeleteSubmission && data.status < 5 &&
      data.starting_time * 1000n <= now && data.ending_time * 1000n > now &&
      (!quests[0].completion_deadline || quests[0].completion_deadline * 1000n > now) &&
      !quests[0].accepted_submission_user_type_ids.some(id => ccc.hexFrom(id) === identity.userTypeId),
      "Only your own pending submission in an open, eligible quest can be deleted.");
    check(current() && signer.client === client && address.script.eq(reviewedUser.cellOutput.lock) &&
      deletionKey(input) === key && !readDeletion(key), "Your wallet or deletion changed. Reload before continuing.");
    return facts;
  };

  const run = async () => {
    const facts = await verify();
    const {prepared,expected} = await deletionCheck(() => buildDeletion(facts,questId));
    const txHash = prepared.hash();
    const receipt = {questId,txHash,signedHash:txHash,confirmed:false};
    window.localStorage.setItem(key+":probe",JSON.stringify(receipt));
    window.localStorage.removeItem(key+":probe");
    await verify(facts);
    onSigning();
    // CCC byte conversion can normalize undersized capacities. Compare the
    // actual wallet return before making the detached, serialized copy.
    const walletTx = await signer.signOnlyTransaction(prepared.clone());
    check(walletTx.hash() === txHash, "Your wallet changed the reviewed deletion. Nothing was sent.");
    const bytes = ccc.hexFrom(walletTx.toBytes());
    const signed = ccc.Transaction.fromBytes(bytes);
    verifyChange(signed,reviewedUser,expected);
    const witness = ccc.WitnessArgs.fromBytes(signed.witnesses[0]);
    check(ccc.hexFrom(signed.toBytes()) === bytes && signed.hash() === txHash && witness.lock && ccc.bytesFrom(witness.lock).some(Boolean) &&
      signed.witnesses[0] !== prepared.witnesses[0] &&
      witness.outputType === ccc.WitnessArgs.fromBytes(prepared.witnesses[0]).outputType,
      "Your wallet changed the deletion or did not sign it. Nothing was sent.");
    check(current() && signer.client === client, "Your wallet changed. Nothing was sent.");
    onSigned();
    check(await deletionCheck(() => client.estimateCycles(signed.clone()),true) > 0n, "The signed deletion did not validate.");
    await verify(facts,true);
    // The wallet's shared CCC client normally retries failed HTTP requests
    // over fallback transports, including send_transaction. Check the original
    // hash after a lost response without writing to a second endpoint.
    const writer = new ccc.ClientPublicTestnet({url:assertRewardQaRuntime().rpcUrl,fallbacks:[],timeout:12_000});
    receipt.signedHash = ccc.hashCkb(signed.toBytes());
    store(key,receipt,null);
    onAttempt(receipt);
    const actual = await writer.sendTransactionNoCache(signed);
    check(actual === txHash, "Unexpected deletion transaction hash. Check confirmation before continuing.");
    return receipt;
  };

  check(!active.has(key), "Another deletion is in progress.");
  active.add(key);
  try {
    check(window.navigator.locks, "A browser with Web Locks is required to prevent duplicate deletions.");
    return await window.navigator.locks.request(key, {ifAvailable:true}, lock => {
      check(lock, "Another tab is processing this deletion.");
      return run();
    });
  } finally { active.delete(key); }
}

export async function checkDeletion(scope: ContributorDeleteScope, key: string, saved: DeletionReceipt, current: () => boolean, target: number) {
  check(current() && deletionKey(scope) === key, "Reconnect the QA contributor wallet to check confirmation.");
  // An extension can switch accounts without replacing its signer object.
  // Keep the stored deletion untouched until the original wallet is verified.
  const {signer, lockHash} = scope.identity!;
  const client = signer.client;
  const status = await withReceiptDeadline(async () => {
    const result = await readDeletionStatus(scope, saved, target);
    check(current() && signer.client === client && (await signer.getRecommendedAddressObj()).script.hash() === lockHash,
      "The wallet changed. Reconnect the original contributor wallet.");
    return result;
  });
  check(current() && signer.client === client && deletionKey(scope) === key, "The active QA wallet changed.");
  check(JSON.stringify(readDeletion(key)) === JSON.stringify(saved), "Deletion receipt changed. Reload before continuing.");
  if (status === "confirmed" && !saved.confirmed) store(key,{...saved,confirmed:true},saved);
  return status;
}

async function readDeletionStatus(scope: ContributorDeleteScope, saved: DeletionReceipt, target: number) {
  const client = scope.identity!.signer.client;
  const p = await client.getTransactionNoCache(saved.txHash);
  check(p?.status !== "rejected", "The node rejected this transaction. Keep the receipt for review.");
  if(!p || p.status === "unknown") return "unknown";
  if(p.status !== "committed") return "pending";
  check(p.blockNumber != null && p.blockHash, "Missing transaction block information.");
  const tx = p.transaction;
  check(tx.hash() === saved.txHash && ccc.hashCkb(tx.toBytes()) === saved.signedHash,
    "The confirmed transaction differs from the signed deletion.");
  const input = tx.inputs[0].previousOutput;
  const [header,tip,parent] = await Promise.all([
    client.getHeaderByNumberNoCache(p.blockNumber), client.getTipHeader(), client.getTransactionNoCache(input.txHash),
  ]);
  check(header?.hash === p.blockHash && header.number === p.blockNumber, "The transaction block is no longer canonical. Check confirmation again.");
  if(tip.number - p.blockNumber + 1n < BigInt(Math.max(6,target))) return "pending";
  check(parent?.status === "committed" && parent.transaction.hash() === input.txHash, "Could not verify the previous submission.");
  const index = Number(input.index);
  const before = ccc.Cell.from({outPoint:input,cellOutput:parent.transaction.outputs[index],outputData:parent.transaction.outputsData[index]});
  check(before.cellOutput.type?.eq(scope.identity!.userCell!.cellOutput.type!) && before.cellOutput.lock.hash() === scope.identity!.lockHash,
    "The deletion does not belong to this wallet.");
  const after = UserData.decode(tx.outputsData[0]);
  const expected = removal(before,scope.campaign!.typeId as ccc.Hex,saved.questId,after.last_activity_timestamp);
  verifyChange(tx,before,ccc.hexFrom(UserData.encode(expected)));
  return "confirmed";
}
