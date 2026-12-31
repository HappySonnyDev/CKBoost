import {creationDateInput} from "./creation-content";
import {newCreationModel} from "./creation-model";
import {encodeCampaignReviewers} from "./reviewer-access";

/** An editable test draft, never a chain result. Its caller must first require
 * the exact independent QA runtime and fresh campaign-creation authority. */
export function sectionOneRewardDraft(timeZone:string,now=Date.now()){
  const model=newCreationModel(timeZone),start=Math.floor(now/60000)*60+300,end=start+7*86400;
  Object.assign(model,{title:"CKBoost QA Rewards - Section 1",summary:"Independent Testnet creation and upfront funding acceptance",description:"Create a QA campaign with a fixed reward. Submit a Testnet transaction link for review.",start:creationDateInput(start,timeZone),end:creationDateInput(end,timeZone),categories:["QA"],scheduleInstants:{start:{value:creationDateInput(start,timeZone),timeZone,unix:start},end:{value:creationDateInput(end,timeZone),timeZone,unix:end}}});
  Object.assign(model.quests[0],{title:"Submit a Testnet transaction",description:"Share a Testnet explorer link.",points:"1",minutes:"5",rewards:[{id:1,asset:"ckb",amount:"100",count:"2"}],subtasks:[{id:1,title:"Transaction link",type:"url",description:"Submit your Testnet transaction explorer link.",evidence:"",required:true}],nextSubtaskId:2});
  return model;
}

/** Create an already-expired, unfunded QA case without touching settled cases.
 * Its initial Edit invitation remains pending until Account 2 accepts it. */
export function sectionThreeDeadlineDraft(timeZone:string,now=Date.now()){
  const model=sectionOneRewardDraft(timeZone,now),end=Math.floor(now/60000)*60-60,start=end-3600;
  Object.assign(model,{title:"CKBoost QA Rewards - Section 3 Deadline",summary:"Independent Testnet reviewer deadline acceptance",description:"This isolated QA campaign intentionally starts expired. Account 2 must accept its Edit invitation before extending the deadline. No token rewards are funded.",start:creationDateInput(start,timeZone),end:creationDateInput(end,timeZone),scheduleInstants:{start:{value:creationDateInput(start,timeZone),timeZone,unix:start},end:{value:creationDateInput(end,timeZone),timeZone,unix:end}},staff:encodeCampaignReviewers([{lock:"0x36495d2ce662042a50ff73e1be89227fa05ea044d84b954041e119d4a11e338b",permission:"edit",accepted:false}])});
  Object.assign(model.quests[0],{title:"Verify reviewer deadline access",description:"QA only: reopen the expired campaign with accepted Edit access.",rewards:[]});
  return model;
}

/** Independent zero-funded fixture for the shortfall/return-to-review case. */
export function sectionFourFundingDraft(timeZone:string,qaUdtId:string,now=Date.now()){
  if(!/^0x[0-9a-f]{64}$/i.test(qaUdtId))throw Error("A registered QAUDT asset is required for this acceptance draft.");
  const model=sectionOneRewardDraft(timeZone,now);
  Object.assign(model,{title:"CKBoost QA Rewards - Section 4 Unfunded",summary:"Independent Testnet insufficient-funding acceptance",description:"Test the missing-reward funding prompt, top up, and return to approve a real Testnet transaction link."});
  model.quests[0].rewards=[{id:1,asset:qaUdtId,amount:"100",count:"0"}];
  return model;
}
