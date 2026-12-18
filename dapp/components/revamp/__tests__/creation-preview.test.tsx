import "@testing-library/jest-dom";
import {fireEvent, render, screen, within} from "@testing-library/react";
import {ccc} from "@ckb-ccc/connector-react";
import type {CampaignRewardDisplay} from "@/lib/revamp/campaign-rewards";
import {newCreationModel, newCreationQuest, type CreationQuest} from "@/lib/revamp/creation-model";
import {CREATION_CKB, CREATION_TOKEN_MAX} from "@/lib/revamp/creation-rewards";
import {CreationPreview} from "../creation-preview";
import {CreationQuestEditor} from "../creation-quest-editor";
import {RevampThemeProvider} from "../theme";

jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core").ccc}));
jest.mock("@/lib/services/udt-registry",()=>({udtRegistry:{getTokenByScriptHash:jest.fn()}}));
jest.mock("@/hooks/use-campaign-cover-image",()=>({useCampaignCoverImage:()=>({src:null})}));

const script=ccc.Script.from({codeHash:`0x${"a1".repeat(32)}`,hashType:"type",args:"0x1234"});
const display:CampaignRewardDisplay={nativeSymbol:"tCKB",token:{scriptHash:script.hash(),symbol:"QAUDT",decimals:0}};
function originalQuest(id:number):CreationQuest {
  const title=`Task ${id}`;
  return {...newCreationQuest(id),title,points:"1",
    subtasks:[{id:1,title:"Evidence",description:"",evidence:"",type:"text",required:true}],
    original:{
      quest_id:id,points:1,metadata:{title,short_description:"",long_description:"",requirements:"",difficulty:1,time_estimate:30},
      accepted_submission_user_type_ids:[],completion_deadline:100,status:0,completion_count:0,sub_tasks:[],
      rewards_on_completion:[{points_amount:0,ckb_amount:id===1?10_000_000_000n:0n,nft_assets:[],
        udt_assets:[{udt_script:script,amount:BigInt(id)}]}],
    }};
}

it("uses the supplied display for existing assets and preserves the generic fallback without it",()=>{
  const model={...newCreationModel(),quests:[originalQuest(1),originalQuest(2)]};
  const {rerender}=render(<CreationPreview model={model} display={display} underReview/>);
  expect(screen.getByText("2 Points")).toBeVisible();
  expect(screen.getByText("100 tCKB")).toBeVisible();
  expect(screen.getByText("3 QAUDT")).toBeVisible();
  rerender(<CreationPreview model={model}/>);
  expect(screen.getByText("100 CKB")).toBeVisible();
  expect(screen.getByText("3 UDT (base units)")).toBeVisible();
  expect(screen.queryByText(/QAUDT|tCKB/)).toBeNull();
});

it("keeps new campaign ranges per approval separate from upfront counts",()=>{
  const token={id:script.hash(),symbol:"QAUDT",decimals:0,max:CREATION_TOKEN_MAX};
  const model={...newCreationModel(),quests:[1,2].map(id=>({
    ...newCreationQuest(id),points:String(id),rewards:[{id:1,asset:token.id,amount:String(id),count:"20"}],
  }))};
  render(<CreationPreview model={model} fundingAssets={[CREATION_CKB,token]} display={display}/>);
  expect(screen.getByText("1–2 Points")).toBeVisible();
  expect(screen.getByText("1–2 QAUDT")).toBeVisible();
  expect(screen.queryByText("60 QAUDT")).toBeNull();
});

it.each([true,false])("shows the original per-quest assets as text when readOnly is %s",readOnly=>{
  const change=jest.fn();
  render(<RevampThemeProvider>{[1,2].map(id=><CreationQuestEditor key={id}
    quest={originalQuest(id)} index={id-1} total={2} errors={{}} disabled={false} dirty={false}
    readOnly={readOnly} display={display} rewardAssets={[CREATION_CKB]}
    onChange={change} onDelete={jest.fn()} onMove={jest.fn()}/>)}</RevampThemeProvider>);
  const first=within(screen.getByRole("region",{name:"Quest 1 editor"}));
  const second=within(screen.getByRole("region",{name:"Quest 2 editor"}));
  for(let i=0;i<2;i++){
    expect(first.getByText("100 tCKB")).toBeVisible();
    expect(first.getByText("1 QAUDT")).toBeVisible();
    expect(second.getByText("2 QAUDT")).toBeVisible();
    expect(second.queryByText(/tCKB/)).toBeNull();
    expect(screen.queryByRole("button",{name:"Add token reward"})).toBeNull();
    expect(screen.queryByLabelText(/reward \d+ (amount|asset|upfront submissions)/i)).toBeNull();
    fireEvent.click(first.getByRole("button",{name:/^(Expand|Collapse) quest 1$/}));
    fireEvent.click(second.getByRole("button",{name:/^(Expand|Collapse) quest 2$/}));
  }
  expect(change).not.toHaveBeenCalled();
});
