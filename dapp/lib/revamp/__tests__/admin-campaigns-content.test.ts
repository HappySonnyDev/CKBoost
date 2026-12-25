import {ccc} from "@ckb-ccc/connector-react";
import {readAdminCampaignContent,readAdminCampaignStats} from "../admin-campaigns-content";
import {adminCampaignsFixture} from "./admin-campaigns-fixtures";
import {buildQuestContentPayload} from "@/lib/utils/campaign-nostr-content";
import {encodeCreationDescription} from "../creation-content";
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
it("resolves referenced metadata, strips timezone comments and preserves required-response fields",async()=>{const f=adminCampaignsFixture(),quest={...f.campaign.data.quests[0],metadata:{...f.campaign.data.quests[0].metadata,long_description:"nevent1quest"},sub_tasks:[]},campaign={...f.campaign,data:{...f.campaign.data,metadata:{...f.campaign.data.metadata,long_description:"nevent1description"},quests:[quest]}};const payload=buildQuestContentPayload({...f.campaign.data.quests[0],sub_tasks:[{...f.campaign.data.quests[0].sub_tasks[0],required_response:true}as never]});const fetch=jest.fn(async ref=>ref==="nevent1description"?JSON.stringify({format:"ckboost-campaign-long-description",contentHtml:encodeCreationDescription("Actual content","Asia/Shanghai")}):JSON.stringify(payload));const result=await readAdminCampaignContent(campaign,fetch);expect(result.description).toBe("Actual content");expect((result.quests[0].sub_tasks[0]as{required_response?:boolean}).required_response).toBe(true);expect(result.questErrors).toEqual({});});
it("surfaces failed/mismatched requirements without dropping chain quests; abort prevents further reads",async()=>{const f=adminCampaignsFixture(),quest={...f.campaign.data.quests[0],metadata:{...f.campaign.data.quests[0].metadata,long_description:"nevent1quest"}},campaign={...f.campaign,data:{...f.campaign.data,metadata:{...f.campaign.data.metadata,long_description:"nevent1description"},quests:[quest]}};const fetch=jest.fn(async ref=>{if(ref==="nevent1description")throw Error("Relay read failed");return JSON.stringify({...buildQuestContentPayload(quest),quest_id:99});});const result=await readAdminCampaignContent(campaign,fetch);expect(result.descriptionError).toBe("Relay read failed");expect(result.questErrors[1]).toMatch(/match/);expect(result.quests[0]).toBe(quest);const stop=new AbortController();stop.abort();await expect(readAdminCampaignContent(campaign,fetch,stop.signal)).rejects.toThrow(/cancelled/);});
it("counts exact same-protocol retained user/quest records",async()=>{const f=adminCampaignsFixture(),search=jest.fn().mockResolvedValue({cells:[f.userCell()],lastCursor:"done"});f.scope.client.findCellsPaged=search;expect(await readAdminCampaignStats(f.scope,f.campaign)).toEqual({submissions:1,participants:1});});

it("reserves the on-chain summary for display when hosted QA lacks a legacy description", async () => {
  const {campaign} = adminCampaignsFixture();
  const original = process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  campaign.data.metadata.long_description = "nevent1legacy";
  campaign.data.metadata.short_description = "On-chain";
  const read = jest.fn(async () => { throw Object.assign(Error("Unavailable"), {code:"QA_LEGACY_DESCRIPTION_MISSING"}); });
  try {
    process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = "1";
    expect(await readAdminCampaignContent(campaign,read)).toMatchObject({
      description:"", descriptionError:{missingQaDescription:true},
    });
    expect(read).toHaveBeenCalledWith("nevent1legacy",true);
    expect(campaign.data.metadata.long_description).toBe("nevent1legacy");
    process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = "0";
    expect((await readAdminCampaignContent(campaign,read)).descriptionError).toBe("Unavailable");
  } finally {
    if (original === undefined) delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
    else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = original;
  }
});
