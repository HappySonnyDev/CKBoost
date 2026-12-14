import {ccc} from "@ckb-ccc/connector-react";

export const WORKFLOW_LIMITS={bytes:65_536,script:512,assets:9,quests:16,reviewers:16,awards:64} as const;
export interface WorkflowReviewer{lock:ccc.Hex;edit:boolean;accepted:boolean}
export interface WorkflowQuota{quest:number;balances:bigint[]}
export interface WorkflowAward{quest:number;user:ccc.Hex;lock:ccc.Hex;rank:number;amounts:bigint[];mainnetCkb:bigint;claimed:boolean}
export interface WorkflowState{owner:ccc.Hex;revision:bigint;concluded:boolean;assets:ccc.Hex[];quotas:WorkflowQuota[];reviewers:WorkflowReviewer[];awards:WorkflowAward[]}
const check:(value:unknown,message:string)=>asserts value=(value,message)=>{if(!value)throw Error(message);};
const ZERO=`0x${"00".repeat(32)}`;
const uint=(value:bigint,bits:number)=>{check(typeof value==="bigint"&&value>=0n&&value<(1n<<BigInt(bits)),`The reward value exceeds uint${bits}.`);return value;};
const hash=(value:string)=>{check(/^0x[0-9a-f]{64}$/.test(value)&&value!==ZERO,"Invalid reward identity.");return ccc.bytesFrom(value);};
function script(bytes:Uint8Array){check(bytes.length>=53&&bytes.length<=WORKFLOW_LIMITS.script,"Invalid reward script size.");const value=ccc.Script.fromBytes(bytes);check(ccc.hexFrom(value.toBytes())===ccc.hexFrom(bytes),"Noncanonical reward script.");return value;}
class Reader{
 at=0;constructor(readonly bytes:Uint8Array){}
 take(n:number){check(Number.isSafeInteger(n)&&n>=0&&this.at+n<=this.bytes.length,"Incomplete reward state.");const out=this.bytes.slice(this.at,this.at+n);this.at+=n;return out;}
 num(n:number){return ccc.numLeFromBytes(this.take(n));}
 count(max:number){const n=Number(this.num(2));check(n<=max,"Reward state exceeds its item limit.");return n;}
 flag(){const n=this.num(1);check(n===0n||n===1n,"Invalid reward state flag.");return n===1n;}
 hash(){const value=ccc.hexFrom(this.take(32));hash(value);return value;}
 blob(){return this.take(this.count(WORKFLOW_LIMITS.script));}
}
export function workflowTotals(state:WorkflowState):bigint[]{const out=state.assets.map(()=>0n);for(const quota of state.quotas){check(quota.balances.length===out.length,"The quest asset counts differ.");quota.balances.forEach((n,i)=>{out[i]=uint(out[i]+uint(n,128),128);});}uint(out[0],64);return out;}
export function workflowReserved(state:WorkflowState):bigint[][]{
 const out=state.quotas.map(()=>state.assets.map(()=>0n));
 for(const award of state.awards.filter(value=>!value.claimed)){const i=state.quotas.findIndex(q=>q.quest===award.quest);check(i>=0&&award.amounts.length===state.assets.length,"Invalid reward quest or asset.");award.amounts.forEach((n,j)=>{out[i][j]=uint(out[i][j]+uint(n,128),128);check(out[i][j]<=state.quotas[i].balances[j],"Winner bonuses exceed this quest’s funded balance.");});}
 return out;
}
export function decodeRewardWorkflow(value:ccc.HexLike):WorkflowState{
 const bytes=ccc.bytesFrom(value);check(bytes.length<=WORKFLOW_LIMITS.bytes,"The reward state exceeds its size limit.");const r=new Reader(bytes);
 check(ccc.hexFrom(r.take(8))===ccc.hexFrom(ccc.bytesFrom("CKBRWD01","utf8"))&&r.num(4)===1n,"Unsupported reward state format.");
 const owner=r.hash(),revision=r.num(8),concluded=r.flag();
 const assetCount=r.count(WORKFLOW_LIMITS.assets);check(assetCount>0,"A reward state needs the native asset.");const assets:ccc.Hex[]=[];
 for(let i=0;i<assetCount;i++){const raw=r.blob();check(i===0?raw.length===0:raw.length>0,"Invalid native reward asset.");if(i>0)script(raw);const asset=ccc.hexFrom(raw);check(!assets.includes(asset),"Duplicate reward asset.");assets.push(asset);}
 const questCount=r.count(WORKFLOW_LIMITS.quests);check(questCount>0,"A reward state needs a quest.");const quotas:WorkflowQuota[]=[];
 for(let i=0;i<questCount;i++){const quest=Number(r.num(4));check(!quotas.length||quotas[quotas.length-1].quest<quest,"Reward quests must be unique and sorted.");quotas.push({quest,balances:assets.map(()=>r.num(16))});}
 const reviewerCount=r.count(WORKFLOW_LIMITS.reviewers),reviewers:WorkflowReviewer[]=[];
 for(let i=0;i<reviewerCount;i++){const lock=r.hash(),edit=r.flag(),accepted=r.flag();check(!reviewers.length||reviewers[reviewers.length-1].lock<lock,"Reviewers must be unique and sorted.");reviewers.push({lock,edit,accepted});}
 const awardCount=r.count(WORKFLOW_LIMITS.awards),awards:WorkflowAward[]=[];
 for(let i=0;i<awardCount;i++){
  const quest=Number(r.num(4)),user=r.hash(),lock=ccc.hexFrom(r.blob());script(ccc.bytesFrom(lock));const rank=Number(r.num(2)),amounts=assets.map(()=>r.num(16)),mainnetCkb=r.num(8),claimed=r.flag();
  const last=awards[awards.length-1];check(!last||last.quest<quest||last.quest===quest&&last.user<user,"Winner records must be unique and sorted.");
  check(quotas.some(q=>q.quest===quest)&&rank<=3&&(rank===0||!awards.some(a=>a.quest===quest&&a.rank===rank)),"Invalid or duplicate winner placement.");awards.push({quest,user,lock,rank,amounts,mainnetCkb,claimed});
 }
 check(r.at===bytes.length&&(concluded||!awards.length),"Invalid trailing bytes or unpublished winner records.");
 const state={owner,revision,concluded,assets,quotas,reviewers,awards};workflowTotals(state);workflowReserved(state);return state;
}
export function encodeRewardWorkflow(state:WorkflowState):ccc.Hex{
 const parts:Uint8Array[]=[];const num=(value:bigint,n:number)=>parts.push(ccc.numToBytes(uint(value,n*8),n));const flag=(value:boolean)=>{check(typeof value==="boolean","Invalid reward flag.");num(value?1n:0n,1);};const blob=(value:ccc.Hex)=>{const raw=ccc.bytesFrom(value);num(BigInt(raw.length),2);parts.push(raw);};
 parts.push(ccc.bytesFrom("CKBRWD01","utf8"));num(1n,4);parts.push(hash(state.owner));num(state.revision,8);flag(state.concluded);num(BigInt(state.assets.length),2);state.assets.forEach(blob);num(BigInt(state.quotas.length),2);
 for(const q of state.quotas){num(BigInt(q.quest),4);check(q.balances.length===state.assets.length,"Quest asset count mismatch.");q.balances.forEach(n=>num(n,16));}
 num(BigInt(state.reviewers.length),2);for(const reviewer of state.reviewers){parts.push(hash(reviewer.lock));flag(reviewer.edit);flag(reviewer.accepted);}
 num(BigInt(state.awards.length),2);for(const a of state.awards){num(BigInt(a.quest),4);parts.push(hash(a.user));blob(a.lock);num(BigInt(a.rank),2);check(a.amounts.length===state.assets.length,"Winner asset count mismatch.");a.amounts.forEach(n=>num(n,16));num(a.mainnetCkb,8);flag(a.claimed);}
 const bytes=ccc.bytesConcat(...parts);check(bytes.length<=WORKFLOW_LIMITS.bytes,"The reward state exceeds its size limit.");decodeRewardWorkflow(bytes);return ccc.hexFrom(bytes);
}
export function cloneRewardWorkflow(state:WorkflowState){return decodeRewardWorkflow(encodeRewardWorkflow(state));}
export function workflowAccess(state:WorkflowState,actor:string,admin:boolean,currentOrganizer:boolean){const owner=state.owner===actor&&currentOrganizer;const reviewer=state.reviewers.find(value=>value.lock===actor);return {owner,admin,canManageReviewers:admin||owner,canEdit:admin||owner||Boolean(reviewer?.accepted&&reviewer.edit),canAccept:Boolean(reviewer&&!reviewer.accepted),canReclaim:state.concluded&&(admin||owner)};}
function update(state:WorkflowState){const next=cloneRewardWorkflow(state);next.revision=uint(next.revision+1n,64);return next;}
export function inviteWorkflowReviewers(state:WorkflowState,values:{lock:ccc.Hex;edit:boolean}[]){const n=update(state);n.reviewers=values.map(value=>({...value,accepted:Boolean(state.reviewers.some(old=>old.lock===value.lock&&old.edit===value.edit&&old.accepted))})).sort((a,b)=>a.lock.localeCompare(b.lock));return cloneRewardWorkflow(n);}
export function acceptWorkflowReviewer(state:WorkflowState,actor:ccc.Hex){const n=update(state),reviewer=n.reviewers.find(r=>r.lock===actor);check(reviewer&&!reviewer.accepted,"There is no pending invitation for this wallet.");reviewer.accepted=true;return cloneRewardWorkflow(n);}
export function fundWorkflowQuest(state:WorkflowState,quest:number,asset:number,amount:bigint){check(!state.concluded&&amount>0n,"This campaign cannot accept that deposit.");const n=update(state),quota=n.quotas.find(q=>q.quest===quest);check(quota&&Number.isInteger(asset)&&asset>=0&&asset<n.assets.length,"Choose a current quest and asset.");quota.balances[asset]+=amount;return cloneRewardWorkflow(n);}
export function concludeRewardWorkflow(state:WorkflowState,awards:Omit<WorkflowAward,"claimed">[]){check(!state.concluded,"Results are already published.");const n=update(state);n.concluded=true;n.awards=awards.map(a=>({...a,claimed:false})).sort((a,b)=>a.quest-b.quest||a.user.localeCompare(b.user));return cloneRewardWorkflow(n);}
export function claimWorkflowAwards(state:WorkflowState,actor:ccc.Hex){check(state.concluded,"Results are not published.");const n=update(state);let count=0;for(const a of n.awards){if(!a.claimed&&a.amounts.some(amount=>amount>0n)&&script(ccc.bytesFrom(a.lock)).hash()===actor&&count<16){a.claimed=true;count++;const quota=n.quotas.find(q=>q.quest===a.quest)!;a.amounts.forEach((amount,i)=>{quota.balances[i]-=amount;});}}check(count>0,"There are no CKBoost bonuses for this wallet to claim.");return cloneRewardWorkflow(n);}
export function reclaimWorkflowUnused(state:WorkflowState){check(state.concluded,"Conclude the campaign before reclaiming funds.");const n=update(state),remaining=workflowReserved(state);check(n.quotas.some((q,i)=>q.balances.some((amount,j)=>amount>remaining[i][j])),"No unused funds remain.");n.quotas.forEach((q,i)=>{q.balances=remaining[i];});return cloneRewardWorkflow(n);}
