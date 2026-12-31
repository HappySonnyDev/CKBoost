import {ccc} from "@ckb-ccc/connector-react";
import {buildRewardQaDeadlineData} from "../reward-qa-deadline";
import {REWARD_QA_PROFILE} from "../reward-qa-scope";
import {readRewardQaDeadlineReceipt,saveRewardQaDeadlineReceipt,clearRewardQaDeadlineReceipt,checkRewardQaDeadlineReceipt,type RewardQaDeadlineReceipt} from "../reward-qa-receipt";
import {rewardQaFixture,h} from "./reward-qa.fixture";
let mockRuntime:unknown;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core"),ssri:{ExecutorJsonRpc:jest.fn()}}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("../creation-service",()=>({createCreationCampaignService:jest.fn()}));
jest.mock("ssri-ckboost",()=>({Campaign:jest.fn()}),{virtual:true});
jest.mock("../../../../packages/ssri-ckboost/dist",()=>({Campaign:jest.fn()}));
function fixture(){
 const f=rewardQaFixture();mockRuntime=f.runtime;
 const transaction=f.txFor(buildRewardQaDeadlineData(f.data,"2000003600",1_800_000_000));
 const receipt:RewardQaDeadlineReceipt={version:1,profileHash:REWARD_QA_PROFILE,actor:f.actorHash,campaignTypeId:f.campaignId,transactionHash:transaction.hash(),newEndSeconds:"2000003600"};
 const response={status:"committed",transaction,blockHash:h(90),blockNumber:100n};
 const getTransactionNoCache=jest.fn(async()=>response);
 const getHeaderByNumberNoCache=jest.fn(async()=>({hash:h(90)}));const getTipHeader=jest.fn(async()=>({number:105n}));
 const client={...f.client,getTransactionNoCache,getHeaderByNumberNoCache,getTipHeader} as unknown as ccc.Client;
 return {...f,client,receipt,response,getTransactionNoCache,getHeaderByNumberNoCache,getTipHeader};
}
test("isolates saved receipts by exact QA account and campaign, with fail-closed corrupt records",()=>{
 const f=fixture();saveRewardQaDeadlineReceipt(f.receipt,f.storage);expect(readRewardQaDeadlineReceipt(f.actorHash,f.campaignId,f.storage)).toEqual(f.receipt);
 expect(readRewardQaDeadlineReceipt(h(5),f.campaignId,f.storage)).toBeNull();expect(readRewardQaDeadlineReceipt(f.actorHash,h(5),f.storage)).toBeNull();
 expect(()=>saveRewardQaDeadlineReceipt(f.receipt,f.storage)).toThrow(/already saved/);
 const key=[...f.values.keys()][0];f.values.set(key,"broken JSON");expect(()=>readRewardQaDeadlineReceipt(f.actorHash,f.campaignId,f.storage)).toThrow(/invalid/);
});
test("an out-of-range timestamp cannot reach the deadline formatter or be silently discarded",()=>{
 const f=fixture();saveRewardQaDeadlineReceipt(f.receipt,f.storage);
 const key=[...f.values.keys()][0];
 const damaged=JSON.stringify({...f.receipt,newEndSeconds:"9999999999999999"});
 f.values.set(key,damaged);
 expect(()=>readRewardQaDeadlineReceipt(f.actorHash,f.campaignId,f.storage)).toThrow(/invalid/);
 expect(f.values.get(key)).toBe(damaged);
});
test("only six canonical confirmations of the exact deadline transaction finish the receipt",async()=>{
 const f=fixture();saveRewardQaDeadlineReceipt(f.receipt,f.storage);
 f.getTipHeader.mockResolvedValueOnce({number:104n});expect(await checkRewardQaDeadlineReceipt(f.client,f.receipt)).toEqual({status:"pending",confirmations:5});expect(readRewardQaDeadlineReceipt(f.actorHash,f.campaignId,f.storage)).toEqual(f.receipt);
 expect(await checkRewardQaDeadlineReceipt(f.client,f.receipt)).toEqual({status:"confirmed",confirmations:6});clearRewardQaDeadlineReceipt(f.receipt,f.storage);expect(readRewardQaDeadlineReceipt(f.actorHash,f.campaignId,f.storage)).toBeNull();
});
test("unknown, reorganized and mismatching results do not delete the saved receipt",async()=>{
 const f=fixture();saveRewardQaDeadlineReceipt(f.receipt,f.storage);
 f.getTransactionNoCache.mockResolvedValueOnce(undefined as never);expect((await checkRewardQaDeadlineReceipt(f.client,f.receipt)).status).toBe("unknown");
 f.getHeaderByNumberNoCache.mockResolvedValueOnce({hash:h(91)});expect((await checkRewardQaDeadlineReceipt(f.client,f.receipt)).status).toBe("unknown");
 await expect(checkRewardQaDeadlineReceipt(f.client,{...f.receipt,newEndSeconds:"2000003601"})).rejects.toThrow(/deadline/);
 expect(readRewardQaDeadlineReceipt(f.actorHash,f.campaignId,f.storage)).toEqual(f.receipt);
});
test("an account/page change while checking aborts without clearing or writing",async()=>{
 const f=fixture();let current=true;f.getTransactionNoCache.mockImplementation(async()=>{current=false;return f.response;});
 await expect(checkRewardQaDeadlineReceipt(f.client,f.receipt,()=>current)).rejects.toThrow(/scope/);expect(f.getHeaderByNumberNoCache).not.toHaveBeenCalled();
});
