import Layout from "@/app/revamp/rewards/qa/layout";
import FundingPage from "@/app/revamp/campaign/[campaignTypeId]/funding/page";
import {notFound} from "next/navigation";
import {REWARD_QA_PROFILE,REWARD_QA_PROTOCOL} from "../reward-qa-scope";
let mockRuntime:unknown=null;
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("next/navigation",()=>({notFound:jest.fn(()=>{throw Error("404");})}));
jest.mock("@/components/revamp/completion-funding",()=>({CompletionFundingWorkspace:()=>null}));
beforeEach(()=>jest.clearAllMocks());
test.each([null,{network:"mainnet"},{network:"testnet",profileHash:"other"},{network:"testnet",profileHash:REWARD_QA_PROFILE,protocol:{typeHash:"shared"}}])("does not serve QA routes for a shared or mismatching runtime",runtime=>{
 mockRuntime=runtime;expect(()=>Layout({children:"QA page"})).toThrow("404");expect(notFound).toHaveBeenCalledTimes(1);
});
test("serves real functionality only for the exact reviewed independent QA namespace",()=>{
 mockRuntime={network:"testnet",profileHash:REWARD_QA_PROFILE,protocol:{typeHash:REWARD_QA_PROTOCOL}};expect(Layout({children:"QA page"})).toBe("QA page");expect(notFound).not.toHaveBeenCalled();
});
test("the standalone funding route is 404 outside QA even with a valid campaign link",async()=>{mockRuntime=null;await expect(FundingPage({params:Promise.resolve({campaignTypeId:`0x${"11".repeat(32)}`})})).rejects.toThrow("404");});
test("funding routes reject invalid IDs and serve the exact namespace",async()=>{mockRuntime={network:"testnet",profileHash:REWARD_QA_PROFILE,protocol:{typeHash:REWARD_QA_PROTOCOL}};await expect(FundingPage({params:Promise.resolve({campaignTypeId:"bad"})})).rejects.toThrow("404");const page=await FundingPage({params:Promise.resolve({campaignTypeId:`0x${"11".repeat(32)}`})});expect(page.props.campaignTypeId).toBe(`0x${"11".repeat(32)}`);});
