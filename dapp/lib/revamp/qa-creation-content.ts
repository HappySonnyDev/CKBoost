import type {NostrEvent} from "@nostrify/types";
import type {CampaignDataLike} from "ssri-ckboost/types";
import {finalizeEvent, generateSecretKey} from "nostr-tools/pure";
import {CKBOOST_EVENT_KIND, decodeNevent, encodeVerifiedNevent, isValidCkboostEvent} from "@/lib/nostr/relay-core";
import {getQuestContentNeventId, unwrapStorageReference} from "@/lib/utils/campaign-nostr-content";
import {assertRewardQaRuntime} from "./reward-qa-scope";
import type {CreationStorageInput} from "./creation-publish";

// The acceptance drafts use real signed event IDs without publishing test
// copy to shared relays. Keep them outside the bounded, evictable relay cache.
function qaContentScope(){
  const {protocol,profileHash}=assertRewardQaRuntime();
  return {protocol:protocol.typeHash,prefix:`ckboost:qa:campaign-content:v1:${profileHash}:${protocol.typeHash}:`};
}

export function readQaCampaignEvent(neventId:string):NostrEvent|null{
  const pointer=decodeNevent(neventId);
  if(!pointer||pointer.relays.length)return null;
  // Other isolated profiles may also read ordinary, relay-less pointers.
  // They must not touch this QA namespace or interrupt the normal reader.
  let scope:ReturnType<typeof qaContentScope>;
  try{scope=qaContentScope();}catch{return null;}
  const {protocol,prefix}=scope;
  let raw:string|null;
  try {raw=window.localStorage.getItem(prefix+pointer.id);}
  catch {throw Error("Cannot read QA campaign content. Allow site storage in the browser used to create it and retry.");}
  if(raw===null)return null;
  // A native parse error can include the beginning of the private draft.
  const invalid="The saved QA campaign content could not be verified. Check the original browser copy before signing.";
  let event:NostrEvent;
  try {event=JSON.parse(raw);}
  catch {throw Error(invalid);}
  if(!isValidCkboostEvent(event,pointer.id)||
    !event.tags.some((tag:string[])=>tag[0]==="qa-protocol"&&tag[1]===protocol)){
    throw Error(invalid);
  }
  return event;
}

const tag = (event:NostrEvent, name:string) => event.tags.find(item=>item[0]===name)?.[1];
const invalidSource = "The original QA campaign content is incomplete or does not match this campaign. Reload it in the browser used to create it.";

// Initial publication signs all references with one draft ID before a campaign
// ID exists. Edits also bind them to the campaign ID. An unchanged cover may
// still refer to the first draft. Never infer local content from a title or URL.
function qaCampaignOrigin(campaignTypeId:string,data:CampaignDataLike,expectedProtocol:string):string|null{
  const description=readQaCampaignEvent(unwrapStorageReference(data.metadata.long_description));
  const quests=data.quests.map(quest=>readQaCampaignEvent(getQuestContentNeventId(quest)??""));
  const coverRef=unwrapStorageReference(data.metadata.image_url);
  const cover=coverRef.startsWith("nevent1")?readQaCampaignEvent(coverRef):null;
  if(!description&&!cover&&!quests.some(Boolean))return null;
  const id=campaignTypeId.toLowerCase();
  if(!description||!/^0x[0-9a-f]{64}$/.test(id)||qaContentScope().protocol!==expectedProtocol||
    tag(description,"type")!=="long_description"||!quests.length)throw Error(invalidSource);
  const source=tag(description,"campaign");
  const draft=source===id?tag(description,"qa-draft"):source;
  if(!draft?.startsWith("draft-"))throw Error(invalidSource);
  const matches=(event:NostrEvent)=>tag(event,"campaign")===source&&(source===draft||tag(event,"qa-draft")===draft);
  if(!quests.every((event,index)=>event&&matches(event)&&tag(event,"type")==="quest_content"&&
      tag(event,"meta-quest_id")===String(data.quests[index].quest_id)))throw Error(invalidSource);
  if(coverRef.startsWith("nevent1")&&(!cover||tag(cover,"type")!=="cover_image"||
    (!matches(cover)&&tag(cover,"campaign")!==draft)))throw Error(invalidSource);
  return draft;
}

export function isQaCampaignContent(campaignTypeId:string,data:CampaignDataLike,expectedProtocol:string):boolean{
  return qaCampaignOrigin(campaignTypeId,data,expectedProtocol)!==null;
}

export function saveQaCampaignEvent(input:CreationStorageInput,expectedProtocol:string,originalData?:CampaignDataLike){
  const {protocol,prefix}=qaContentScope();
  const campaign=input.campaignTypeId.toLowerCase();
  const draft=originalData?qaCampaignOrigin(campaign,originalData,expectedProtocol):null;
  if(expectedProtocol!==protocol||!(originalData?draft:campaign.startsWith("draft-"))){
    throw Error("Campaign content does not belong to this independent QA draft.");
  }
  const timestamp=Date.now();
  const event=finalizeEvent({
    kind:CKBOOST_EVENT_KIND,content:input.content,created_at:Math.floor(timestamp/1000),
    tags:[
      ["d",`ckboost-campaign-${input.campaignTypeId}-${input.contentType}-${timestamp}`],
      ["campaign",campaign],["type",input.contentType],["client","ckboost-dapp"],
      ["timestamp",String(timestamp)],["qa-protocol",protocol],
      ...(draft?[["qa-draft",draft]]:[]),
      ...Object.entries(input.metadata??{}).map(([key,value])=>["meta-"+key,value]),
    ],
  },generateSecretKey());
  const id=encodeVerifiedNevent(event.id,[]);
  try{
    window.localStorage.setItem(prefix+event.id,JSON.stringify(event));
    if(readQaCampaignEvent(id)?.content===input.content)return id;
  }catch{
    // Do not fall back to external publication or proceed to the wallet.
  }
  throw Error("Could not save and verify campaign content in this QA browser. Check available storage before signing.");
}
