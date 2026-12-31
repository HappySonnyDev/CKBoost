import { ccc } from "@ckb-ccc/connector-react";
import type { QueryClient } from "@tanstack/react-query";
import type { CampaignDisplay } from "@/lib/utils/campaign-utils";
import type { WorkflowState } from "./reward-workflow-codec";
import { formatRewardAmount } from "./admin-rewards-model";
import { readCampaignPublicationTime } from "./campaign-publication-time";

type Identity = { name: string; address?: string };
type Participant = Identity & { id: string; points: bigint };
type ClaimTarget = { campaignId: string; lockHash: string };
export interface CampaignResults {
  /** Canonical block time of the first publication, in milliseconds. */
  publishedAt?: number;
  rankings: Participant[];
  groups: {
    id: number;
    title: string;
    winners: (Identity & {
      id:string; rank: number; claimed: boolean; awards: string[]; outside?: string;
      pointsClaim?: ClaimTarget & {mixed?:true};
      payoutClaim?: ClaimTarget & {asset:"native"|"qaudt"};
    })[];
  }[];
}

export function buildCampaignResults(
  quests: CampaignDisplay["quests"], state: WorkflowState, names: ReadonlyMap<string,Identity>, tokenScript: string, pointsScript:string,
): CampaignResults {
  if (!state.concluded) throw Error("Results are not published yet.");
  const participants = new Map<string, Participant>();
  const known = new Set<number>();
  const groups = quests.map((quest,index) => {
    const id = Number(quest.quest_id);
    if (known.has(id)) throw Error("Duplicate quest in campaign results.");
    known.add(id);
    const accepted = new Set(quest.accepted_submission_user_type_ids.map(user=>ccc.hexFrom(user)));
    for (const user of accepted) {
      const row = participants.get(user) ?? {id:user,points:0n,...(names.get(user) ?? {name:user.slice(0,8)+"…"+user.slice(-6)})};
      row.points += ccc.numFrom(quest.points);
      participants.set(user,row);
    }
    const winners = state.awards.filter(a=>a.quest===id).map(a=>{
      if (!accepted.has(a.user)) throw Error("A winner is missing from this quest’s approvals.");
      const awards: string[] = [];
      a.amounts.forEach((value,i)=>{
        if (!value) return;
        if (i===0) awards.push(formatRewardAmount(value,8)+" tCKB");
        else if (state.assets[i]===pointsScript) awards.push(value.toString()+(value===1n?" Point":" Points"));
        else if (state.assets[i]===tokenScript) awards.push(value.toString()+" QAUDT");
        else throw Error("Unknown winner bonus asset.");
      });
      const {id,name,address}=participants.get(a.user)!;
      return {id,name,address,rank:a.rank,claimed:a.claimed,awards,
        outside:a.mainnetCkb ? formatRewardAmount(a.mainnetCkb,8)+" CKB" : undefined};
    }).sort((a,b)=>(a.rank||Infinity)-(b.rank||Infinity)||a.id.localeCompare(b.id));
    return {id,title:"Quest "+(index+1)+" · "+quest.metadata.title,winners};
  });
  if (state.awards.some(a=>!known.has(a.quest))) throw Error("Results refer to an unavailable quest.");
  const rankings = Array.from(participants.values()).sort((a,b)=>
    a.points===b.points ? a.id.localeCompare(b.id) : a.points>b.points ? -1 : 1);
  return {rankings,groups};
}

// Reviewers need the same publication signal as contributors, without fetching
// every participant's profile or checking individual claim balances.
export async function readPublishedPool(client:ccc.Client,protocol:ccc.Cell,cell:ccc.Cell,id:string,current:()=>boolean,listCache?:QueryClient) {
  if (process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA!=="1" || client.addressPrefix!=="ckt" || !id || !cell.cellOutput.type) return null;
  const {REWARD_QA_PROTOCOL}=await import("./reward-qa-scope");
  if (protocol.cellOutput.type?.hash()!==REWARD_QA_PROTOCOL || !current()) return null;
  const {readWorkflowPool}=await import("./reward-workflow-initialization");
  const scope = listCache && [client.url,REWARD_QA_PROTOCOL,protocol.outPoint.txHash,protocol.outPoint.index.toString()];
  const listIndex = listCache && ((codeHash:ccc.Hex) => listCache.fetchQuery({
    queryKey:["revamp-list-pools",scope,codeHash],staleTime:30_000,retry:false,
    queryFn:async () => {
      const {cells} = await client.findCellsPagedNoCache({
        script:{codeHash,hashType:"data2",args:"0x"},scriptType:"type",scriptSearchMode:"prefix",withData:true,
      },"asc",128);
      // Fall back to the original per-campaign reader for incomplete pages.
      if (cells.length>=128 || cells.some(row=>row.cellOutput.type?.codeHash!==codeHash ||
          row.cellOutput.type.hashType!=="data2")) return null;
      return cells;
    },
  }).catch(()=>null));
  const pool=await readWorkflowPool(client,cell,current,listIndex);
  if (!pool || !current()) return null;
  const {readConfirmedRewardWorkflowCode,workflowCodeOutPoint}=await import("./reward-workflow-code");
  const {confirmedWorkflowState}=await import("./reward-workflow-reviewers");
  const type=cell.cellOutput.type;
  if(listCache){
    const point=workflowCodeOutPoint(type);
    await listCache.fetchQuery({
      queryKey:["revamp-list-pool-code",scope,point.txHash,point.index.toString()],staleTime:30_000,retry:false,
      queryFn:()=>readConfirmedRewardWorkflowCode(client,()=>true,type),
    });
  }else await readConfirmedRewardWorkflowCode(client,current,type);
  if(!current())return null;
  const state=await confirmedWorkflowState(client,protocol,cell,id,pool,current);
  return state.concluded && current() ? {pool,state} : null;
}

export async function readCampaignResults(
  client: ccc.Client, protocol: ccc.Cell, campaign: CampaignDisplay, current: () => boolean,
  deferPublication?: (time: Promise<number | undefined>) => void,
) {
  if (!campaign.typeId) return null;
  const published=await readPublishedPool(client,protocol,campaign.cell,campaign.typeId,current);
  if (!published || !current()) return null;
  const results = await readResultDetails(client, protocol, campaign, current, published);
  if (!results || !current()) return null;
  const time = readCampaignPublicationTime(client, published.pool, current);
  if (deferPublication) {
    deferPublication(time);
    return results;
  }
  const publishedAt = await time;
  return current() ? publishedAt ? { ...results, publishedAt } : results : null;
}

async function readResultDetails(
  client: ccc.Client, protocol: ccc.Cell, campaign: CampaignDisplay, current: () => boolean,
  published: { pool: ccc.Cell; state: WorkflowState },
) {
  if (!campaign.typeId) return null;
  const {pool,state}=published;
  const {REWARD_QA_PROTOCOL}=await import("./reward-qa-scope");
  const {workflowCampaignFacts}=await import("./reward-workflow-initialization");
  const {loadWorkflowWinnerUser,checkedWorkflowWinner}=await import("./reward-workflow-conclusion");
  const {QA_UDT_TYPE_SCRIPT}=await import("./qa-udt-setup");
  const ids=[...new Set(campaign.quests.flatMap(q=>q.accepted_submission_user_type_ids.map(user=>ccc.hexFrom(user))))];
  const names=new Map<string,Identity>();
  const profileLocks=new Map<string,ccc.Script>();
  // A missing public profile must not erase a verified quest score.
  for(let offset=0;offset<ids.length && current();offset+=4) {
    await Promise.all(ids.slice(offset,offset+4).map(async id=>{
      try {
        const cell=await loadWorkflowWinnerUser(client,protocol,id,current);
        if (!cell || !current()) return;
        const {name}=checkedWorkflowWinner(protocol,id,cell);
        names.set(id,{name,address:ccc.Address.fromScript(cell.cellOutput.lock,client).toString()});
        profileLocks.set(id,cell.cellOutput.lock);
      } catch { /* Leave unavailable names as user IDs. */ }
    }));
  }
  if (!current()) return null;
  const {data,campaignData}=workflowCampaignFacts(protocol,campaign.cell,campaign.typeId);
  const points=ccc.Script.from({codeHash:data.protocol_config.script_code_hashes.ckb_boost_points_udt_type_code_hash,hashType:"type",args:REWARD_QA_PROTOCOL});
  const pointsScript=ccc.hexFrom(points.toBytes());
  const tokenScript=ccc.hexFrom(ccc.Script.from(QA_UDT_TYPE_SCRIPT).toBytes());
  const results=buildCampaignResults(campaign.quests,state,names,tokenScript,pointsScript);
  const pending=state.awards.filter(a=>!a.claimed && a.amounts.some(n=>n>0n));
  if (!pending.length) return results;
  try {
    const route=await verifiedClaimRoute(client,protocol,campaign.cell,pool,state,current);
    if (!current()) return null;
    if (!route) return results;
    const {workflowRewardActor}=await import("./reward-workflow-funding");
    for (const award of pending) {
      const lock=profileLocks.get(award.user);
      if (!lock || ccc.hexFrom(lock.toBytes())!==award.lock) continue;
      // Claims collect a wallet's awards in batches. Never advertise a batch
      // that also contains a different user ID under the same lock.
      if (pending.some(other=>other.lock===award.lock && other.user!==award.user)) continue;
      const quest=campaignData.quests.find(q=>Number(q.quest_id)===award.quest);
      if (!quest?.accepted_submission_user_type_ids.some(id=>ccc.hexFrom(id)===award.user)) continue;
      try { workflowRewardActor(award.lock); } catch { continue; }
      const winner=results.groups.find(g=>g.id===award.quest)?.winners.find(w=>w.id===award.user);
      if (!winner) continue;
      const target={campaignId:campaign.typeId,lockHash:lock.hash()};
      if (route.asset==="points") winner.pointsClaim={...target,...(route.mixed?{mixed:true}:{})};
      else winner.payoutClaim={...target,asset:route.asset};
    }
  } catch {
    // Display confirmed results even if the live escrow is unavailable.
    return current() ? results : null;
  }
  return results;
}

function coversStorage(cell:ccc.Cell, reserved=0n) {
  const {lock,type,capacity}=cell.cellOutput;
  return capacity-reserved>=ccc.CellOutput.from({lock,type},cell.outputData).capacity;
}

// Use the confirmed pool's entire liability, never the displayed award label
// or the organizer's separate Mainnet declaration, to select a claim builder.
export async function verifiedClaimRoute(
  client:ccc.Client, protocol:ccc.Cell, campaign:ccc.Cell, pool:ccc.Cell,
  state:WorkflowState, current:()=>boolean,
) {
  const {isMixedV2Campaign,isReviewerV2Campaign}=await import("./reward-workflow-code");
  if (!campaign.cellOutput.type || isReviewerV2Campaign(campaign.cellOutput.type)) return null;
  const mixed=isMixedV2Campaign(campaign.cellOutput.type);
  const {workflowTotals}=await import("./reward-workflow-codec");
  const totals=workflowTotals(state);
  if (!coversStorage(pool,totals[0])) return null;
  const {readEmptyWorkflowTokenKind,readWorkflowQaudtEscrow}=await import("./reward-workflow-qaudt");
  if (!mixed && totals[0]>0n) {
    if (totals.slice(1).some(n=>n!==0n) || state.awards.some(a=>a.amounts.slice(1).some(n=>n!==0n))) return null;
    if (await readEmptyWorkflowTokenKind(client,pool,current)) return null;
    return {asset:"native",index:0} as const;
  }
  // Even after the last Point is collected, V2 must preserve the empty
  // Points escrow. Its native-only recipient cannot use the V1 builder.
  const {workflowTokenScript,workflowTokenSlot}=await import("./reward-workflow-token");
  const tokenScript=ccc.hexFrom(workflowTokenScript("qaudt").toBytes());
  const asset=!mixed && totals[state.assets.indexOf(tokenScript)]>0n ? "qaudt" : "points";
  const {index}=workflowTokenSlot(state,protocol,asset,campaign);
  if (!mixed && totals[index]<=0n) return null;
  const escrow=await readWorkflowQaudtEscrow(client,pool,totals[index],current,asset);
  return escrow && coversStorage(escrow) ? {asset,mixed,index} as const : null;
}
