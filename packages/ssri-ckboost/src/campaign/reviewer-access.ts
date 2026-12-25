/** Wire-compatible with contracts/reviewer-access. No wallet/runtime imports. */
export const REVIEWER_QA_PROTOCOL="0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034";
export const REVIEWER_ACCESS_MARKER="0x434b425256573032"+"00".repeat(24);
export const REVIEWER_ACCESS_LIMIT=16;
export interface CampaignReviewer {lock:string;permission:"view"|"edit";accepted:boolean}
export type CampaignReviewerPolicy={version:1;staff:string[]}|{version:2;reviewers:CampaignReviewer[]};
const check:(value:unknown,message:string)=>asserts value=(value,message)=>{if(!value)throw Error(message);};
function identity(value:string){check(typeof value==="string"&&/^0x[0-9a-f]{64}$/i.test(value)&&!/^0x0{64}$/i.test(value),"Enter a complete, nonzero reviewer lock hash.");return value.toLowerCase();}
export function decodeCampaignReviewers(words:readonly string[],protocol:string):CampaignReviewerPolicy {
 check(Array.isArray(words),"The campaign reviewer records are unavailable.");
 if(protocol.toLowerCase()!==REVIEWER_QA_PROTOCOL||words[0]?.toLowerCase()!==REVIEWER_ACCESS_MARKER)return{version:1,staff:words.filter(v=>typeof v==="string"&&/^0x[0-9a-f]{64}$/i.test(v)).map(v=>v.toLowerCase())};
 check((words.length-1)%2===0&&(words.length-1)/2<=REVIEWER_ACCESS_LIMIT,"The versioned reviewer list is malformed or oversized.");
 const reviewers:CampaignReviewer[]=[];
 for(let i=1;i<words.length;i+=2){const lock=identity(words[i]),mode=words[i+1];check(lock!==REVIEWER_ACCESS_MARKER&&(!reviewers.length||reviewers[reviewers.length-1].lock<lock)&&/^0x0[12]0[01]0{60}$/i.test(mode),"The reviewer records must be canonical, unique and sorted.");reviewers.push({lock,permission:mode.slice(2,4)==="02"?"edit":"view",accepted:mode.slice(4,6)==="01"});}
 return{version:2,reviewers};
}
export function encodeCampaignReviewers(rows:readonly CampaignReviewer[]):string[]{
 check(Array.isArray(rows)&&rows.length<=REVIEWER_ACCESS_LIMIT,"Use at most 16 reviewers.");
 const sorted=rows.map(r=>{check(r.permission==="view"||r.permission==="edit","Choose View or Edit permission.");check(typeof r.accepted==="boolean","Invalid reviewer acceptance.");return{...r,lock:identity(r.lock)};}).sort((a,b)=>a.lock.localeCompare(b.lock));
 const out=[REVIEWER_ACCESS_MARKER,...sorted.flatMap(r=>[r.lock,"0x"+(r.permission==="edit"?"02":"01")+(r.accepted?"01":"00")+"00".repeat(30)])];decodeCampaignReviewers(out,REVIEWER_QA_PROTOCOL);return out;
}
export function reviewerDraft(words:readonly string[]):CampaignReviewer[]{const policy=decodeCampaignReviewers(words,REVIEWER_QA_PROTOCOL);return policy.version===2?policy.reviewers:policy.staff.map(lock=>({lock,permission:"edit",accepted:false}));}
export function changeCampaignReviewers(before:readonly string[],rows:readonly Pick<CampaignReviewer,"lock"|"permission">[]):string[]{
 const old=decodeCampaignReviewers(before,REVIEWER_QA_PROTOCOL);
 return encodeCampaignReviewers(rows.map(r=>({...r,lock:identity(r.lock),accepted:old.version===2&&old.reviewers.some(p=>p.lock===identity(r.lock)&&p.permission===r.permission&&p.accepted)})));
}
export function acceptCampaignReviewer(before:readonly string[],actor:string):string[]{
 const policy=decodeCampaignReviewers(before,REVIEWER_QA_PROTOCOL),lock=identity(actor);check(policy.version===2,"This campaign has no versioned invitation.");const mine=policy.reviewers.find(r=>r.lock===lock);check(mine&&!mine.accepted,"This wallet has no pending invitation.");return encodeCampaignReviewers(policy.reviewers.map(r=>r.lock===lock?{...r,accepted:true}:r));
}
export function assertReviewerTransition(before:readonly string[],after:readonly string[],actor:string,manages:boolean){
 const old=decodeCampaignReviewers(before,REVIEWER_QA_PROTOCOL),next=decodeCampaignReviewers(after,REVIEWER_QA_PROTOCOL);check(!(old.version===2&&next.version!==2),"Versioned reviewer permissions cannot revert to a legacy staff list.");
 if(manages){if(next.version===2)for(const r of next.reviewers)check(!r.accepted||old.version===2&&old.reviewers.some(p=>p.lock===r.lock&&p.permission===r.permission&&p.accepted),"Only an invited wallet can accept its invitation.");return;}
 check(old.version===2&&next.version===2&&old.reviewers.length===next.reviewers.length,"Only your pending invitation may change.");let changes=0;
 for(let i=0;i<old.reviewers.length;i++){const a=old.reviewers[i],b=next.reviewers[i];if(JSON.stringify(a)!==JSON.stringify(b)){check(a.lock===identity(actor)&&a.lock===b.lock&&a.permission===b.permission&&!a.accepted&&b.accepted,"Only your pending invitation may change.");changes++;}}
 check(changes===1,"Accept exactly one pending invitation.");
}
