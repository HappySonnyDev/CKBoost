/** @jest-environment node */
import {fetchNeventWithCache} from "@/lib/nostr/browser-fetch";
import type {CampaignDataLike} from "ssri-ckboost/types";
import {getCachedNostrEvent} from "@/lib/nostr/event-cache";
import {installMemoryStorage} from "@/lib/nostr/memory-storage.test-helper";
import {decodeNevent} from "@/lib/nostr/relay-core";
import {isQaCampaignContent,readQaCampaignEvent,saveQaCampaignEvent} from "../qa-creation-content";
import {assertRewardQaRuntime} from "../reward-qa-scope";

jest.mock("../reward-qa-scope",()=>({
  assertRewardQaRuntime:jest.fn(()=>({protocol:{typeHash:"qa-protocol"},profileHash:"qa-profile"})),
}));

const storage=installMemoryStorage();
const input={campaignTypeId:"draft-sample",contentType:"quest_content" as const,content:"QA instructions",metadata:{quest_id:"1"}};
const initial=process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
beforeEach(()=>{storage.clear();process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA="1";});
afterEach(()=>{
  if(initial===undefined)delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA=initial;
  jest.restoreAllMocks();
});

it("recovers signed quest content without relying on the relay cache or contacting a relay",async()=>{
  const neventId=saveQaCampaignEvent(input,"qa-protocol");
  const {id,relays}=decodeNevent(neventId)!;
  expect(relays).toEqual([]);
  expect(getCachedNostrEvent(id)).toBeNull();
  const nostr={event:jest.fn(),query:jest.fn()};
  const result=await fetchNeventWithCache({nostr,neventId,configuredRelays:["wss://example.test"]});
  expect(result).toMatchObject({source:"local",event:{id,content:input.content},relayAttempts:[]});
  expect(result.event.tags).toContainEqual(["meta-quest_id","1"]);
  expect(nostr.event).not.toHaveBeenCalled();
  expect(nostr.query).not.toHaveBeenCalled();
  delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  await expect(fetchNeventWithCache({nostr:null,neventId,configuredRelays:[]})).rejects.toMatchObject({code:"relay_unavailable"});
});
it("blocks a different protocol, an existing campaign and failed local writes",()=>{
  expect(()=>saveQaCampaignEvent(input,"wrong")).toThrow(/independent QA/);
  expect(()=>saveQaCampaignEvent({...input,campaignTypeId:"existing"},"qa-protocol")).toThrow(/independent QA/);
  expect(storage.length).toBe(0);
  jest.spyOn(storage,"setItem").mockImplementation(()=>{throw Error("quota");});
  expect(()=>saveQaCampaignEvent(input,"qa-protocol")).toThrow(/storage/);
});
it("reports unreadable browser storage without showing saved text or falling back to a relay",async()=>{
  const pointer=saveQaCampaignEvent(input,"qa-protocol");
  const nostr={event:jest.fn(),query:jest.fn()};
  const fetchLocal=()=>fetchNeventWithCache({nostr,neventId:pointer,configuredRelays:["wss://example.test"]});
  storage.setItem(storage.key(0)!,"private draft missing JSON");
  await expect(fetchLocal()).rejects.toThrow(/^The saved QA campaign content could not be verified\./);
  jest.spyOn(storage,"getItem").mockImplementation(()=>{throw new DOMException("Blocked","SecurityError");});
  await expect(fetchLocal()).rejects.toThrow(/allow site storage/i);
  expect(nostr.event).not.toHaveBeenCalled();
  expect(nostr.query).not.toHaveBeenCalled();
});
it("rejects altered events instead of using them for the launch",()=>{
  const pointer=saveQaCampaignEvent(input,"qa-protocol");
  const event=readQaCampaignEvent(pointer)!;
  storage.setItem(storage.key(0)!,JSON.stringify({...event,content:"not authorized"}));
  expect(()=>readQaCampaignEvent(pointer)).toThrow(/verified/);
});
it("leaves other isolated profiles on the ordinary reader and refuses writes",async()=>{
  const pointer=saveQaCampaignEvent(input,"qa-protocol");
  await jest.mocked(assertRewardQaRuntime).withImplementation(()=>{throw Error("wrong profile");},async()=>{
    expect(readQaCampaignEvent(pointer)).toBeNull();
    await expect(fetchNeventWithCache({nostr:null,neventId:pointer,configuredRelays:[]})).rejects.toMatchObject({code:"relay_unavailable"});
    expect(()=>saveQaCampaignEvent(input,"qa-protocol")).toThrow("wrong profile");
  });
});

const campaignId="0x"+"ab".repeat(32);
const otherId="0x"+"cd".repeat(32);
function original(draft="draft-sample"){
  const save=(contentType:"long_description"|"cover_image"|"quest_content",quest=0)=>
    saveQaCampaignEvent({campaignTypeId:draft,contentType,content:"QA copy",metadata:{quest_id:String(quest)}},"qa-protocol");
  return {
    metadata:{long_description:save("long_description"),image_url:save("cover_image")},
    quests:[1,2].map(quest_id=>({quest_id,metadata:{long_description:save("quest_content",quest_id)}})),
  } as unknown as CampaignDataLike;
}

it("recognizes previously signed drafts and binds every subsequent edit to the current campaign without a relay",async()=>{
  const data=original();
  const before=storage.length;
  expect(isQaCampaignContent(campaignId,data,"qa-protocol")).toBe(true);
  expect(storage.length).toBe(before);
  const save=(contentType:"long_description"|"quest_content",quest=0)=>
    saveQaCampaignEvent({campaignTypeId:campaignId,contentType,content:"Edited QA copy",metadata:{quest_id:String(quest)}},"qa-protocol",data);
  const updated={
    ...data,metadata:{...data.metadata,long_description:save("long_description")},
    quests:data.quests.map(q=>({...q,metadata:{...q.metadata,long_description:save("quest_content",Number(q.quest_id))}})),
  };
  expect(isQaCampaignContent(campaignId,updated,"qa-protocol")).toBe(true);
  expect(()=>isQaCampaignContent(otherId,updated,"qa-protocol")).toThrow(/does not match/);
  expect(()=>saveQaCampaignEvent({...input,campaignTypeId:otherId},"qa-protocol",updated)).toThrow(/does not match/);
  const neventId=saveQaCampaignEvent({...input,campaignTypeId:campaignId},"qa-protocol",updated);
  const nostr={event:jest.fn(),query:jest.fn()};
  const result=await fetchNeventWithCache({nostr,neventId,configuredRelays:["wss://example.test"]});
  expect(result.source).toBe("local");
  expect(result.event.tags).toContainEqual(["campaign",campaignId]);
  expect(result.event.tags).toContainEqual(["qa-draft","draft-sample"]);
  expect(nostr.event).not.toHaveBeenCalled();
  expect(nostr.query).not.toHaveBeenCalled();
});

it("leaves other campaigns on their existing content path and refuses to write without local proof",()=>{
  const data=original();
  const ordinary={...data,metadata:{...data.metadata,long_description:"Inline campaign",image_url:""},quests:[]};
  expect(isQaCampaignContent(campaignId,ordinary,"qa-protocol")).toBe(false);
  expect(isQaCampaignContent(campaignId,{...data,metadata:{...data.metadata,image_url:""}},"qa-protocol")).toBe(true);
  expect(()=>saveQaCampaignEvent({...input,campaignTypeId:campaignId},"qa-protocol",ordinary)).toThrow(/independent QA/);
  expect(()=>saveQaCampaignEvent({...input,campaignTypeId:campaignId},"qa-protocol")).toThrow(/independent QA/);
  expect(()=>isQaCampaignContent(campaignId,data,"wrong")).toThrow(/does not match/);
  storage.clear();
  expect(()=>saveQaCampaignEvent({...input,campaignTypeId:campaignId},"qa-protocol",data)).toThrow(/independent QA/);
});

it("fails closed when the original signed content is partially missing, misassigned or mixed with another draft",()=>{
  const data=original(),other=original("draft-different");
  for(const candidate of [
    {...data,metadata:{...data.metadata,long_description:"Unknown"}},
    {...data,metadata:{...data.metadata,image_url:"nevent1missing"}},
    {...data,metadata:{...data.metadata,image_url:other.metadata.image_url}},
    {...data,quests:other.quests},
    {...data,quests:[{...data.quests[0],quest_id:2}]},
  ]){
    expect(()=>isQaCampaignContent(campaignId,candidate,"qa-protocol")).toThrow(/does not match/);
  }
  const event=readQaCampaignEvent(data.quests[0].metadata.long_description)!;
  storage.removeItem(`ckboost:qa:campaign-content:v1:qa-profile:qa-protocol:${event.id}`);
  expect(()=>isQaCampaignContent(campaignId,data,"qa-protocol")).toThrow(/incomplete/);
});
