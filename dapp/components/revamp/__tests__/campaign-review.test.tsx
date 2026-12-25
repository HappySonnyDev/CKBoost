import "@testing-library/jest-dom";
import {act, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {ccc} from "@ckb-ccc/connector-react";
import type {CampaignDisplay} from "@/lib/utils/campaign-utils";
import {REWARD_QA_PROTOCOL} from "@/lib/revamp/reward-qa-scope";
import {readProtocolAdminRegistry, type AdminRegistrySnapshot} from "@/lib/revamp/admin-registry-service";
import {useCampaignReview} from "@/lib/revamp/use-campaign-review";
import {CampaignHero} from "../contributor-header";

jest.mock("@ckb-ccc/connector-react", () => ({ccc:jest.requireActual("@ckb-ccc/core").ccc}));
jest.mock("@/lib/revamp/admin-registry-service", () => ({readProtocolAdminRegistry:jest.fn()}));
jest.mock("@/lib/revamp/profile-model", () => ({
  makeProfileReadScope: (client:ccc.Client, protocolCell:ccc.Cell) => ({client,protocolCell}),
  withProfileDeadline: (read:(s:AbortSignal)=>Promise<unknown>,signal:AbortSignal) => read(signal),
}));
const read = jest.mocked(readProtocolAdminRegistry);
const hash = (n:string) => ("0x"+n.repeat(64)) as ccc.Hex;
const lock = {codeHash:hash("a"),hashType:"type" as const,args:"0x"};
const protocol = {cellOutput:{lock,type:{hash:()=>REWARD_QA_PROTOCOL}}} as unknown as ccc.Cell;
const client = {addressPrefix:"ckt"} as ccc.Client;
const cell = ccc.Cell.from({outPoint:{txHash:hash("b"),index:0},cellOutput:{lock,type:lock},outputData:"0x00"});
const campaign = {cell,typeId:hash("c"),title:"QA campaign",shortDescription:"",difficulty:"easy",categories:[],
  startDate:"2026-01-01T10:00:00Z",endDate:"2026-01-04T10:00:00Z"} as unknown as CampaignDisplay;
const rejection = {campaignId:campaign.typeId, outPoint:cell.outPoint, typeHash:cell.cellOutput.type!.hash(),
  dataHash:ccc.hashCkb(cell.outputData), reason:"QA submission period ended without entries."};
const snapshot = (entry = rejection) => ({available:true,cell,data:{campaignRejections:[entry]}} as unknown as AdminRegistrySnapshot);
const env = process.env;
beforeEach(() => {
  process.env = {...env,NEXT_PUBLIC_CKBOOST_ISOLATED_QA:"1",NEXT_PUBLIC_CKBOOST_ADMIN_REGISTRY:"fixture"};
  read.mockReset();
});
afterEach(() => {process.env=env;});

function Page({approved=false, data=campaign, network=client}) {
  const review = useCampaignReview(network,protocol,approved ? null : data);
  return <CampaignHero campaign={data} now={Date.parse("2026-01-02T00:00:00Z")} review={review} platformApproved={approved}/>;
}

it("shows the reviewed version's reason even without a wallet, then clears it on approval", async () => {
  read.mockResolvedValue(snapshot());
  const view=render(<Page/>);
  expect(screen.getByText("Checking status")).toBeVisible();
  expect(await screen.findByText(rejection.reason)).toBeVisible();
  expect(screen.getByText("Rejected")).toBeVisible();
  expect(screen.queryByText(/under review|contributions open|submissions are open/i)).toBeNull();
  view.rerender(<Page approved/>);
  expect(screen.getByText("Active")).toBeVisible();
  expect(screen.queryByText(rejection.reason)).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
});

it("keeps a rejected campaign reason visible above collapsed mobile details", () => {
  render(<CampaignHero campaign={campaign} now={Date.parse("2026-01-02T00:00:00Z")}
    review={{status:"rejected",reason:rejection.reason}} platformApproved={false}
    mobileDetails={<div>Mobile overview</div>}/>);
  const reason = screen.getByText(rejection.reason);
  expect(reason).toBeVisible();
  expect(reason.closest("details")).toBeNull();
  expect(screen.queryByText(/under review|contributions open|submissions are open/i)).toBeNull();
});

it.each([
  {...rejection,campaignId:hash("d")}, {...rejection,typeHash:hash("e")}, {...rejection,dataHash:hash("f")},
  {...rejection,outPoint:ccc.OutPoint.from({txHash:hash("b"),index:1})},
])("ignores an unrelated registry decision (%#)",async entry=>{
  read.mockResolvedValue(snapshot(entry));
  render(<Page/>);
  expect(await screen.findByText("Under review")).toBeVisible();
  expect(screen.queryByText(rejection.reason)).toBeNull();
});

it("keeps a failed check distinct from under review and permits read-only retry",async()=>{
  read.mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce(snapshot());
  render(<Page/>);
  const retry=await screen.findByRole("button",{name:"Retry"});
  expect(screen.queryByText("Under review")).toBeNull();
  fireEvent.click(retry);
  expect(await screen.findByText(rejection.reason)).toBeVisible();
});

it("does not apply late responses to a same-title campaign and rechecks returning tabs",async()=>{
  let resolve!:(s:AdminRegistrySnapshot)=>void;
  const old=new Promise<AdminRegistrySnapshot>(r=>{resolve=r;});
  const other={...campaign,typeId:hash("e")};
  read.mockReturnValueOnce(old).mockResolvedValueOnce(snapshot()).mockResolvedValueOnce(snapshot({...rejection,campaignId:other.typeId}));
  const view=render(<Page/>);
  await waitFor(()=>expect(read).toHaveBeenCalledTimes(1));
  view.rerender(<Page data={other}/>);
  expect(await screen.findByText("Under review")).toBeVisible();
  await act(async()=>{resolve(snapshot());await old;});
  expect(screen.queryByText("Rejected")).toBeNull();
  fireEvent(document,new Event("visibilitychange"));
  expect(await screen.findByText("Rejected")).toBeVisible();
});

it("skips reads for approved, non-Testnet and non-isolated routes",()=>{
  const view=render(<Page approved/>);
  view.rerender(<Page network={{addressPrefix:"ckb"} as ccc.Client}/>);
  delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  view.rerender(<Page/>);
  expect(screen.getByText("Under review")).toBeVisible();
  expect(read).not.toHaveBeenCalled();
});
