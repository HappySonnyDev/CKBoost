import "@testing-library/jest-dom";
import {fireEvent,render,screen,within} from "@testing-library/react";
import type {ReactNode} from "react";
import {AdminCampaignsWorkspace,type AdminCampaignsWorkspaceProps} from "../admin-campaigns";
import {AdminCampaignDetail} from "../admin-campaigns-detail";
import {ccc} from "@ckb-ccc/connector-react";
import {adminCampaignRows,parseAdminCampaignQuery} from "@/lib/revamp/admin-campaigns-model";
import {adminCampaignsFixture} from "@/lib/revamp/__tests__/admin-campaigns-fixtures";
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("next/link",()=>({__esModule:true,default:({href,children}:{href:string;children:ReactNode})=><a href={href}>{children}</a>}));
jest.mock("../ui",()=>({RevampButton:({children,variant,size,...props}:React.ButtonHTMLAttributes<HTMLButtonElement>&{variant?:string;size?:string})=><button data-size={size} data-variant={variant} {...props}>{children}</button>,RevampTag:({children}: {children:ReactNode})=><span>{children}</span>,RevampSelect:({label,value,onValueChange,options}:{label:string;value:string;onValueChange:(v:string)=>void;options:{value:string;label:string}[]})=><select aria-label={label} value={value} onChange={e=>onValueChange(e.target.value)}>{options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select>}));
function fixture():AdminCampaignsWorkspaceProps{const f=adminCampaignsFixture();return{access:"allowed",campaigns:{data:adminCampaignRows(f.scope,[f.campaign],f.now),loading:false,error:null},query:parseAdminCampaignQuery(new URLSearchParams()),onQueryChange:jest.fn(),onApprove:jest.fn(),onRetry:jest.fn(),onConnect:jest.fn()};}
it("defaults under review, preserves the full detail ID/query and displays real counts only",()=>{const p=fixture();render(<AdminCampaignsWorkspace {...p}/>);expect(screen.getByRole("combobox",{name:"Campaign status"})).toHaveValue("under-review");expect(screen.getByRole("link",{name:"View"})).toHaveAttribute("href",expect.stringContaining(p.campaigns.data![0].id));fireEvent.click(screen.getByRole("button",{name:"Approve"}));expect(p.onApprove).toHaveBeenCalledWith(p.campaigns.data![0]);expect(screen.getByTitle(`Organizer lock hash: ${p.campaigns.data![0].ownerLockHash}`)).toBeInTheDocument();});
it("supports real search/status/sort handlers and normalizes paging when filters change",()=>{const p=fixture();render(<AdminCampaignsWorkspace {...p}/>);fireEvent.change(screen.getByRole("searchbox"),{target:{value:"builder"}});expect(p.onQueryChange).toHaveBeenLastCalledWith(expect.objectContaining({search:"builder",page:1}));fireEvent.change(screen.getByRole("combobox"),{target:{value:"completed"}});expect(p.onQueryChange).toHaveBeenLastCalledWith(expect.objectContaining({status:"completed",page:1}));fireEvent.click(screen.getByRole("button",{name:"Name"}));expect(p.onQueryChange).toHaveBeenLastCalledWith(expect.objectContaining({sort:"name",direction:"asc"}));});
it("shows matched empty/error/loading separately and retries instead of fake rows",()=>{const p=fixture();p.query.status="ending-soon";const{rerender}=render(<AdminCampaignsWorkspace {...p}/>);expect(screen.getByRole("heading",{name:"No campaigns ending soon"})).toBeInTheDocument();fireEvent.click(screen.getByRole("button",{name:"View all campaigns"}));expect(p.onQueryChange).toHaveBeenCalledWith(expect.objectContaining({status:"all",search:""}));rerender(<AdminCampaignsWorkspace {...p} campaigns={{data:null,loading:false,error:"Indexer unavailable"}}/>);expect(screen.getByRole("alert")).toHaveTextContent("Indexer unavailable");fireEvent.click(screen.getByRole("button",{name:"Retry campaigns"}));expect(p.onRetry).toHaveBeenCalledTimes(1);expect(screen.queryByText("Actual Campaign")).not.toBeInTheDocument();rerender(<AdminCampaignsWorkspace {...p} campaigns={{data:null,loading:true,error:null}}/>);expect(screen.getByRole("status")).toHaveTextContent("Loading current campaigns");});
it("restricts approval to under-review rows and disables new writes outside QA",()=>{const p=fixture();const{rerender}=render(<AdminCampaignsWorkspace {...p} writeUnavailableReason="This environment is read-only."/>);expect(screen.getByRole("button",{name:"Approve"})).toBeDisabled();expect(screen.getByText("This environment is read-only.")).toBeInTheDocument();rerender(<AdminCampaignsWorkspace {...p} query={{...p.query,status:"all"}} campaigns={{data:[{...p.campaigns.data![0],status:"active"}],loading:false,error:null}}/>);expect(screen.queryByRole("button",{name:"Approve"})).not.toBeInTheDocument();expect(screen.getByRole("link",{name:"View"})).toBeInTheDocument();});
it("renders no cached campaign table to disconnected, denied or checking wallets",()=>{const p=fixture();const{rerender}=render(<AdminCampaignsWorkspace {...p} access="disconnected"/>);expect(screen.queryByRole("table")).not.toBeInTheDocument();fireEvent.click(screen.getByRole("button",{name:"Connect wallet"}));expect(p.onConnect).toHaveBeenCalledTimes(1);rerender(<AdminCampaignsWorkspace {...p} access="denied"/>);expect(screen.queryByText("Actual Campaign")).not.toBeInTheDocument();rerender(<AdminCampaignsWorkspace {...p} access="checking"/>);expect(screen.getByText("Checking administrator access…")).toBeInTheDocument();});
it("paginates real rows without hiding actions or inventing more records",()=>{const p=fixture();p.query.status="all";p.campaigns.data=Array.from({length:11},(_,i)=>({...p.campaigns.data![0],id:`0x${String(i).padStart(64,"0")}`,title:`Campaign ${i}`}));render(<AdminCampaignsWorkspace {...p}/>);expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(11);fireEvent.click(screen.getByRole("button",{name:"Next"}));expect(p.onQueryChange).toHaveBeenCalledWith(expect.objectContaining({page:2}));});
it("offers a real read-only quest tab, retains return filter, and never pretends rejection is supported",()=>{const p=fixture(),f=adminCampaignsFixture(),row=p.campaigns.data![0],onTabChange=jest.fn(),onApprove=jest.fn();const base={row,backHref:"/revamp/admin/campaigns?status=completed",tab:"overview"as const,onTabChange,onApprove,onRetryContent:jest.fn(),onRetryStats:jest.fn(),content:{data:{description:"Actual description",descriptionError:null,quests:f.campaign.data.quests,questErrors:{}},loading:false,error:null},stats:{data:null,loading:false,error:"Stats unavailable"},now:f.now};const{rerender}=render(<AdminCampaignDetail {...base}/>);expect(screen.getByRole("link",{name:"Campaign"})).toHaveAttribute("href",base.backHref);expect(screen.getByRole("button",{name:"Reject campaign"})).toBeDisabled();expect(screen.getByRole("progressbar")).toHaveAttribute("aria-label","Elapsed campaign time");fireEvent.click(screen.getByRole("button",{name:"Quests (1)"}));expect(onTabChange).toHaveBeenCalledWith("quests");rerender(<AdminCampaignDetail {...base} tab="quests"/>);expect(screen.getByRole("heading",{name:/1. Proof/})).toBeInTheDocument();
  expect(screen.getByText("Total points")).toBeVisible();
  rerender(<AdminCampaignDetail {...base} tab="quests" content={{...base.content,data:{...base.content.data,quests:f.campaign.data.quests.map(q=>({...q,sub_tasks:[]}))}}}/>);
  expect(screen.getByText(/Your response/)).toBeInTheDocument();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();fireEvent.click(screen.getByRole("button",{name:"Approve campaign"}));expect(onApprove).toHaveBeenCalledTimes(1);});

it("filters by each summary card, keeping the search and resetting to page one", () => {
  const p = fixture();
  p.query = {...p.query, search:"dev", page:5};
  render(<AdminCampaignsWorkspace {...p}/>);
  for (const [label, status] of [["Total campaigns","all"],["Under review","under-review"],["Active","active"],["Completed","completed"]]) {
    const card = screen.getByRole("button", {name:label});
    expect(card).toHaveAttribute("aria-pressed", String(status==="under-review"));
    fireEvent.click(card);
    expect(p.onQueryChange).toHaveBeenLastCalledWith({...p.query, status, page:1});
  }
});
it("shows QA completion rewards from the reviewed cell even when the quest copy omits them", () => {
  const row=fixture().campaigns.data![0], quest=row.record.data.quests[0];
  const udt_script=ccc.Script.from({codeHash:"0x"+"33".repeat(32),hashType:"type",args:"0x12"});
  const content={description:"QA",descriptionError:null,quests:[{...quest,rewards_on_completion:[]}],questErrors:{}};
  quest.rewards_on_completion=[{points_amount:0n, ckb_amount:20_000_000_000n,nft_assets:[],
    udt_assets:[{udt_script, amount:7n}]}];
  const props={row,backHref:"/revamp/admin/campaigns",tab:"quests" as const,onTabChange:jest.fn(),
    onApprove:jest.fn(),onRetryContent:jest.fn(),onRetryStats:jest.fn(),content:{data:content,loading:false,error:null},
    stats:{data:null,loading:false,error:null}};
  const {rerender}=render(<AdminCampaignDetail {...props} rewardDisplay={{nativeSymbol:"tCKB",
    token:{scriptHash:udt_script.hash(),symbol:"QAUDT",decimals:0}}}/>);
  expect(screen.getAllByText("200 tCKB")).toHaveLength(2);
  expect(screen.getAllByText("7 QAUDT")).toHaveLength(2);
  expect(screen.getByText("Rewards for completing all quests")).toBeVisible();
  rerender(<AdminCampaignDetail {...props}/>);
  expect(screen.queryByText("200 tCKB")).not.toBeInTheDocument();
  expect(screen.queryByText("7 QAUDT")).not.toBeInTheDocument();
});
