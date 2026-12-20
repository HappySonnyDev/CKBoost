import { ccc } from "@ckb-ccc/connector-react";
import type { CampaignDisplay } from "@/lib/utils/campaign-utils";
import type { WorkflowState } from "./reward-workflow-codec";
import { formatRewardAmount } from "./admin-rewards-model";
import { readCampaignPublicationTime } from "./campaign-publication-time";

type Identity = { name: string; address?: string };
type Participant = Identity & { id: string; points: bigint };
export interface CampaignResults {
  /** Canonical block time of the first publication, in milliseconds. */
  publishedAt?: number;
  rankings: Participant[];
  groups: {
    id: number;
    title: string;
    winners: (Identity & {
      id:string; rank: number; claimed: boolean; awards: string[]; outside?: string;
      pointsClaim?: {campaignId:string; lockHash:string; mixed?:true};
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
export async function readPublishedPool(client:ccc.Client,protocol:ccc.Cell,cell:ccc.Cell,id:string,current:()=>boolean) {
  if (process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA!=="1" || client.addressPrefix!=="ckt" || !id || !cell.cellOutput.type) return null;
  const {REWARD_QA_PROTOCOL}=await import("./reward-qa-scope");
  if (protocol.cellOutput.type?.hash()!==REWARD_QA_PROTOCOL || !current()) return null;
  const {readWorkflowPool}=await import("./reward-workflow-initialization");
  const pool=await readWorkflowPool(client,cell,current);
  if (!pool || !current()) return null;
  const {readConfirmedRewardWorkflowCode}=await import("./reward-workflow-code");
  const {confirmedWorkflowState}=await import("./reward-workflow-reviewers");
  await readConfirmedRewardWorkflowCode(client,current,cell.cellOutput.type);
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
  const {data}=workflowCampaignFacts(protocol,campaign.cell,campaign.typeId);
  const points=ccc.Script.from({codeHash:data.protocol_config.script_code_hashes.ckb_boost_points_udt_type_code_hash,hashType:"type",args:REWARD_QA_PROTOCOL});
  const pointsScript=ccc.hexFrom(points.toBytes());
  const results=buildCampaignResults(campaign.quests,state,names,ccc.hexFrom(ccc.Script.from(QA_UDT_TYPE_SCRIPT).toBytes()),pointsScript);
  const slot=state.assets.indexOf(pointsScript);
  if (slot<=0) return results;
  // Only the pinned V2 pool pays native rewards via the Points route. Even
  // after its last Point has been collected the zero-balance escrow survives.
  try {
    const {workflowTokenSlot}=await import("./reward-workflow-token");
    const {index,mixed}=workflowTokenSlot(state,protocol,"points",campaign.cell);
    const pending=state.awards.filter(a=>{
      const lock=profileLocks.get(a.user);
      return !a.claimed && (a.amounts[index]>0n || (mixed && a.amounts[0]>0n)) &&
        lock && ccc.hexFrom(lock.toBytes())===a.lock;
    });
    if (!pending.length) return results;
    const {workflowTotals}=await import("./reward-workflow-codec");
    const {readWorkflowQaudtEscrow}=await import("./reward-workflow-qaudt");
    const total=workflowTotals(state)[index];
    if ((!mixed && total<=0n) || !await readWorkflowQaudtEscrow(client,pool,total,current,"points")) return current() ? results : null;
    if (!current()) return null;
    for (const award of pending) {
      const winner=results.groups.find(g=>g.id===award.quest)?.winners.find(w=>w.id===award.user);
      if (winner) winner.pointsClaim={campaignId:campaign.typeId,lockHash:profileLocks.get(award.user)!.hash(),...(mixed?{mixed:true}:{})};
    }
  } catch {
    // Display confirmed results even if the live escrow is unavailable.
    return current() ? results : null;
  }
  return results;
}
