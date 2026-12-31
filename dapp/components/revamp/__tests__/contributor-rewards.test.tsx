import "@testing-library/jest-dom";
import {render, screen, within} from "@testing-library/react";
import {ccc} from "@ckb-ccc/connector-react";
import {ConnectedTypeID} from "ssri-ckboost/types";
import config from "@/config/qa/ckboost-testnet-admin-v4.json";
import {getIsolatedRuntime, type IsolatedRuntimeConfig} from "@/lib/ckb/isolated-runtime.mjs";
import {useContributorCampaign} from "@/lib/revamp/contributor-hooks";
import {contributorRewardDisplay} from "@/lib/revamp/contributor-rewards";
import {QA_UDT_TYPE_SCRIPT} from "@/lib/revamp/qa-udt-setup";
import {ContributorCampaignPage} from "../contributor-page";

jest.mock("@ckb-ccc/connector-react",()=>({ccc:{...jest.requireActual("@ckb-ccc/core").ccc,useCcc:()=>({})}}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:jest.fn()}));
jest.mock("@/lib/services/udt-registry",()=>({udtRegistry:{getTokenByScriptHash:jest.fn()}}));
jest.mock("@/lib/revamp/contributor-hooks",()=>({useContributorCampaign:jest.fn(),useContributorSubmit:()=>({busy:false})}));
jest.mock("@/lib/revamp/contributor-data",()=>({
  contributorQuestState:()=>({accepted:false,submission:null}),
  contributorCapabilities:()=>({isApproved:false,roles:{}}),
}));
jest.mock("@/lib/revamp/reviewer-access-code",()=>({reviewerPermissionsEnabled:()=>false}));
jest.mock("next/navigation",()=>({useRouter:()=>({}),usePathname:()=>"/revamp/campaign",useSearchParams:()=>new URLSearchParams("tab=quests")}));
jest.mock("../site-shell",()=>({RevampSiteShell:({children}:{children:React.ReactNode})=><>{children}</>}));
jest.mock("../contributor-transaction",()=>({ContributorTransactionDock:()=>null}));
jest.mock("../contributor-rich-text",()=>({ContributorRichText:()=>null}));
jest.mock("../submission-evidence",()=>({SafeEvidenceValue:()=>null}));

const runtime=config as IsolatedRuntimeConfig;
const id=`0x${"12".repeat(32)}` as ccc.Hex;
const foreign={...QA_UDT_TYPE_SCRIPT,args:id};
function cell(type:ccc.ScriptLike){
  return ccc.Cell.from({outPoint:{txHash:id,index:0},cellOutput:{lock:{codeHash:id,hashType:"type",args:"0x"},type},outputData:"0x"});
}
const protocolCell=cell(runtime.protocol.typeScript);
const campaignCell=(protocol=runtime.protocol.typeHash)=>cell({
  codeHash:runtime.current.testnet.ckboostCampaignType!.typeHash,hashType:"type",
  args:ccc.hexFrom(ConnectedTypeID.encode({type_id:id,connected_key:protocol})),
});
async function show(accepted:ccc.ScriptLike[]=[QA_UDT_TYPE_SCRIPT],otherToken=false){
  const rewardDisplay=await contributorRewardDisplay(protocolCell,campaignCell(),accepted);
  const quests=[1,2].map(n=>({
    quest_id:n,points:1n,metadata:{title:`Task ${n}`},sub_tasks:[],
    rewards_on_completion:[{points_amount:0n,nft_assets:[],ckb_amount:n===1?10_000_000_000n:0n,
      udt_assets:[{udt_script:QA_UDT_TYPE_SCRIPT,amount:BigInt(n)},
        ...(otherToken&&n===2?[{udt_script:foreign,amount:9007199254740993n}]:[])]}],
  }));
  jest.mocked(useContributorCampaign).mockReturnValue({
    rewardDisplay,quests,campaign:{typeId:id,title:"Mixed rewards",rules:[],categories:[],difficulty:"easy",quests,
      startDate:"2026-12-17T08:36:00Z",endDate:"2026-12-24T08:36:00Z"},
    protocol:{endorsers_whitelist:[]},identity:null,contentErrors:{},evidence:{},evidenceErrors:{},
  } as unknown as ReturnType<typeof useContributorCampaign>);
  render(<ContributorCampaignPage campaignTypeId={id}/>);
  return within(screen.getByRole("complementary",{name:"Campaign details"}));
}
beforeEach(()=>{jest.mocked(getIsolatedRuntime).mockReturnValue(runtime);});

it("shows aggregate funding and each quest's own assets even before approval and when collapsed",async()=>{
  const sidebar=await show();
  expect(sidebar.getByText("100 tCKB")).toBeVisible();
  expect(sidebar.getByText("3 QAUDT")).toBeVisible();
  const first=within(screen.getByRole("button",{name:/Task 1/}));
  const second=within(screen.getByRole("button",{name:/Task 2/,expanded:false}));
  expect(first.getByText("1 point")).toBeVisible();
  expect(first.getByText("100 tCKB")).toBeVisible();
  expect(first.getByText("1 QAUDT")).toBeVisible();
  expect(second.getByText("1 point")).toBeVisible();
  expect(second.getByText("2 QAUDT")).toBeVisible();
  expect(second.queryByText(/tCKB/)).toBeNull();
});
it("keeps a second script with different args separate and exact in base units",async()=>{
  const sidebar=await show([QA_UDT_TYPE_SCRIPT,foreign],true);
  expect(sidebar.getByText("3 QAUDT")).toBeVisible();
  expect(sidebar.getByText("9,007,199,254,740,993 UDT (base units)")).toBeVisible();
});
it("does not recognize the QA token when the Protocol accepts only a different script",async()=>{
  const sidebar=await show([foreign]);
  expect(sidebar.getByText("100 tCKB")).toBeVisible();
  expect(sidebar.getByText("3 UDT (base units)")).toBeVisible();
  expect(screen.queryByText(/QAUDT/)).toBeNull();
});
it("preserves generic units outside the QA runtime",async()=>{
  jest.mocked(getIsolatedRuntime).mockReturnValue(null);
  const sidebar=await show();
  expect(sidebar.getByText("100 CKB")).toBeVisible();
  expect(sidebar.getByText("3 UDT (base units)")).toBeVisible();
  expect(screen.queryByText(/QAUDT|tCKB/)).toBeNull();
});
it("rejects foreign campaign connections, protocol cells and profiles",async()=>{
  const accepted=[QA_UDT_TYPE_SCRIPT];
  expect(await contributorRewardDisplay(protocolCell,campaignCell(id),accepted)).toBeUndefined();
  expect(await contributorRewardDisplay(cell(foreign),campaignCell(),accepted)).toBeUndefined();
  jest.mocked(getIsolatedRuntime).mockReturnValue({...runtime,profileHash:id});
  expect(await contributorRewardDisplay(protocolCell,campaignCell(),accepted)).toBeUndefined();
});
