import "@testing-library/jest-dom";
import {act, fireEvent, render, screen, within, waitFor} from "@testing-library/react";
import type {ReactNode} from "react";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {ccc} from "@ckb-ccc/connector-react";
import {adminCampaignApprovalFixture} from "@/lib/revamp/__tests__/admin-campaigns-fixtures";
import {adminCampaignRows} from "@/lib/revamp/admin-campaigns-model";
import {AdminCampaignsPage} from "../admin-campaigns-page";
import {AdminCampaignDetailPage} from "../admin-campaigns-detail-page";
import {RevampThemeProvider} from "../theme";

let mockFixture: ReturnType<typeof adminCampaignApprovalFixture>;
let mockRows: ReturnType<typeof adminCampaignRows>;
let mockSession: string;
const mockWallet = jest.fn();
const mockPublication = jest.fn();
const mockReadPool = jest.fn();
jest.mock("@/lib/revamp/campaign-results",()=>({
  readPublishedPool:(...args:unknown[])=>mockReadPool(...args),
}));
jest.mock("@/lib/revamp/use-campaign-results",()=>({
  ...jest.requireActual("@/lib/revamp/use-campaign-results"),
  usePublishedCampaign:(...args:unknown[])=>mockPublication(...args),
}));
const mockRejection = jest.fn();
jest.mock("@/lib/revamp/admin-registry-service",()=>({saveAdminCampaignRejection:(...args:unknown[])=>mockRejection(...args)}));

jest.mock("@ckb-ccc/connector-react", () => ({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("next/navigation", () => ({
  useSearchParams:()=>new URLSearchParams(), useRouter:()=>({replace:jest.fn()}), usePathname:()=>"/revamp/admin/campaigns",
}));
jest.mock("next/link", () => ({
  __esModule:true, default:({href, children}: {href:string; children:ReactNode}) => <a href={href}>{children}</a>,
}));
jest.mock("../admin-section-shell", () => ({AdminSectionShell:({children}:{children:ReactNode})=>children}));
jest.mock("../site-shell", () => ({RevampSiteShell:({children}:{children:ReactNode})=>children}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>({network:"testnet",protocol:{typeHash:mockFixture.scope.protocolHash}})}));
jest.mock("@/lib/providers/pending-transaction-provider",()=>({usePendingTransactions:()=>({confirmationTarget:6})}));
jest.mock("@/lib/revamp/discovery-cells",()=>({
  readDiscoveryProtocol:async()=>mockFixture.protocolCell, readDiscoveryCampaignExact:async()=>mockFixture.campaignCell,
}));
jest.mock("@/lib/revamp/use-admin-campaigns",()=>({useAdminCampaigns:()=>({
  access:"allowed", canReject:true, session:mockSession, campaigns:{data:mockRows,loading:false,error:null},
  scope:mockFixture.scope, signer:mockSigner, isCurrent:()=>true, reload:mockReload,
})}));
jest.mock("@/lib/revamp/use-admin-campaigns-content",()=>({
  useAdminCampaignContent:()=>({content:{loading:false,error:null},stats:{loading:false,error:null}}),
}));
jest.mock("@/lib/services/protocol-service",()=>({ProtocolService:class {
  async getProtocolCell(){return mockFixture.protocolCell;}
  updateProtocol=mockWallet;
}}));
const mockSigner = {
  get client(){return mockFixture.client;},
  getRecommendedAddressObj:async()=>mockFixture.address,
};
const mockReload = jest.fn();

beforeEach(()=>{
  localStorage.clear();
  window.history.replaceState(null,"","/revamp/admin/campaigns");
  mockPublication.mockReset().mockReturnValue(false);
  mockSession="admin";
  mockReload.mockClear();
  mockRejection.mockReset();
  mockFixture=adminCampaignApprovalFixture();
  mockRows=adminCampaignRows(mockFixture.scope,[mockFixture.campaign],mockFixture.now);
  mockWallet.mockReset().mockRejectedValue(Error("Stopped at mock wallet"));
});

const list = () => <QueryClientProvider client={new QueryClient()}><RevampThemeProvider><AdminCampaignsPage/></RevampThemeProvider></QueryClientProvider>;
const detail = (id:string=mockFixture.campaignId) => <RevampThemeProvider><AdminCampaignDetailPage campaignTypeId={id}/></RevampThemeProvider>;
it("keeps a rejected row out of the approval queue when the list refreshes its clock",()=>{
  mockRows=[{...mockRows[0],status:"rejected"}];
  render(list());
  expect(screen.queryByRole("button",{name:"Approve"})).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Total campaigns"}));
  expect(within(screen.getByRole("table")).getByText("Rejected")).toBeVisible();
  expect(mockWallet).not.toHaveBeenCalled();
});
it("counts an early verified publication under Completed and removes it from Active",async()=>{
  const previous=process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA="1";
  try {
    mockReadPool.mockReset().mockResolvedValue({});
    const now=Date.now();
    mockRows=[{...mockRows[0],status:"active",startAt:now-86400000,endAt:now+86400000}];
    render(list());
    fireEvent.click(screen.getByRole("button",{name:"Completed"}));
    const table=within(screen.getByRole("table"));
    expect(await table.findByText("Actual Campaign")).toBeVisible();
    expect(table.getByText("Completed")).toBeVisible();
    fireEvent.click(screen.getByRole("button",{name:"Active"}));
    expect(table.queryByText("Actual Campaign")).toBeNull();
    expect(mockReadPool).toHaveBeenCalledTimes(1);
    expect(mockWallet).not.toHaveBeenCalled();
  } finally {
    if(previous===undefined)delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
    else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA=previous;
  }
});
it("checks only listed campaigns for early publication and checks again at the isolated QA deadline",()=>{
  const previous=process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA="1";
  jest.useFakeTimers({now:mockFixture.now});
  try {
    const row=mockRows[0];
    const page=render(detail());
    expect(mockPublication).toHaveBeenLastCalledWith(mockFixture.client,mockFixture.protocolCell,undefined,row.id,false);
    mockRows=[{...row,status:"rejected"}];
    page.rerender(detail());
    expect(mockPublication).toHaveBeenLastCalledWith(mockFixture.client,mockFixture.protocolCell,undefined,row.id,false);
    mockRows=[{...row,status:"ending-soon",endAt:mockFixture.now+1500}];
    page.rerender(detail());
    expect(mockPublication).toHaveBeenLastCalledWith(mockFixture.client,mockFixture.protocolCell,row.record.cell,row.id,false);
    mockPublication.mockReturnValue(true);
    act(()=>{jest.advanceTimersByTime(1500);});
    expect(mockPublication).toHaveBeenLastCalledWith(mockFixture.client,mockFixture.protocolCell,row.record.cell,row.id,true);
    expect(screen.getByText("Concluded")).toBeVisible();
    expect(mockWallet).not.toHaveBeenCalled();
    page.unmount();
  } finally {
    jest.useRealTimers();
    if(previous===undefined) delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
    else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA=previous;
  }
});

it("requires a public reason, supports cancellation and only checks the same saved rejection after an interrupted confirmation",async()=>{
  const hash = mockFixture.protocolCell.outPoint.txHash;
  mockRejection.mockImplementationOnce(async (_scope,_signer,_record,_reason,_guard,options) => {
    options.onPending(hash);
    throw new Error("Confirmation unavailable");
  }).mockResolvedValueOnce({transactionHash:hash});
  render(detail());
  const trigger = screen.getByRole("button",{name:"Reject campaign"});
  fireEvent.click(trigger);
  const first = within(screen.getByRole("dialog",{name:"Reject campaign?"}));
  expect(first.getByRole("button",{name:"Continue to wallet"})).toBeDisabled();
  fireEvent.click(first.getByRole("button",{name:"Cancel"}));
  await waitFor(()=>expect(trigger).toHaveFocus());
  expect(mockRejection).not.toHaveBeenCalled();
  fireEvent.click(trigger);
  fireEvent.change(screen.getByRole("textbox",{name:"Reason for rejection"}),{target:{value:"  "}});
  expect(screen.getByRole("button",{name:"Continue to wallet"})).toBeDisabled();
  fireEvent.change(screen.getByRole("textbox"),{target:{value:"Missing quest details"}});
  fireEvent.click(screen.getByRole("button",{name:"Continue to wallet"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("Confirmation unavailable");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("progressbar", {name: "Campaign rejection steps"})).toHaveAttribute("aria-valuenow","3");
  expect(mockRejection.mock.calls[0][3]).toBe("Missing quest details");
  expect(mockReload).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Close"}));
  expect(screen.getByRole("button",{name:"Approve campaign"})).toBeDisabled();
  fireEvent.click(screen.getByRole("button",{name:"Check rejection"}));
  fireEvent.click(screen.getByRole("button",{name:"Check confirmation"}));
  await waitFor(()=>expect(mockReload).toHaveBeenCalledTimes(1));
  expect(mockRejection.mock.calls[1][5].confirmOnly).toBe(hash);
  expect(mockWallet).not.toHaveBeenCalled();
});
it("keeps list and detail read-only after reloading an unresolved rejection",async()=>{
  const hash=mockFixture.protocolCell.outPoint.txHash;
  const page=render(detail());
  fireEvent.click(screen.getByRole("button",{name:"Reject campaign"}));
  fireEvent.change(screen.getByRole("textbox"),{target:{value:"Missing proof"}});
  mockRejection.mockImplementationOnce(async (_scope,_signer,_record,_reason,_guard,options)=>{
    options.onPending(hash);
    throw Error("Confirmation unavailable");
  });
  fireEvent.click(screen.getByRole("button",{name:"Continue to wallet"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("Confirmation unavailable");
  page.unmount();
  mockRows=[{...mockRows[0],pendingRejection:hash}];
  const queue=render(list());
  expect(screen.queryByRole("button",{name:"Approve"})).toBeNull();
  expect(screen.getByRole("link",{name:"Check rejection"})).toHaveAttribute("href",expect.stringContaining(mockFixture.campaignId));
  queue.unmount();
  render(detail());
  expect(screen.getByRole("button",{name:"Approve campaign"})).toBeDisabled();
  fireEvent.click(screen.getByRole("button",{name:"Check rejection"}));
  expect(screen.getByText(hash)).toBeVisible();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button",{name:"Continue to wallet"})).toBeNull();
  expect(mockRejection).toHaveBeenCalledTimes(1);
  mockRejection.mockResolvedValueOnce({transactionHash:hash});
  fireEvent.click(screen.getByRole("button",{name:"Check confirmation"}));
  await waitFor(()=>expect(mockReload).toHaveBeenCalledTimes(1));
  expect(mockRejection.mock.calls[1][3]).toBe("");
  expect(mockRejection.mock.calls[1][5].confirmOnly).toBe(hash);
  expect(mockWallet).not.toHaveBeenCalled();
});
it("shows the recorded reason on the matching rejected detail and removes the actions without claiming public approval",()=>{
  const {campaignCell, campaignId, scope}=mockFixture;
  mockRows=adminCampaignRows(scope,[mockFixture.campaign],mockFixture.now,[{
    campaignId, typeHash:campaignCell.cellOutput.type!.hash(), dataHash:ccc.hashCkb(campaignCell.outputData),
    outPoint:{txHash:campaignCell.outPoint.txHash,index:"0x0"}, adminLockHash:scope.lockHash, reason:"Incomplete instructions",
  }]);
  render(detail());
  expect(screen.getByText("Incomplete instructions")).toBeVisible();
  expect(screen.queryByText("Platform approval confirmed.")).toBeNull();
  expect(screen.queryByRole("link",{name:"View public campaign"})).toBeNull();
  expect(screen.queryByRole("button",{name:"Approve campaign"})).toBeNull();
  expect(screen.queryByRole("button",{name:"Reject campaign"})).toBeNull();
});
async function preview(name:string) {
  fireEvent.click(screen.getByRole("button",{name}));
  const dialog=await screen.findByRole("dialog",{name:"Approve campaign?"});
  expect(dialog).toHaveTextContent("Actual Campaign");
  expect(dialog).toHaveTextContent(mockFixture.campaignId);
  expect(dialog).toHaveTextContent(mockFixture.scope.protocolHash);
  expect(dialog).toHaveTextContent(mockFixture.scope.lockHash);
  expect(mockWallet).not.toHaveBeenCalled();
  return within(dialog);
}

it.each([["list","Approve"],["detail","Approve campaign"]])("requires an explicit review on %s and supports cancel before signing", async (page,name)=>{
  render(page==="list"?list():detail());
  const trigger=screen.getByRole("button",{name});
  const first=await preview(name);
  fireEvent.click(first.getByRole("button",{name:"Cancel"}));
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(()=>expect(trigger).toHaveFocus());
  expect(mockWallet).not.toHaveBeenCalled();
  const second=await preview(name);
  fireEvent.keyDown(second.getByRole("button",{name:"Cancel"}),{key:"Escape"});
  await waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(()=>expect(trigger).toHaveFocus());
  expect(mockWallet).not.toHaveBeenCalled();
  const third=await preview(name);
  fireEvent.click(third.getByRole("button",{name:"Continue to wallet"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("Stopped at mock wallet");
  expect(mockWallet).toHaveBeenCalledTimes(1);
  expect(mockWallet.mock.calls[0][0].campaigns_approved).toEqual([mockFixture.campaignId]);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("retires the preview when navigating between detail IDs",async()=>{
  const page=render(detail());
  await preview("Approve campaign");
  page.rerender(detail("0x"+"1".repeat(64)));
  page.rerender(detail());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(mockWallet).not.toHaveBeenCalled();
});

it.each(["list","detail"])("recovers a saved approval on %s and shows a single checkable receipt while awaiting blocks",async page=>{
 const tx=mockFixture.transaction();
 const receipt={
   schema:"ckboost-admin-campaign-approval/v1",network:mockFixture.scope.network,
   protocolHash:mockFixture.scope.protocolHash,campaignId:mockFixture.campaignId,
   actorLockHash:mockFixture.scope.lockHash,transactionHash:tx.hash(),
 };
 localStorage.setItem("ckboost-revamp:admin-campaign-approvals:v1",JSON.stringify([receipt]));
 mockFixture.client.getTransaction=jest.fn().mockResolvedValue({status:"committed",transaction:tx,blockNumber:10n});
 mockFixture.client.getTipHeader=jest.fn().mockResolvedValue({number:14n});
 render(page==="list"?list():detail());
 fireEvent.click(await screen.findByRole("button",{name:"Check confirmation"}));
 expect(await screen.findByText("5 of 6 confirmations.")).toBeInTheDocument();
 expect(screen.getByText("Awaiting confirmation")).toBeInTheDocument();
 expect(screen.queryByRole("alert")).toBeNull();
 expect(screen.getByRole("button",{name:"Check confirmation"})).toBeEnabled();
 expect(screen.getByRole("button",{name:page==="list"?"Approve":"Approve campaign"})).toBeDisabled();
 expect(screen.getByRole("link",{name:"View transaction"})).toHaveAttribute("href",`https://pudge.explorer.nervos.org/transaction/${tx.hash()}`);
 expect(document.querySelectorAll('a[href*="/transaction/"]')).toHaveLength(1);
 expect(mockWallet).not.toHaveBeenCalled();
});

it("removes the preview when the admin session or campaign cell changes",async()=>{
  const page=render(list());
  await preview("Approve");
  mockSession="new session";
  page.rerender(list());
  expect(screen.queryByRole("dialog")).toBeNull();
  await preview("Approve");
  const cell=ccc.Cell.from({...mockFixture.campaignCell,outPoint:{txHash:mockFixture.protocolCell.outPoint.txHash,index:1}});
  mockRows=adminCampaignRows(mockFixture.scope,[{...mockFixture.campaign,cell}],mockFixture.now);
  page.rerender(list());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("alert")).toHaveTextContent(/campaign or administrator changed/i);
  expect(mockWallet).not.toHaveBeenCalled();
});

function listedCampaignWithSavedApproval(campaignId:string = mockFixture.campaignId) {
  const tx = mockFixture.transaction();
  const receipt = {
    schema:"ckboost-admin-campaign-approval/v1", network:mockFixture.scope.network,
    protocolHash:mockFixture.scope.protocolHash, campaignId,
    actorLockHash:mockFixture.scope.lockHash, transactionHash:tx.hash(),
  };
  localStorage.setItem("ckboost-revamp:admin-campaign-approvals:v1",JSON.stringify([receipt]));
  mockFixture.protocolCell = ccc.Cell.from({
    ...mockFixture.protocolCell, outPoint:{txHash:tx.hash(),index:0}, outputData:tx.outputsData[0],
  });
  mockFixture.scope.protocolCell = mockFixture.protocolCell;
  mockFixture.scope.protocol = mockFixture.approved;
  mockRows = adminCampaignRows(mockFixture.scope,[mockFixture.campaign],mockFixture.now);
  return tx;
}

it("does not present a listed campaign as confirmed before its own approval reaches the target", async () => {
  const tx = listedCampaignWithSavedApproval();
  mockFixture.client.getTransaction = jest.fn().mockResolvedValue({status:"committed",transaction:tx,blockNumber:10n});
  mockFixture.client.getTipHeader = jest.fn().mockResolvedValue({number:14n});
  render(detail());
  expect(screen.getByText("Approval pending")).toBeInTheDocument();
  expect(screen.queryByText("Platform approval confirmed.")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Check confirmation"}));
  expect(await screen.findByText("5 of 6 confirmations.")).toBeInTheDocument();
  expect(screen.queryByText("Platform approval confirmed.")).toBeNull();
  expect(screen.queryByRole("link",{name:"View public campaign"})).toBeNull();
  expect(screen.queryByRole("button",{name:"Approve campaign"})).toBeNull();
  expect(screen.getByRole("button",{name:"Check confirmation"})).toBeEnabled();
  expect(mockReload).not.toHaveBeenCalled();
  expect(mockWallet).not.toHaveBeenCalled();
});

it("keeps the public link for an approved campaign when a different campaign is pending", () => {
  listedCampaignWithSavedApproval("0x"+"7".repeat(64));
  render(detail());
  expect(screen.queryByText("Approval pending")).toBeNull();
  expect(screen.getByText("Platform approval confirmed.")).toBeInTheDocument();
  expect(screen.getByRole("link",{name:"View public campaign"})).toHaveAttribute("href",`/revamp/campaign/${mockFixture.campaignId}`);
  expect(screen.getByRole("button",{name:"Check confirmation"})).toBeEnabled();
  expect(mockWallet).not.toHaveBeenCalled();
});

it("restores a previous approval without showing its success on another campaign under review", async () => {
  const tx = listedCampaignWithSavedApproval();
  const id = "0x" + "7".repeat(64) as ccc.Hex;
  const row = mockRows[0];
  mockRows.push({...row, id, record:{...row.record, id}, status:"under-review"});
  mockFixture.client.getTransaction = jest.fn(async hash =>
    mockFixture.parents.get(ccc.hexFrom(hash)) ??
      ({status:"committed",transaction:tx,blockNumber:10n} as ccc.ClientTransactionResponse));
  mockFixture.client.getTipHeader = jest.fn().mockResolvedValue({number:15n});
  render(detail(id));
  await waitFor(()=>expect(mockReload).toHaveBeenCalledTimes(1));
  expect(screen.getByRole("button",{name:"Approve campaign"})).toBeEnabled();
  expect(screen.queryByText("Campaign approval confirmed")).toBeNull();
  expect(screen.queryByText("Approval receipt")).toBeNull();
  expect(screen.queryByRole("link",{name:tx.hash()})).toBeNull();
  expect(mockWallet).not.toHaveBeenCalled();
});

it("keeps the verified transaction alongside the approved detail after a query refresh", async () => {
  const tx = listedCampaignWithSavedApproval();
  mockFixture.client.getTransaction = jest.fn(async hash =>
    mockFixture.parents.get(ccc.hexFrom(hash)) ??
      ({status:"committed",transaction:tx,blockNumber:10n} as ccc.ClientTransactionResponse));
  mockFixture.client.getTipHeader = jest.fn().mockResolvedValue({number:15n});
  const ui = render(detail());
  fireEvent.click(await screen.findByRole("button",{name:"Check confirmation"}));
  await waitFor(()=>expect(mockReload).toHaveBeenCalledTimes(1));
  mockSession = "refreshed";
  ui.rerender(detail());
  expect(screen.queryByText("Approval pending")).toBeNull();
  expect(screen.getByText("Platform approval confirmed.")).toBeInTheDocument();
  expect(screen.getByRole("link",{name:"View public campaign"})).toHaveAttribute("href",`/revamp/campaign/${mockFixture.campaignId}`);
  expect(screen.getByRole("link",{name:tx.hash()})).toHaveAttribute("href",`https://pudge.explorer.nervos.org/transaction/${tx.hash()}`);
  expect(screen.getByText("Approval receipt")).toBeInTheDocument();
  expect(screen.queryByText("Campaign approval confirmed")).toBeNull();
  expect(screen.queryByRole("button",{name:"Check confirmation"})).toBeNull();
  expect(screen.queryByRole("button",{name:"Approve campaign"})).toBeNull();
  expect(mockWallet).not.toHaveBeenCalled();
});
