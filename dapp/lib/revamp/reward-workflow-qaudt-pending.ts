import {REWARD_QA_PROFILE} from "./reward-qa-scope";
export const workflowQaudtResultsReceiptKey=(id:string,actor:string)=>`ckboost:workflow-results-qaudt:${REWARD_QA_PROFILE}:${id}:${actor}`;
export function assertNoPendingQaudtResults(id:string,actor:string){
 if(typeof localStorage!=="undefined"&&localStorage.getItem(workflowQaudtResultsReceiptKey(id,actor))!==null)throw Error("A token result signature is saved. Confirm it on the token results page before another reward action.");
}
