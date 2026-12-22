import { ccc } from "@ckb-ccc/connector-react";
import { ConnectedTypeID, UserData } from "ssri-ckboost/types";
import { submissionRecordMatchesQuest } from "@/lib/user-submission-records";
import { assertRewardQaRuntime, REWARD_QA_PROTOCOL } from "./reward-qa-scope";
import { withProfileDeadline } from "./profile-model";
import { DiscoveryTimeoutError } from "./discovery-loader";
import type { ContributorDeleteScope } from "./contributor-delete";

const hash = /^0x[0-9a-f]{64}$/;
function check(value:unknown, message:string): asserts value {
  if (!value) throw new Error(message);
}
function digest(text:string) {
  return ccc.hashCkb(ccc.bytesFrom(text,"utf8"));
}

// A profile can be created by the very transaction being checked. Bind the
// identifier to the wallet and campaign, independently of profile existence.
export function submissionScope(scope?: ContributorDeleteScope) {
  const identity=scope?.identity, campaign=scope?.campaign?.typeId;
  if (process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA!=="1" || !identity || !campaign || identity.protocolHash!==REWARD_QA_PROTOCOL ||
      identity.signer.client.addressPrefix!=="ckt" || !hash.test(campaign) || !hash.test(identity.lockHash) ||
      typeof location==="undefined" || !["localhost","127.0.0.1"].includes(location.hostname)) return null;
  const runtime=assertRewardQaRuntime();
  const key="ckboost:qa-submit:v1:"+digest([runtime.profileHash,identity.protocolHash,identity.lockHash,campaign].join(":"));
  return {key,identity,campaign,code:runtime.current.testnet.ckboostUserType?.typeHash,rpc:runtime.rpcUrl};
}
type Scope=NonNullable<ReturnType<typeof submissionScope>>;
export type SubmissionAttempt={questId:number;txHash:ccc.Hex;eventHash:ccc.Hex;bodyHash:ccc.Hex};

export function readSubmissionAttempt(scope:Scope):SubmissionAttempt|null {
  const raw=localStorage.getItem(scope.key);
  if (raw===null) return null;
  let r:SubmissionAttempt;
  try {r=JSON.parse(raw) as SubmissionAttempt;}
  catch {throw new Error("The saved submission could not be verified. Keep it for review.");}
  check(r && hash.test(r.txHash) && hash.test(r.eventHash) && hash.test(r.bodyHash) &&
    Number.isSafeInteger(r.questId) && r.questId>=0 && r.questId<=0xffffffff,
    "The saved submission could not be verified. Keep it for review.");
  return r;
}

function verifiedEvent(scope:Scope, tx:ccc.Transaction, attempted:SubmissionAttempt) {
  const {identity,campaign,code}=scope;
  check(tx.hash()===attempted.txHash && ccc.hashCkb(tx.toBytes())===attempted.bodyHash,
    "The submission differs from the original transaction.");
  const events:string[]=[];
  tx.outputs.forEach(({type,lock},index)=>{
    if (!type || type.codeHash!==code || type.hashType!=="type" || lock.hash()!==identity.lockHash) return;
    const id=ConnectedTypeID.decode(type.args);
    if (ccc.hexFrom(id.connected_key)!==REWARD_QA_PROTOCOL ||
        (identity.userTypeId && ccc.hexFrom(id.type_id)!==identity.userTypeId)) return;
    for (const record of UserData.decode(tx.outputsData[index]).submission_records) {
      if (submissionRecordMatchesQuest(record,campaign,attempted.questId)) events.push(record.submission_content);
    }
  });
  check(events.length===1 && events[0].startsWith("nevent1") && digest(events[0])===attempted.eventHash,
    "The transaction does not match your wallet, quest and submitted response.");
  return events[0];
}

// No response body, wallet identity, signature or serialised transaction is stored.
export function saveSubmissionAttempt(scope:Scope, questId:number, event:string, signed:ccc.TransactionLike) {
  const tx=ccc.Transaction.from(signed);
  const record={questId,txHash:tx.hash(),eventHash:digest(event),bodyHash:ccc.hashCkb(tx.toBytes())};
  verifiedEvent(scope,tx,record);
  check(!readSubmissionAttempt(scope),"Check the pending submission before sending another response.");
  const raw=JSON.stringify(record);
  localStorage.setItem(scope.key,raw);
  check(localStorage.getItem(scope.key)===raw,"The submission identifier could not be saved. Nothing was sent.");
  return record;
}

// Apply this only to checks before the first send. A late read cannot reach
// the wallet, save a receipt or call the writer. Retry one timed-out read
// after signing, only while the same action is still active.
export async function checkBeforeSend<T>(operation:"submission"|"deletion",read:()=>Promise<T>,
  signed:boolean,current:()=>boolean):Promise<T> {
  for(let attempt=0;;attempt++){
    try {return await withProfileDeadline(read);}
    catch(error){
      if(!(error instanceof DiscoveryTimeoutError))throw error;
      if(signed && attempt===0 && current())continue;
      throw new Error(signed
        ? `Checking the signed ${operation} timed out. Nothing was sent.`
        : `Preparing the ${operation} timed out. Nothing was signed. Please try again.`);
    }
  }
}

// A late node response must not consume a retryable receipt.
export async function withReceiptDeadline<T>(read:()=>Promise<T>) {
  try { return await withProfileDeadline(read); }
  catch(error) {
    if(error instanceof DiscoveryTimeoutError)throw new Error("Confirmation timed out. Check the original transaction again.");
    throw error;
  }
}

export async function checkSubmissionAttempt(scope:Scope, record:SubmissionAttempt, current:()=>boolean, target:number) {
  const {identity,key}=scope, {signer}=identity, client=signer.client;
  const event=await withReceiptDeadline(async()=>{
    check(current() && (await signer.getRecommendedAddressObj()).script.hash()===identity.lockHash,
      "Reconnect the original contributor wallet.");
    const result=await client.getTransactionNoCache(record.txHash);
    check(result?.status!=="rejected","The node rejected this transaction. Keep the receipt for review.");
    check(result?.status==="committed" && result.blockNumber!=null && result.blockHash,
      "No confirmed submission found yet. Check the original transaction again.");
    const [header,tip]=await Promise.all([client.getHeaderByNumberNoCache(result.blockNumber),client.getTipHeader()]);
    check(header?.hash===result.blockHash && header.number===result.blockNumber,
      "The transaction block is no longer canonical. Check again.");
    check((await signer.getRecommendedAddressObj()).script.hash()===identity.lockHash,
      "The wallet changed. Reconnect the original wallet.");
    const reference=verifiedEvent(scope,result.transaction,record);
    return tip.number-result.blockNumber+1n>=BigInt(Math.max(6,target)) ? reference : null;
  });
  check(signer.client===client && client.addressPrefix==="ckt","The wallet network changed. Reconnect the original contributor wallet.");
  check(current() && localStorage.getItem(key)===JSON.stringify(record),"The saved submission changed. Refresh this campaign.");
  if(event)localStorage.removeItem(key);
  return event;
}
