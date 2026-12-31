import {ccc} from "@ckb-ccc/connector-react";
import {CampaignData, ConnectedTypeID, UserData} from "ssri-ckboost/types";
import {poolCodesFor} from "./reward-pool-deployment";
import {decodeClaimablePoolData, encodeClaimablePoolData} from "ckb-claimable-pool-lock";
import {getLeaderboardClaimPin,leaderboardClaimRecipient,verifyLeaderboardClaimCode} from "./leaderboard-claims";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {REWARD_QA_PROFILE,REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import {getLatestDisplayName,getLatestProfileAvatar} from "@/lib/profile/profile-data";
import {extractIdentityDisplayName} from "@/lib/utils/identity";
import {profileTimestamp, readProfilePages, type ProfileReadScope} from "./profile-model";
import type {AdminRewardPeriod} from "./admin-rewards-model";
import type {RewardSettlementRank} from "./reward-settlement-model";
import {confirmedPointsAnchor,makePointsCheckpoint,restorePointsCheckpoint} from "./leaderboard-checkpoint";
import {discoveryAbortError} from "./discovery-loader";

export interface PublicContributor {
  avatar?:string|null;
  lockHash:ccc.Hex; lock:ccc.Script; address:string; name:string|null; userTypeId:ccc.Hex|null; userTypeHash?:ccc.Hex;
  telegram:boolean; submissions:Array<{campaign:ccc.Hex;quest:bigint;at:number|null}>;
}
export interface LeaderboardMint {lockHash:ccc.Hex;lock:ccc.Script|null;amount:bigint;at:number;transactionHash:ccc.Hex}
export interface LeaderboardRow extends PublicContributor {
  rank:number;points:bigint;campaignsJoined:number;questWins:number;eligible?:boolean;
  snapshot?:Readonly<RewardSettlementRank & {periodId:string}>;
  questEvidenceIncomplete?:boolean;
}
export interface LeaderboardEvidence {
  mints:LeaderboardMint[];people:Map<string,PublicContributor>;accepted:Set<string>;anchor:bigint;at:number;
  ambiguousQuests?:Set<string>;
}
export interface LeaderboardEligibility {
  eligible:boolean|null; points:boolean|null; quests:boolean|null; verified:boolean|null;
}

/** Project the period's eligibility criteria, independently of rank or payout.
 * A legacy settlement can lack a final ranking. Never reconstruct its checks
 * from a contributor's current profile or today's registry attestations. */
export function leaderboardEligibility({row,period,manual,concluded}:{
  row:LeaderboardRow|null; period:AdminRewardPeriod; manual:boolean; concluded:boolean;
}):LeaderboardEligibility {
  const unknown = {eligible:null,points:null,quests:null,verified:null};
  if (!row) return unknown;
  const snapshot = concluded ? row.snapshot : undefined;
  if (concluded && !snapshot) return {...unknown,eligible:row.eligible ?? null};
  if (snapshot && (snapshot.periodId !== period.id || snapshot.lockHash !== row.lockHash)) return unknown;
  const {minimumPoints,minimumApprovedQuests,verification} = period.eligibility;
  const score = snapshot ? BigInt(snapshot.points) : row.points;
  const points = score > 0n && score >= BigInt(minimumPoints);
  const quests = !snapshot && row.questEvidenceIncomplete ? null :
    (snapshot ? snapshot.approvedQuests : row.questWins) >= minimumApprovedQuests;
  const identity = snapshot ?? row;
  const attested = snapshot ? snapshot.manual : manual;
  const verified = verification === "none" || verification === "telegram" && identity.telegram ||
    verification === "manual" && attested || verification === "any" && (identity.telegram || attested);
  const passes = Boolean(identity.userTypeId && identity.userTypeHash) && points && verified && quests;
  return {eligible:snapshot?.eligible ?? passes, points, quests, verified};
}
const hash=(value:ccc.BytesLike)=>ccc.hexFrom(value) as ccc.Hex;
const connected=(cell:ccc.Cell,code:ccc.Hex,protocol:ccc.Hex)=>{
  if(cell.cellOutput.type?.codeHash!==code||cell.cellOutput.type.hashType!=="type")return null;
  const data=ConnectedTypeID.decode(cell.cellOutput.type.args);
  if(ccc.hexFrom(ConnectedTypeID.encode(data))!==cell.cellOutput.type.args)throw new Error("Noncanonical connected identity.");
  return hash(data.connected_key)===protocol?hash(data.type_id):null;
};
export async function readPublicContributors(scope:ProfileReadScope,signal?:AbortSignal):Promise<Map<string,PublicContributor>> {
  const code=hash(scope.protocol.protocol_config.script_code_hashes.ckb_boost_user_type_code_hash);
  const cells=await readProfilePages(scope,{script:{codeHash:code,hashType:"type",args:"0x"},scriptType:"type",scriptSearchMode:"prefix",withData:true},`public-users:${scope.protocolHash}`,signal);
  const result=new Map<string,PublicContributor>();
  for(const cell of cells){const id=connected(cell,code,scope.protocolHash);if(!id)continue;
    const data=UserData.decode(cell.outputData),lock=cell.cellOutput.lock,lockHash=lock.hash();
    if(result.has(lockHash))throw new Error("Multiple current profiles exist for one contributor. Retry after resolving the identity.");
    result.set(lockHash,{lockHash,lock,address:(await ccc.Address.fromScript(lock,scope.client)).toString(),name:getLatestDisplayName(data.profile_data)??extractIdentityDisplayName(data.verification_data.identity_verification_data),userTypeId:id,userTypeHash:cell.cellOutput.type!.hash(),telegram:data.verification_data.telegram_personal_chat_id>0n,
      ...(process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA === "1" && scope.network === "testnet" ? {avatar:getLatestProfileAvatar(data.profile_data)} : {}),
      submissions:data.submission_records.map(r=>({campaign:hash(r.campaign_type_id),quest:ccc.numFrom(r.quest_id),at:profileTimestamp(r.submission_timestamp)}))});
  }return result;
}

async function readPointsIndex(client:ccc.Client, points:ccc.Script, from:bigint, through:bigint, signal?:AbortSignal) {
  const txs=new Map<ccc.Hex,bigint>();
  const cursors = new Set<string>();
  let cursor:string|undefined;
  while (true) {
    const before = txs.size;
    if(signal?.aborted)throw discoveryAbortError();
    const response=await client.findTransactionsPaged({
      script:points,scriptType:"type",scriptSearchMode:"exact",filter:{blockRange:[from,through+1n]},groupByTransaction:true,
    },"asc",100,cursor);
    if(signal?.aborted)throw discoveryAbortError();
    for(const tx of response.transactions){
      const height=ccc.numFrom(tx.blockNumber),previous=txs.get(tx.txHash);
      if(height<from || height>through || previous!==undefined && previous!==height) throw new Error("Inconsistent Points transaction index.");
      txs.set(tx.txHash,height);
    }
    if(response.transactions.length<100) return [...txs];
    if(!response.lastCursor || cursors.has(response.lastCursor) || before===txs.size)throw new Error("Points history pagination did not complete.");
    cursors.add(response.lastCursor);
    cursor=response.lastCursor;
  }
}

/** Enumerates the complete exact Points history, including spent outputs. A
 * transfer never scores; a ClaimablePool mint scores its rights, not its later
 * claims. Canonical transaction bodies and headers prove every credited mint.
 * The QA build proves a confirmed prefix. Browsers verify the artifact and
 * its chain anchor, then prove every transaction strictly after the anchor. */
async function readMintHistory(scope:ProfileReadScope,signal?:AbortSignal,build=false){
  const client=scope.client,points=ccc.Script.from({codeHash:hash(scope.protocol.protocol_config.script_code_hashes.ckb_boost_points_udt_type_code_hash),hashType:"type",args:scope.protocolHash});
  const runtime=getIsolatedRuntime();
  const qa = runtime?.network === "testnet" && runtime.profileHash === REWARD_QA_PROFILE &&
    runtime.protocol.typeHash === REWARD_QA_PROTOCOL && scope.network === "testnet" && client.addressPrefix === "ckt" &&
    scope.protocolHash === REWARD_QA_PROTOCOL && scope.protocolCell.cellOutput.type?.hash() === REWARD_QA_PROTOCOL;
  const revision = qa && runtime.current?.testnet.ckboostPointsUdt?.typeHash === points.codeHash ? runtime.revisionHash : undefined;
  if (build && (!revision || !/^0x[0-9a-f]{64}$/.test(revision))) throw Error("Unexpected QA Points deployment.");
  const pins=runtime?.claimablePool&&runtime.network===scope.network&&runtime.protocol.typeHash===scope.protocolHash?poolCodesFor(runtime):[];
  const claimPin=getLeaderboardClaimPin(scope);
  // These independent checks all have to pass before crediting any mint.
  const tipRead = client.getTipHeader();
  const index = tipRead.then(async head => {
    const tip = build ? await confirmedPointsAnchor(client,head) : head;
    const cached = !build && qa ? await restorePointsCheckpoint(
      process.env.NEXT_PUBLIC_CKBOOST_QA_POINTS_DIGEST, revision, client, points, tip, signal,
    ) : null;
    const entries = await readPointsIndex(client, points, cached ? cached.height + 1n : 0n, tip.number, signal);
    if (cached && entries.some(([id])=>cached.mintIds.has(id))) {
      throw new Error("A Points mint appeared on both sides of the checkpoint. Retry the ranking.");
    }
    return {tip, entries, cached};
  });
  const [{tip, entries, cached}] = await Promise.all([
    index,
    claimPin && verifyLeaderboardClaimCode(scope,claimPin,signal,tipRead),
    ...pins.map(async pin => {
      const code=await client.getCellLiveNoCache({txHash:pin.transactionHash,index:pin.index},true,true);
      if(!code||code.cellOutput.type?.hash()!==pin.typeHash||ccc.hashCkb(code.outputData)!==pin.dataHash||ccc.bytesFrom(code.outputData).length!==pin.contractSize)throw new Error("The configured Points claim pool executable cannot be verified.");
    }),
  ]);
  const anchor=tip.number;
  const current = () => { if (signal?.aborted) throw new DOMException("Read cancelled","AbortError"); };
  const parents=new Map<string,Promise<NonNullable<Awaited<ReturnType<ccc.Client["getTransactionNoCache"]>>>>>();
  const headers=new Map<bigint,Promise<ccc.ClientBlockHeader>>();
  const header=(height:bigint)=>{let p=headers.get(height);if(!p){if (qa) current();p=client.getHeaderByNumberNoCache(height).then(h=>{if(!h||h.number!==height)throw new Error("Canonical Points block unavailable.");return h;});headers.set(height,p);}return p;};
  const parent=(id:ccc.Hex)=>{let p=parents.get(id);if(!p){p=client.getTransactionNoCache(id).then(async t=>{if(!t||t.status!=="committed"||t.transaction.hash()!==id||t.blockNumber==null||t.blockNumber>anchor||!t.blockHash||(await header(t.blockNumber)).hash!==t.blockHash)throw new Error("A canonical Points transaction is unavailable. Retry the ranking.");return t;});parents.set(id,p);}return p;};
  const batchSize = qa ? 4 : 1;
  async function* verifiedInOrder() {
    for (let offset = 0; offset < entries.length; offset += batchSize) {
      current();
      const batch = await Promise.all(entries.slice(offset,offset+batchSize).map(async ([id,height]) => {
        const response = await parent(id);
        if (response.blockNumber !== height) throw new Error("Points index height differs from its canonical transaction.");
        return {id,height,tx:response.transaction};
      }));
      // Resolve input parents in separate bounded waves. The existing parent
      // cache serves every input below, including shared and spent outputs.
      if (qa) {
        const missing = new Set<ccc.Hex>();
        for (const {tx} of batch) for (const {previousOutput} of tx.inputs)
          if (!parents.has(previousOutput.txHash)) missing.add(previousOutput.txHash);
        const ids = [...missing];
        for (let i = 0; i < ids.length; i += batchSize) {
          current();
          await Promise.all(ids.slice(i,i+batchSize).map(parent));
        }
      }
      yield* batch;
    }
  }
  const mints:LeaderboardMint[]=cached?.mints ?? [];
  for await (const {id,height,tx} of verifiedInOrder()){
    current();
    const inputs=await Promise.all(tx.inputs.map(async i=>{const p=(await parent(i.previousOutput.txHash)).transaction,index=Number(i.previousOutput.index);if(!p.outputs[index]||p.outputsData[index]===undefined)throw new Error("Points input parent is missing.");return {output:p.outputs[index],data:p.outputsData[index]};}));
    let inputTotal=0n,outputTotal=0n,pointInputs=0;
    const recipients=new Map<ccc.Hex,{lock:ccc.Script|null;amount:bigint}>();
    const add=(key:ccc.Hex,amount:bigint,lock:ccc.Script|null)=>{const old=recipients.get(key);recipients.set(key,{lock:old?.lock??lock,amount:(old?.amount??0n)+amount});};
    const value=(output:ccc.CellOutput,data:ccc.Hex,outputSide:boolean)=>{
      if(!output.type?.eq(points))return 0n;
      if(pins.some(pin=>output.lock.codeHash===pin.typeHash)){
        if(output.lock.hashType!=="type"||ccc.bytesFrom(output.lock.args).length!==32)throw new Error("Malformed Points claim pool.");
        const payload=decodeClaimablePoolData(data),sum=payload.entries.reduce((n,e)=>n+ccc.numFrom(e.amount),0n);
        if(ccc.hexFrom(encodeClaimablePoolData(payload))!==data||sum!==ccc.numFrom(payload.remainingAmount))throw new Error("Claim pool rights differ from its Points balance.");
        const seen=new Set<string>();for(const entry of payload.entries){const k=hash(entry.claimantLockHash);if(seen.has(k))throw new Error("Duplicate Points pool recipient.");seen.add(k);if(outputSide)add(k,ccc.numFrom(entry.amount),null);}return sum;
      }
      if(ccc.bytesFrom(data).length!==16)throw new Error("Unsupported Points payload; no partial rank is displayed.");
      const amount=ccc.numLeFromBytes(data),recipient=claimPin&&output.lock.codeHash===ccc.Script.from(claimPin.typeScript).hash()?leaderboardClaimRecipient(claimPin,output.lock,ccc.hexFrom(ccc.bytesFrom(output.lock.args).slice(40,72))):null,lock=recipient??output.lock;add(lock.hash(),outputSide?amount:-amount,lock);return amount;
    };
    for(const i of inputs){if(i.output.type?.eq(points))pointInputs++;inputTotal+=value(i.output,i.data,false);}
    tx.outputs.forEach((o,i)=>{outputTotal+=value(o,tx.outputsData[i],true);});
    const minted=outputTotal-inputTotal;if(minted<=0n)continue;
    if(pointInputs)throw new Error("This history includes a combined Points mint and transfer whose recipient attribution is ambiguous. No partial ranking is displayed.");
    if([...recipients.values()].some(r=>r.amount<0n)||[...recipients.values()].reduce((n,r)=>n+r.amount,0n)!==minted)throw new Error("Points mint attribution does not balance.");
    const when=Number((await header(height)).timestamp);
    if (!Number.isSafeInteger(when) || when < 0) throw new Error("Invalid canonical Points timestamp.");
    for(const [lockHash,r] of recipients)if(r.amount>0n)mints.push({lockHash,lock:r.lock,amount:r.amount,at:when,transactionHash:id});
  }
  if (qa) current();
  return {mints,points,tip,count:entries.length,revision};
}

async function verifyAnchor(client:ccc.Client,tip:ccc.ClientBlockHeader,signal?:AbortSignal) {
  if(signal?.aborted)throw discoveryAbortError();
  const header = await client.getHeaderByNumberNoCache(tip.number);
  if(header?.number!==tip.number || header.hash!==tip.hash)throw Error("The chain reorganized during the ranking read. Retry.");
  if(signal?.aborted)throw discoveryAbortError();
}

/** Built from the full verified history, with no user profiles or wallet state. */
export async function createPointsCheckpoint(scope:ProfileReadScope,signal?:AbortSignal) {
  const {mints,points,tip,count,revision}=await readMintHistory(scope,signal,true);
  await verifyAnchor(scope.client,tip,signal);
  if (!revision) throw Error("Unexpected QA Points deployment.");
  return makePointsCheckpoint(revision,points,tip,count,mints);
}

async function readPublicMints(scope:ProfileReadScope,signal?:AbortSignal,options?:{
  people?:Map<string,PublicContributor>;
  readCampaigns?:()=>Promise<ccc.Cell[]>;
}) {
  const history=readMintHistory(scope,signal);
  // With the QA checkpoint the verification is short and independent of
  // profiles. Keep the two current-state reads off its critical path.
  if (!process.env.NEXT_PUBLIC_CKBOOST_QA_POINTS_DIGEST) await history;
  const [{mints,tip}, people, cells] = await Promise.all([
    history, options?.people ?? readPublicContributors(scope,signal), options?.readCampaigns?.() ?? [],
  ]);
  return {mints, tip, people, cells};
}

/** Personal rewards need mint recipients, not all campaign quest approvals. */
export async function readProfileMintEvidence(scope:ProfileReadScope,signal?:AbortSignal,contributors?:Map<string,PublicContributor>) {
  const {mints,tip,people}=await readPublicMints(scope,signal,{people:contributors});
  await verifyAnchor(scope.client,tip,signal);
  return {mints,people};
}

export async function readLeaderboardEvidence(
  scope: ProfileReadScope,
  signal?: AbortSignal,
  onVerified?: (cells: readonly ccc.Cell[], people: Map<string, PublicContributor>) => void,
):Promise<LeaderboardEvidence>{
  const accepted=new Set<string>();
  const code=hash(scope.protocol.protocol_config.script_code_hashes.ckb_boost_campaign_type_code_hash);
  const ambiguousQuests = new Set<string>();
  // Scan the campaign type once, then match the full connected type of
  // each approved ID. A missing or duplicate match still fails the ranking.
  const approved = scope.protocol.campaigns_approved;
  const {mints,tip,people,cells} = await readPublicMints(scope,signal,{
    readCampaigns:approved.length ? () => readProfilePages(scope, {
      script:{codeHash:code,hashType:"type",args:"0x"},scriptType:"type",scriptSearchMode:"prefix",withData:true,
    },`leaderboard-campaigns:${scope.protocolHash}:${code}`,signal) : undefined,
  });
  const anchor=tip.number,at=Number(tip.timestamp);
  const campaigns = new Map<string, ccc.Cell[]>();
  for (const cell of cells) {
    const type = cell.cellOutput.type;
    if (!type || type.codeHash !== code || type.hashType !== "type") continue;
    const matches = campaigns.get(type.args) ?? [];
    matches.push(cell);
    campaigns.set(type.args, matches);
  }
  for (const id of approved) {
    const args = ccc.hexFrom(ConnectedTypeID.encode({type_id:id,connected_key:scope.protocolHash}));
    const matches = campaigns.get(args);
    if (matches?.length !== 1) throw new Error("An approved campaign is unavailable; quest totals cannot be verified.");
    const seen = new Set<string>();
    for (const q of CampaignData.decode(matches[0].outputData).quests) {
      const key = `${hash(id)}:${ccc.numFrom(q.quest_id)}`;
      if (seen.has(key)) ambiguousQuests.add(key);
      seen.add(key);
      for (const user of q.accepted_submission_user_type_ids) accepted.add(`${key}:${hash(user)}`);
    }
  }
  await verifyAnchor(scope.client,tip,signal);
  onVerified?.(cells, people);
  return {mints,people,accepted,ambiguousQuests,anchor,at};
}
export async function buildLeaderboardRows(evidence:LeaderboardEvidence,client:ccc.Client,period:AdminRewardPeriod|null):Promise<LeaderboardRow[]> {
  const start=period?.startAtMs??0,end=period?.endAtMs??Number.MAX_SAFE_INTEGER,scores=new Map<string,{points:bigint;lock:ccc.Script|null}>();
  for(const m of evidence.mints)if(m.at>=start&&m.at<end){const old=scores.get(m.lockHash);scores.set(m.lockHash,{points:(old?.points??0n)+m.amount,lock:old?.lock??m.lock});}
  const rows:LeaderboardRow[]=[];
  for(const [key,score] of scores){const person=evidence.people.get(key),lock=person?.lock??score.lock;if(!lock)throw new Error("A Points pool recipient has no available full wallet identity.");
    const contributor=person??{lockHash:key as ccc.Hex,lock,address:(await ccc.Address.fromScript(lock,client)).toString(),name:null,userTypeId:null,telegram:false,submissions:[]};
    // Display distinct quests, but do not claim a threshold was satisfied
    // when the settlement reader would reject ambiguous retained records.
    const seen = new Set<string>(), joined = new Set<string>(), approved = new Set<string>();
    let questEvidenceIncomplete = false;
    for (const {campaign,quest,at} of contributor.submissions) {
      const id = `${campaign}:${quest}`;
      if (at === null || seen.has(id) || evidence.ambiguousQuests?.has(id)) questEvidenceIncomplete = true;
      seen.add(id);
      if (at === null || at < start || at >= end) continue;
      joined.add(campaign);
      if (contributor.userTypeId && evidence.accepted.has(`${id}:${contributor.userTypeId}`)) approved.add(id);
    }
    rows.push({...contributor,rank:0,points:score.points,campaignsJoined:joined.size,questWins:approved.size,questEvidenceIncomplete});
  }
  rows.sort((a,b)=>a.points===b.points?a.lockHash<b.lockHash?-1:a.lockHash>b.lockHash?1:0:a.points>b.points?-1:1);
  return rows.map((row,i)=>({...row,rank:i+1}));
}
export function orderedRewardPeriods(periods:readonly AdminRewardPeriod[],now:number){return [...periods].sort((a,b)=>{const group=(p:AdminRewardPeriod)=>now>=p.startAtMs&&now<p.endAtMs?0:now<p.startAtMs?1:2;return group(a)-group(b)||b.endAtMs-a.endAtMs||a.id.localeCompare(b.id);});}
