jest.mock("@ckb-ccc/connector-react", () => ({ccc: {...jest.requireActual("@ckb-ccc/core"), useSigner:()=>mockSigner}}));
jest.mock("@/lib/revamp/community-tipping-transactions",()=>({
  communityTipTransport:{read:jest.fn(),sign:jest.fn(),broadcast:jest.fn()},
  readCommunityTipCapability:jest.fn(),prepareCommunityTipAction:jest.fn(),confirmCommunityTipAction:jest.fn(),
}));
let mockDescription: string | null = null;
jest.mock("@/lib/revamp/use-tipping-description",()=>({useTippingDescription:()=>({data:mockDescription,local:true,isPending:false,error:null,refetch:jest.fn()})}));
import React from "react";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {communityTipTransport,confirmCommunityTipAction,readCommunityTipCapability,type CommunityTipReceipt} from "@/lib/revamp/community-tipping-transactions";
import {adminUsersFixture} from "@/lib/revamp/__tests__/admin-users-fixtures";
import {act,fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {renderToString} from "react-dom/server.node";
import {AdminTippingWorkspace,TipFundingModal,TipProposalForm,TipProposalDetail,TipSettingsForm,TipPendingConfirmation,type AdminTippingState} from "../admin-tipping";
import type {AdminTipRow} from "@/lib/revamp/admin-tipping-model";
import {RevampThemeProvider} from "../theme";
import actualCapacityProof from "@/lib/revamp/__tests__/fixtures/tip-create-016c-invalid-capacity-proof.json";
import actualPublicTransaction from "@/lib/revamp/__tests__/fixtures/tip-create-016c-public.json";

jest.mock("@/lib/revamp/use-admin-tipping",()=>({useAdminTipping:jest.fn()}));
const push=jest.fn();
jest.mock("next/navigation",()=>({useRouter:()=>({push}),useSearchParams:()=>new URLSearchParams()}));
jest.mock("next/link",()=>({__esModule:true,default:({children,prefetch,...props}:React.PropsWithChildren<{prefetch?:boolean;href:string}>)=><a {...props}>{children}</a>}));
const hash=(n:number):`0x${string}`=>`0x${n.toString(16).padStart(64,"0")}`;
const {scope:reviewScope,userCell}=adminUsersFixture();
const mockSigner={getRecommendedAddressObj:async()=>({script:{hash:()=>reviewScope.lockHash}})};
function state(overrides:Partial<AdminTippingState>={}):AdminTippingState {
  return {scopeKey:"offline-ui-scope",access:"allowed",error:null,isAdmin:true,canManage:true,canApprove:true,detailMode:false,supportUnavailableReason:null,rows:[],recordsLoading:false,recordsError:null,selected:null,pool:{ckb:10000000000n,udts:[],cells:[]},poolLoading:false,poolError:null,
    adminLockHashes:[hash(1)],assets:[{id:"points",kind:"points",symbol:"Points",decimals:0},{id:"ckb",kind:"ckb",symbol:"CKB",decimals:8}],settings:{expirationSeconds:"2592000",approverLockHashes:[],thresholdsShannons:[]},
    settingsAvailable:false,settingsUnavailableReason:"Final reviewed QA upgrade required.",pendingReceipt:null,pendingReceiptError:null,archivedCapacityDiagnostic:null,checkPendingConfirmation:jest.fn().mockResolvedValue(hash(3)),archiveInvalidPending:jest.fn(),history:null,historyLoading:false,historyError:null,viewerLockHash:hash(1),people:new Map(),operation:null,
    approve:jest.fn(),createProposal:jest.fn().mockResolvedValue(hash(2)),fund:jest.fn().mockResolvedValue(hash(3)),saveSettings:jest.fn(),walletBalance:jest.fn().mockResolvedValue(100000000000n),resolveApprover:jest.fn(),
    onConnect:jest.fn(),onRetry:jest.fn(),onRefresh:jest.fn(),onRefreshHistory:jest.fn(),...overrides} as unknown as AdminTippingState;
}
function mount(children:React.ReactNode){return render(<RevampThemeProvider>{children}</RevampThemeProvider>);}
beforeEach(()=>{push.mockClear();localStorage.clear();mockDescription=null;});
test("opening a disconnected workspace never starts admin actions or shows pool data",()=>{
  const model=state({access:"disconnected"});mount(<AdminTippingWorkspace state={model}/>);
  expect(screen.getByRole("heading",{name:"Connect your administrator wallet"})).toBeInTheDocument();
  expect(screen.queryByText("Community tip pool")).not.toBeInTheDocument();expect(model.fund).not.toHaveBeenCalled();expect(model.createProposal).not.toHaveBeenCalled();
});
test("empty or all-zero proposal rewards cannot request a wallet signature",async()=>{
  const model=state();mount(<TipProposalForm state={model}/>);
  fireEvent.change(screen.getByLabelText("Proposal title"),{target:{value:"QA contribution"}});
  fireEvent.change(screen.getByLabelText("Recipient CKB address"),{target:{value:"ckt1qa-recipient"}});
  fireEvent.change(screen.getByLabelText("Contribution summary"),{target:{value:"Test contribution"}});
  fireEvent.change(screen.getByLabelText("Reward 1 amount"),{target:{value:"0"}});
  fireEvent.click(screen.getByRole("button",{name:"Submit for review"}));
  expect(await screen.findByText("Add at least one reward with an amount greater than zero.")).toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();expect(model.createProposal).not.toHaveBeenCalled();
});
test("a valid proposal requires a concrete review and one explicit confirmation",async()=>{
  const model=state();mount(<TipProposalForm state={model}/>);
  fireEvent.change(screen.getByLabelText("Proposal title"),{target:{value:"QA contribution"}});
  fireEvent.change(screen.getByLabelText("Recipient CKB address"),{target:{value:"ckt1qa-recipient"}});
  fireEvent.change(screen.getByLabelText("Contribution summary"),{target:{value:"Test contribution"}});
  fireEvent.change(screen.getByLabelText("Reward 1 amount"),{target:{value:"100"}});
  fireEvent.click(screen.getByRole("button",{name:"Submit for review"}));
  const dialog=await screen.findByRole("dialog");expect(within(dialog).getByText("ckt1qa-recipient")).toBeInTheDocument();expect(model.createProposal).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button",{name:"Confirm & sign"}));
  await waitFor(()=>expect(model.createProposal).toHaveBeenCalledTimes(1));
  expect(model.createProposal).toHaveBeenCalledWith(expect.not.objectContaining({expirationSeconds: expect.anything()}));
  await waitFor(()=>expect(push).toHaveBeenCalledWith(`/revamp/admin/tipping/${hash(2)}`));
});
test.each([false,true])("proposal feedback deduplicates identical errors but preserves distinct errors (distinct=%s)",async distinct=>{
  const failure="Contract code verification timed out.",operationError=distinct?"A different saved transaction needs confirmation.":failure;
  const model=state();model.createProposal=jest.fn(async()=>{model.operation={key:"offline-ui-scope",phase:"error",error:operationError};throw new Error(failure);});
  mount(<TipProposalForm state={model}/>);
  fireEvent.change(screen.getByLabelText("Proposal title"),{target:{value:"QA contribution"}});fireEvent.change(screen.getByLabelText("Recipient CKB address"),{target:{value:"ckt1qa-recipient"}});fireEvent.change(screen.getByLabelText("Contribution summary"),{target:{value:"Test contribution"}});fireEvent.change(screen.getByLabelText("Reward 1 amount"),{target:{value:"102"}});
  fireEvent.click(screen.getByRole("button",{name:"Submit for review"}));const dialog=await screen.findByRole("dialog");fireEvent.click(within(dialog).getByRole("button",{name:"Confirm & sign"}));
  const retry=within(await screen.findByRole("dialog"));
  await waitFor(()=>expect(retry.getAllByRole("alert")).toHaveLength(distinct?2:1));
  expect(retry.getAllByText(failure)).toHaveLength(1);if(distinct)expect(retry.getByText(operationError)).toBeInTheDocument();expect(model.createProposal).toHaveBeenCalledTimes(1);
});
test("preparation status does not tell the user a wallet signature was already requested",()=>{
  const model=state({operation:{key:"offline-ui-scope",phase:"preparing"}});mount(<TipProposalForm state={model}/>);
  expect(screen.getByRole("status")).toHaveTextContent("Preparing the transaction and verifying current protocol permissions");expect(screen.queryByText(/Follow any wallet prompts/)).not.toBeInTheDocument();expect(model.createProposal).not.toHaveBeenCalled();
});
test("funding reads an unavailable wallet balance as unknown and never deposits on open",async()=>{
  const model=state({walletBalance:jest.fn().mockRejectedValue(new Error("RPC timeout"))});mount(<TipFundingModal state={model} onClose={jest.fn()}/>);
  expect(await screen.findByText("Wallet balance unavailable.")).toBeInTheDocument();expect(screen.queryByText(/Wallet balance: 0/)).not.toBeInTheDocument();expect(model.fund).not.toHaveBeenCalled();
  expect(screen.getByRole("button",{name:"Add funds"})).toBeDisabled();
});
test("a deposit is submitted once and only closes after confirmation resolves",async()=>{
  let resolve:((value:`0x${string}`)=>void)|undefined;const onClose=jest.fn(),fund=jest.fn(()=>new Promise<`0x${string}`>(done=>{resolve=done;})),model=state({fund});
  mount(<TipFundingModal state={model} onClose={onClose}/>);
  await screen.findByText("Wallet balance: 1,000 CKB");
  fireEvent.change(screen.getByLabelText("Funding amount"),{target:{value:"100"}});fireEvent.click(screen.getByRole("button",{name:"Add funds"}));
  expect(fund).toHaveBeenCalledTimes(1);expect(onClose).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button",{name:"Add funds"})).toBeNull();
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow","0");
  fireEvent.click(screen.getByRole("button",{name:"Minimize signing progress"}));
  expect(fund).toHaveBeenCalledTimes(1);
  resolve!(hash(3));await waitFor(()=>expect(onClose).toHaveBeenCalledTimes(1));
});
test("an undeployed independent settings capability cannot save changes or alter Organizer roles",()=>{
  const model=state();mount(<TipSettingsForm state={model}/>);
  expect(screen.getByText(/Final reviewed QA upgrade required/)).toBeInTheDocument();
  expect(screen.getByRole("button",{name:"Add rule"})).toBeDisabled();
  expect(screen.queryByRole("button",{name:"Save changes"})).not.toBeInTheDocument();
  expect(model.saveSettings).not.toHaveBeenCalled();
});
test("loading the registry does not temporarily show an Organizer as a tip approver",()=>{
  const settings={expirationSeconds:"2592000",thresholdsShannons:[],approverLockHashes:[hash(3)]};
  mount(<TipSettingsForm state={state({settings,settingsChecking:true})}/>);
  expect(screen.getByText("Checking tip settings…")).toBeInTheDocument();
  expect(screen.queryByRole("button",{name:/Remove approver/})).not.toBeInTheDocument();
});
test("removing the final approver names the wallet, warns about unavailable approvals and preserves other fields",async()=>{
  const settings={expirationSeconds:"2592000",thresholdsShannons:["100000000000","500000000000","1000000000000"],approverLockHashes:[hash(3)]};
  const saveSettings=jest.fn().mockResolvedValue(undefined);
  mount(<TipSettingsForm state={state({settingsAvailable:true,settings,saveSettings})}/>);
  fireEvent.click(screen.getByRole("button",{name:"Remove approver "+hash(3)}));
  fireEvent.click(screen.getByRole("button",{name:"Save changes"}));
  const preview=within(await screen.findByRole("dialog"));
  expect(preview.getByText("Removing")).toBeInTheDocument();
  expect(preview.getByText(hash(3))).toBeInTheDocument();
  expect(preview.getByText("None")).toBeInTheDocument();
  expect(preview.getByText(/1000 CKB or more need at least 2 approvals/)).toBeInTheDocument();
  expect(saveSettings).not.toHaveBeenCalled();
  fireEvent.click(preview.getByRole("button",{name:"Confirm & sign"}));
  await waitFor(()=>expect(saveSettings).toHaveBeenCalledWith({expirationDays:"30",thresholdsCkb:["1000","5000","10000"],approverLockHashes:[]},settings));
});
test("editing one threshold previews the unchanged approvers, expiry and other rules before signing",async()=>{
  const settings={expirationSeconds:"2592000",thresholdsShannons:["100000000000","500000000000","1000000000000"],approverLockHashes:[hash(3)]};
  const saveSettings=jest.fn().mockResolvedValue(undefined);
  mount(<TipSettingsForm state={state({settingsAvailable:true,settings,saveSettings})}/>);
  fireEvent.click(screen.getByRole("button",{name:"Edit rule 1"}));
  expect(screen.getByRole("button",{name:"Remove rule 2"})).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Rule 1 threshold"),{target:{value:"100"}});
  fireEvent.click(screen.getByRole("button",{name:"Save rule"}));
  fireEvent.click(screen.getByRole("button",{name:"Save changes"}));
  const preview=within(await screen.findByRole("dialog"));
  expect(preview.getByText("100, 5000, 10000")).toBeInTheDocument();
  expect(preview.getByText("1000 CKB")).toBeInTheDocument();
  expect(preview.getByText("100 CKB · 2 approvals")).toBeInTheDocument();
  expect(preview.getByText(/open and new proposals/)).toBeInTheDocument();
  expect(preview.getByText("30 days")).toBeInTheDocument();
  expect(preview.getByText(hash(3))).toBeInTheDocument();
  expect(saveSettings).not.toHaveBeenCalled();
  fireEvent.click(preview.getByRole("button",{name:"Confirm & sign"}));
  await waitFor(()=>expect(saveSettings).toHaveBeenCalledWith({expirationDays:"30",thresholdsCkb:["100","5000","10000"],approverLockHashes:[hash(3)]},settings));
});
test("the first rule can be cancelled without leaving an empty table or a pending policy change",()=>{
  const settings={expirationSeconds:"2592000",thresholdsShannons:[],approverLockHashes:[hash(3)]};
  const saveSettings=jest.fn();
  mount(<TipSettingsForm state={state({settingsAvailable:true,settings,saveSettings})}/>);
  expect(screen.getByRole("heading",{name:"No approval rules yet"})).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Add rule"}));
  const table=within(screen.getByRole("table",{name:"Approval rules"}));
  expect(table.getByRole("columnheader",{name:"Tip amount reaches (CKB)"})).toBeInTheDocument();
  fireEvent.change(table.getByLabelText("Rule 1 threshold"),{target:{value:"200"}});
  fireEvent.click(table.getByRole("button",{name:"Cancel"}));
  expect(screen.queryByRole("table")).not.toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Save changes"})).not.toBeInTheDocument();
  expect(saveSettings).not.toHaveBeenCalled();
});
test("removing the first new rule returns an empty policy to its unchanged state without a signature",()=>{
  const settings={expirationSeconds:"2592000",thresholdsShannons:[],approverLockHashes:[hash(3)]};
  const saveSettings=jest.fn();
  mount(<TipSettingsForm state={state({settingsAvailable:true,settings,saveSettings})}/>);
  expect(screen.getByRole("heading",{name:"No approval rules yet"})).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Add rule"}));
  fireEvent.change(screen.getByLabelText("Rule 1 threshold"),{target:{value:"200"}});
  fireEvent.click(screen.getByRole("button",{name:"Save rule"}));
  const table=within(screen.getByRole("table",{name:"Approval rules"}));
  expect(table.getByText("200")).toBeVisible();
  expect(table.getByText("2 approvals")).toBeVisible();
  expect(screen.getByRole("button",{name:"Save changes"})).toBeEnabled();
  fireEvent.click(table.getByRole("button",{name:"Remove rule 1"}));
  expect(screen.getByRole("heading",{name:"No approval rules yet"})).toBeVisible();
  expect(screen.queryByRole("table")).not.toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Save changes"})).not.toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Cancel changes"})).not.toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(saveSettings).not.toHaveBeenCalled();
});
test("cancelling an invalid threshold restores it and keeps earlier policy edits for review",async()=>{
  const settings={expirationSeconds:"2592000",thresholdsShannons:["100000000000","500000000000"],approverLockHashes:[hash(3)]};
  const saveSettings=jest.fn();
  mount(<TipSettingsForm state={state({settingsAvailable:true,settings,saveSettings})}/>);
  fireEvent.click(screen.getByRole("button",{name:"Remove rule 2"}));
  fireEvent.click(screen.getByRole("button",{name:"Edit rule 1"}));
  fireEvent.change(screen.getByLabelText("Rule 1 threshold"),{target:{value:"invalid"}});
  fireEvent.click(screen.getByRole("button",{name:"Save rule"}));
  expect(screen.getByRole("alert")).toBeInTheDocument();
  expect(screen.getByRole("button",{name:"Save changes"})).toBeDisabled();
  fireEvent.click(screen.getByRole("button",{name:"Cancel"}));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Save changes"}));
  const preview=within(await screen.findByRole("dialog"));
  expect(preview.getByText("1000")).toBeInTheDocument();
  expect(preview.getByText(hash(3))).toBeInTheDocument();
  expect(saveSettings).not.toHaveBeenCalled();
});
test("saving the original rule value releases the snapshot so a refreshed policy is visible",()=>{
  const settings={expirationSeconds:"2592000",thresholdsShannons:["100000000000"],approverLockHashes:[hash(3)]};
  const model=state({settingsAvailable:true,settings});
  const {rerender}=mount(<TipSettingsForm state={model}/>);
  fireEvent.click(screen.getByRole("button",{name:"Edit rule 1"}));
  const fresh={...model,settings:{...settings,thresholdsShannons:["500000000000"]}};
  rerender(<RevampThemeProvider><TipSettingsForm state={fresh}/></RevampThemeProvider>);
  expect(screen.getByLabelText("Rule 1 threshold")).toHaveValue("1000");
  fireEvent.click(screen.getByRole("button",{name:"Save rule"}));
  expect(screen.queryByRole("button",{name:"Save changes"})).not.toBeInTheDocument();
  expect(screen.getByRole("table")).toHaveTextContent("5,000");
  expect(model.saveSettings).not.toHaveBeenCalled();
});
test("an approver lookup cannot overwrite intervening rule edits or run twice", async()=>{
  const settings={expirationSeconds:"2592000",thresholdsShannons:["100000000000"],approverLockHashes:[hash(3)]};
  let finish!: (value:{lockHash:`0x${string}`;address:null})=>void;
  const resolveApprover=jest.fn(()=>new Promise<{lockHash:`0x${string}`;address:null}>(resolve=>{finish=resolve;}));
  const model=state({settingsAvailable:true,settings,resolveApprover});
  mount(<TipSettingsForm state={model}/>);
  fireEvent.change(screen.getByLabelText("New tip approver"),{target:{value:"ckt1-example"}});
  const add=screen.getByRole("button",{name:"Add approver"});
  act(()=>{add.click();add.click();});
  expect(resolveApprover).toHaveBeenCalledTimes(1);
  const remove=screen.getByRole("button",{name:"Remove rule 1"});
  expect(remove).toBeDisabled();
  await act(async()=>finish({lockHash:hash(4),address:null}));
  expect(remove).toBeEnabled();
  fireEvent.click(remove);
  fireEvent.click(screen.getByRole("button",{name:"Save changes"}));
  const dialog=within(await screen.findByRole("dialog"));
  expect(dialog.getByText(hash(4))).toBeInTheDocument();
  expect(dialog.getByText(/Only the first platform admin approval/)).toBeInTheDocument();
  expect(model.saveSettings).not.toHaveBeenCalled();
});

test("a policy refresh blocks a stale confirmation and cancel returns to the new settings", async()=>{
  const settings={expirationSeconds:"2592000",thresholdsShannons:["100000000000"],approverLockHashes:[hash(3)]};
  const model=state({settingsAvailable:true,settings});
  const view=mount(<TipSettingsForm state={model}/>);
  fireEvent.click(screen.getByRole("button",{name:"Remove rule 1"}));
  fireEvent.click(screen.getByRole("button",{name:"Save changes"}));
  const confirm=await screen.findByRole("button",{name:"Confirm & sign"});
  const refresh=(threshold:string)=>view.rerender(<RevampThemeProvider><TipSettingsForm state={{...model,
    settings:{...settings,thresholdsShannons:[threshold]}}}/></RevampThemeProvider>);
  refresh("100000000000");
  expect(confirm).toBeEnabled();
  refresh("500000000000");
  expect(confirm).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent("Tip settings changed");
  fireEvent.click(confirm);
  expect(model.saveSettings).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Close dialog"}));
  fireEvent.click(await screen.findByRole("button",{name:"Cancel changes"}));
  expect(screen.getByRole("table")).toHaveTextContent("5,000");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("a same-frame double activation submits the reviewed policy only once",async()=>{
  const settings={expirationSeconds:"2592000",thresholdsShannons:["100000000000"],approverLockHashes:[hash(3)]};
  const saveSettings=jest.fn().mockResolvedValue(hash(7));
  mount(<TipSettingsForm state={state({settingsAvailable:true,settings,saveSettings})}/>);
  fireEvent.click(screen.getByRole("button",{name:"Remove rule 1"}));
  fireEvent.click(screen.getByRole("button",{name:"Save changes"}));
  const confirm=await screen.findByRole("button",{name:"Confirm & sign"});
  await act(async()=>{confirm.click();confirm.click();});
  expect(saveSettings).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("Tip settings update confirmed.");
  expect(screen.getByRole("link",{name:/View transaction/})).toHaveAttribute("href","https://pudge.explorer.nervos.org/transaction/"+hash(7));
  fireEvent.click(screen.getByRole("button",{name:"Add rule"}));
  expect(screen.queryByText("Tip settings update confirmed.")).toBeNull();
});

test("a restored settings receipt has only a hash-bound check, including while policy reads are offline",async()=>{
  const checkSettingsConfirmation=jest.fn().mockRejectedValueOnce(new Error("Still awaiting confirmation.")).mockResolvedValueOnce(hash(8));
  const model=state({settingsAvailable:true,settingsPendingHash:hash(8),settingsReadError:"Offline",checkSettingsConfirmation});
  const view=mount(<TipSettingsForm state={model}/>);
  expect(screen.getByRole("link",{name:/View transaction/})).toHaveAttribute("title",hash(8));
  expect(screen.queryByRole("button",{name:"Add rule"})).toBeNull();
  const check=screen.getByRole("button",{name:"Check confirmation"});
  await act(async()=>{check.click();check.click();});
  expect(checkSettingsConfirmation).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("alert")).toHaveTextContent("Still awaiting confirmation.");
  expect(screen.queryByRole("button",{name:/sign/i})).toBeNull();
  await act(async()=>fireEvent.click(screen.getByRole("button",{name:"Check confirmation"})));
  view.rerender(<RevampThemeProvider><TipSettingsForm state={{...model,settingsPendingHash:null,settingsReadError:null}}/></RevampThemeProvider>);
  expect(screen.getByRole("status")).toHaveTextContent("Tip settings update confirmed.");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(model.saveSettings).not.toHaveBeenCalled();
});

test("a receipt saved during wallet review replaces the signing action even if the registry has advanced",async()=>{
  const settings={expirationSeconds:"2592000",thresholdsShannons:["100000000000"],approverLockHashes:[hash(3)]};
  let reject!: (error:Error)=>void;
  const saveSettings=jest.fn(()=>new Promise<string>((_,fail)=>{reject=fail;}));
  const model=state({settingsAvailable:true,settings,saveSettings,checkSettingsConfirmation:jest.fn()});
  const view=mount(<TipSettingsForm state={model}/>);
  fireEvent.click(screen.getByRole("button",{name:"Remove rule 1"}));
  fireEvent.click(screen.getByRole("button",{name:"Save changes"}));
  fireEvent.click(await screen.findByRole("button",{name:"Confirm & sign"}));
  const signed={...model,settings:{...settings,thresholdsShannons:[]},settingsPendingHash:hash(8),
    operation:{key:"session",phase:"confirming" as const,transactionHash:hash(8)}};
  view.rerender(<RevampThemeProvider><TipSettingsForm state={signed}/></RevampThemeProvider>);
  expect(screen.queryByRole("button",{name:"Confirm & sign"})).toBeNull();
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow","3");
  expect(screen.getByRole("status")).toHaveTextContent(/Checking the transaction/);
  expect(screen.getByText(hash(8))).toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Check confirmation"})).toBeNull();
  await act(async()=>reject(new Error("Confirmation timed out.")));
  expect(screen.getByRole("button",{name:"Check confirmation"})).toBeEnabled();
  expect(screen.getByRole("alert")).toHaveTextContent("Confirmation timed out.");
  expect(saveSettings).toHaveBeenCalledTimes(1);
  expect(model.checkSettingsConfirmation).not.toHaveBeenCalled();
});

test("an unreadable settings receipt blocks a replacement and offers a read-only refresh",()=>{
  const model=state({settingsAvailable:true,settingsReceiptError:"The receipt is unavailable."});
  mount(<TipSettingsForm state={model}/>);
  expect(screen.getByRole("alert")).toHaveTextContent("The receipt is unavailable.");
  fireEvent.click(screen.getByRole("button",{name:"Retry"}));
  expect(screen.queryByRole("button",{name:"Add rule"})).toBeNull();
  expect(model.onRefresh).toHaveBeenCalledTimes(1);
  expect(model.saveSettings).not.toHaveBeenCalled();
});

test.each([true, false])("QA review formats typed proposals with a readable source and preserves legacy text (typed=%s)", typed => {
  const selected = detailRow();
  const tags = typed ? ["Tutorial", "Fiber", "Payments", "Education"] : [];
  selected.data.metadata.contribution_type_tags = ["ckboost:expiration-seconds:259200", ...tags, "CKBoost:internal"];
  mockDescription = "**Independent Testnet QA**\n\n![Evidence](https://example.test/qa.png)";
  const model = state({detailMode:true, selected});
  mount(<TipProposalDetail state={model}/>);
  expect(screen.getByText(selected.summary)).toBeVisible();
  expect(screen.queryByRole("img", {name: "Evidence"})).toBeNull();
  expect(screen.queryByText(/ckboost:/i)).toBeNull();
  if (typed) {
    const group = screen.getByRole("group", {name:"Contribution tags"});
    expect(Array.from(group.children, tag => tag.textContent)).toEqual(tags);
    expect(screen.getByText("Independent Testnet QA", {selector:"strong"})).toBeVisible();
    expect(screen.getByRole("link", {name:"Evidence"})).toHaveAttribute("href", "https://example.test/qa.png");
    const summary = screen.getByText("Original text", {selector:"summary"});
    expect(summary.parentElement).not.toHaveAttribute("open");
    fireEvent.click(summary);
    expect(summary.nextElementSibling?.textContent).toBe(mockDescription);
  } else {
    expect(screen.queryByRole("group", {name:"Contribution tags"})).toBeNull();
    expect(screen.getByText(/\*\*Independent Testnet QA\*\*/)).toBeVisible();
    expect(screen.queryByRole("link", {name:"Evidence"})).toBeNull();
    expect(screen.queryByText("Original text")).toBeNull();
  }
  expect(model.approve).not.toHaveBeenCalled();
});
test("legacy HTML is formatted without a current category and remote images stay links", () => {
  const selected = detailRow();
  selected.data.metadata.contribution_type_tags = ["Research"];
  mockDescription = '<p><strong>Research notes</strong></p><p><img src="https://example.test/proof.png" alt="Proof"></p>';
  mount(<TipProposalDetail state={state({detailMode:true, selected})}/>);
  expect(screen.getByText("Research notes", {selector:"strong"})).toBeVisible();
  expect(screen.getByRole("link", {name:"Proof"})).toHaveAttribute("href", "https://example.test/proof.png");
  expect(screen.queryByRole("img", {name:"Proof"})).toBeNull();
});
test("a typed QA proposal with matching summary and body shows one formatted copy", () => {
  const selected = detailRow();
  selected.data.metadata.contribution_type_tags = ["Analysis"];
  selected.summary = mockDescription = "**Identical**";
  mount(<TipProposalDetail state={state({detailMode:true, selected})}/>);
  expect(screen.getByText("Identical", {selector:"strong"})).toBeVisible();
  expect(screen.getByText("**Identical**")).not.toBeVisible();
});
test("completed proposals show recorded votes without implying a historical threshold",()=>{
  mount(<TipProposalDetail state={state({detailMode:true,selected:{...detailRow(),status:"granted",requiredApprovals:1}})}/>);
  expect(screen.getByText("1 approval recorded")).toBeInTheDocument();
});
function detailRow():AdminTipRow{return {id:hash(3),cell:userCell(hash(4)),title:"Offline proposal detail",summary:"A contributor reward",createdAt:1795600000000,expiresAt:null,status:"endorsing",supporters:[hash(1)],requiredApprovals:2,proposer:{lockHash:hash(1),name:null,address:null},recipient:{lockHash:hash(2),name:null,address:null},rewards:[{asset:{id:"ckb",kind:"ckb",symbol:"CKB",decimals:8},amount:10000000000n,precisionKnown:true}],data:{metadata:{long_description:""}}} as AdminTipRow;}
test.each([[1, "1 / 1 approval"], [2, "1 / 2 approvals"]] as const)("uses the correct approval unit for a threshold of %i", (requiredApprovals, label) => {
  const selected = {...detailRow(), requiredApprovals};
  mount(<TipProposalDetail state={state({detailMode:true, selected})}/>);
  expect(screen.getByText(label)).toBeInTheDocument();
});
test("the final vote shows the deadline, progress and effect without requesting a signature on cancel", async () => {
  const date = new Date(Date.now()+86400000).toISOString();
  const label = date.slice(0,19).replace("T"," ")+" UTC";
  const row = {...detailRow(), status:"pending" as const, supporters:[], requiredApprovals:1, expiresAt:Date.parse(date)};
  const model = state({detailMode:true,selected:row});
  mount(<TipProposalDetail state={model}/>);
  expect(screen.getByText(label)).toHaveAttribute("datetime",date);
  const trigger = screen.getByRole("button",{name:"Approve"});
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText("0 / 1 approval")).toBeVisible();
  expect(dialog.getByText(label)).toHaveAttribute("datetime",date);
  expect(dialog.getByText(/final approval/i)).toBeVisible();
  fireEvent.click(dialog.getByRole("button",{name:"Cancel"}));
  await waitFor(()=>expect(trigger).toHaveFocus());
  expect(model.approve).not.toHaveBeenCalled();
});
test("the first vote shows remaining approvals and handles a proposal with no deadline", async () => {
  const row = {...detailRow(),status:"pending" as const,supporters:[],requiredApprovals:2};
  const model = state({detailMode:true,selected:row});
  mount(<TipProposalDetail state={model}/>);
  const trigger = screen.getByRole("button",{name:"Approve"});
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("0 / 2 approvals")).toBeVisible();
  expect(within(dialog).getByText("No expiration")).toBeVisible();
  expect(within(dialog).getByText(/No rewards will be paid/i)).toBeVisible();
  fireEvent.keyDown(dialog,{key:"Escape"});
  await waitFor(()=>expect(trigger).toHaveFocus());
  expect(model.approve).not.toHaveBeenCalled();
});
test("preserves proposal paragraphs and links only standalone web URLs in the admin view", () => {
  const url = "https://example.test/qa-proof";
  const summary = "Added verification.\n\n"+url+"\n<script>ignored</script>\njavascript:ignored";
  const row = {...detailRow(),summary};
  mount(<TipProposalDetail state={state({detailMode:true,selected:row})}/>);
  const link=screen.getByRole("link",{name:url});
  expect(link).toHaveAttribute("href",url);
  expect(link).toHaveAttribute("rel","noopener noreferrer");
  expect(link.closest("p")?.textContent).toBe(summary);
  expect(screen.queryByRole("link",{name:"javascript:ignored"})).toBeNull();
});
test("a configured standalone Approver endorses only after explicit review and wallet confirmation",async()=>{
  const approve=jest.fn().mockResolvedValue(hash(4)),model=state({detailMode:true,isAdmin:false,canManage:false,canApprove:true,viewerLockHash:hash(9),selected:detailRow(),approve});
  mount(<TipProposalDetail state={model}/>);expect(approve).not.toHaveBeenCalled();fireEvent.click(screen.getByRole("button",{name:"Endorse"}));
  const dialog=await screen.findByRole("dialog");expect(within(dialog).getByText(hash(2))).toBeInTheDocument();expect(approve).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button",{name:"Confirm & sign"}));await waitFor(()=>expect(approve).toHaveBeenCalledTimes(1));
});
test("returning to a first-vote preview cannot turn it into a payout without another review",async()=>{
  const selected={...detailRow(),status:"pending" as const,supporters:[]};
  const approve=jest.fn().mockResolvedValue(hash(7));
  const model=state({detailMode:true,selected,approve});
  const page=mount(<TipProposalDetail state={model}/>);
  fireEvent.click(screen.getByRole("button",{name:"Approve"}));
  expect(screen.getByText(/No rewards will be paid/i)).toBeVisible();
  page.rerender(<RevampThemeProvider><TipProposalDetail state={{...model,recordsLoading:true}}/></RevampThemeProvider>);
  expect(screen.getByRole("button",{name:"Confirm & sign"})).toBeDisabled();
  const updated={...selected,cell:userCell(hash(6)),supporters:[hash(9)],status:"endorsing" as const};
  page.rerender(<RevampThemeProvider><TipProposalDetail state={{...model,selected:updated}}/></RevampThemeProvider>);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("alert")).toHaveTextContent(/approval requirements changed/);
  expect(approve).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Endorse"}));
  expect(screen.getByText(/final approval/i)).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Confirm & sign"}));
  await waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull());
  expect(approve).toHaveBeenCalledTimes(1);
  expect(approve).toHaveBeenCalledWith(updated);
});

test.each(["outpoint","threshold","expiration","permission"])("a change to the proposal %s invalidates the review even if the old view returns",change=>{
  const selected={...detailRow(),status:"pending" as const,supporters:[]};
  const model=state({detailMode:true,selected});
  const page=mount(<TipProposalDetail state={model}/>);
  fireEvent.click(screen.getByRole("button",{name:"Approve"}));
  const next=change==="outpoint"?{...selected,cell:userCell(hash(6))}:
    change==="threshold"?{...selected,requiredApprovals:1}:
    change==="expiration"?{...selected,expiresAt:Date.now()+60000}:selected;
  page.rerender(<RevampThemeProvider><TipProposalDetail state={{...model,selected:next,canApprove:change!=="permission"}}/></RevampThemeProvider>);
  expect(screen.queryByRole("dialog")).toBeNull();
  page.rerender(<RevampThemeProvider><TipProposalDetail state={model}/></RevampThemeProvider>);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(model.approve).not.toHaveBeenCalled();
});

test("a signed vote under validation stays blocked without another signing prompt or a confirmation",()=>{
  const selected={...detailRow(),status:"pending" as const,supporters:[]};
  const model=state({detailMode:true,selected,pool:{ckb:0n,udts:[],cells:[]}});
  const page=mount(<TipProposalDetail state={model}/>);
  fireEvent.click(screen.getByRole("button",{name:"Approve"}));
  const validating={...model,operation:{key:"session",phase:"validating" as const}};
  page.rerender(<RevampThemeProvider><TipProposalDetail state={validating}/></RevampThemeProvider>);
  expect(screen.getByText(/Checking your signed vote before submission. No further signature is needed/)).toBeVisible();
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow","2");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("button",{name:"Approve"})).toBeDisabled();
  expect(screen.queryByText(/Follow any wallet prompts|before signing|Confirm & sign|Transaction confirmed/i)).toBeNull();
  expect(screen.queryByRole("link",{name:"View transaction"})).toBeNull();
  page.rerender(<RevampThemeProvider><TipProposalDetail state={{...validating,selected:null,recordsLoading:true}}/></RevampThemeProvider>);
  page.rerender(<RevampThemeProvider><TipProposalDetail state={validating}/></RevampThemeProvider>);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("button",{name:"Approve"})).toBeDisabled();
  expect(screen.getByRole("button",{name:"Reject proposal"})).toBeDisabled();
  expect(screen.getByRole("button",{name:"Add funds"})).toBeDisabled();
  expect(screen.getByText(/Checking your signed vote/)).toBeVisible();
  expect(model.approve).not.toHaveBeenCalled();
});

test("identical records after focus preserve the preview and do not duplicate an in-flight vote", async()=>{
  const selected={...detailRow(),status:"pending" as const,supporters:[]};
  let resolve!: (value:`0x${string}`)=>void;
  const approve=jest.fn(()=>new Promise<`0x${string}`>(done=>{resolve=done;}));
  const model=state({detailMode:true,selected,approve});
  const page=mount(<TipProposalDetail state={model}/>);
  fireEvent.click(screen.getByRole("button",{name:"Approve"}));
  page.rerender(<RevampThemeProvider><TipProposalDetail state={{...model,poolLoading:true}}/></RevampThemeProvider>);
  expect(screen.getByRole("button",{name:"Confirm & sign"})).toBeDisabled();
  page.rerender(<RevampThemeProvider><TipProposalDetail state={{...model,selected:{...selected,cell:userCell(hash(4))}}}/></RevampThemeProvider>);
  const confirm=screen.getByRole("button",{name:"Confirm & sign"});
  act(()=>{confirm.click();confirm.click();});
  const signing={key:"session",phase:"signing" as const};
  page.rerender(<RevampThemeProvider><TipProposalDetail state={{...model,operation:signing,selected:null,recordsLoading:true}}/></RevampThemeProvider>);
  page.rerender(<RevampThemeProvider><TipProposalDetail state={{...model,operation:signing}}/></RevampThemeProvider>);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("button",{name:"Approve"})).toBeDisabled();
  expect(screen.getByRole("button",{name:"Reject proposal"})).toBeDisabled();
  const pendingReceipt={schema:"ckboost-admin-tip-pending/v1" as const,action:`support:${selected.id}:${hash(4)}:0`,transactionHash:hash(5)};
  page.rerender(<RevampThemeProvider><TipProposalDetail state={{...model,pendingReceipt,selected:{...selected,cell:userCell(hash(5))}}}/></RevampThemeProvider>);
  expect(screen.getByRole("button",{name:"Check pending confirmation"})).toBeEnabled();
  await act(async()=>resolve(hash(5)));
  expect(approve).toHaveBeenCalledTimes(1);
});

test("a replacement proposal closes the rejection form and a closed proposal allows only the current admin's saved rejection check",async()=>{
  const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}});
  const selected={...detailRow(),status:"pending" as const,supporters:[]};
  const model=state({detailMode:true,selected,scope:reviewScope,viewerLockHash:reviewScope.lockHash});
  const view=(value:AdminTippingState)=><QueryClientProvider client={client}><RevampThemeProvider><TipProposalDetail state={value}/></RevampThemeProvider></QueryClientProvider>;
  const transport=jest.mocked(communityTipTransport);
  transport.read.mockReturnValue(null);
  jest.mocked(readCommunityTipCapability).mockResolvedValue({available:true,reason:null});
  const page=render(view(model));
  fireEvent.click(screen.getByRole("button",{name:"Reject proposal"}));
  fireEvent.change(await screen.findByLabelText("Reason for rejection"),{target:{value:"Prior reason"}});
  const replacement={...selected,cell:userCell(hash(6))};
  page.rerender(view({...model,selected:replacement}));
  expect(screen.queryByRole("dialog")).toBeNull();
  page.rerender(view(model));
  expect(screen.queryByRole("dialog")).toBeNull();
  const saved={action:"reject",campaignTypeId:selected.id,actorLockHash:reviewScope.lockHash,phase:"broadcast-attempted",transactionHash:hash(8)} as CommunityTipReceipt;
  transport.read.mockImplementation((id,actor)=>id===selected.id&&actor===reviewScope.lockHash?saved:null);
  jest.mocked(confirmCommunityTipAction).mockResolvedValue(false);
  const closed={...model,selected:{...replacement,status:"rejected" as const}};
  page.rerender(view({...closed,viewerLockHash:hash(8)}));
  expect(screen.queryByText("Check saved rejection")).toBeNull();
  page.rerender(view(closed));
  fireEvent.click(screen.getByRole("button",{name:"Check saved rejection"}));
  fireEvent.click(await screen.findByRole("button",{name:"Check confirmation"}));
  await screen.findByText(/Awaiting six canonical confirmations/);
  expect(confirmCommunityTipAction).toHaveBeenCalledWith(reviewScope,saved);
  expect(screen.queryByLabelText("Reason for rejection")).toBeNull();
  expect(screen.queryByText("Submit saved signature")).toBeNull();
  expect(transport.sign).not.toHaveBeenCalled();
  expect(transport.broadcast).not.toHaveBeenCalled();
  page.unmount();
  client.clear();
});

test("an unsigned review closes with an expiry notice when its deadline passes", () => {
  const selected = {...detailRow(),expiresAt:Date.now()+60000,status:"pending" as const,supporters:[]};
  const model = state({detailMode:true,selected});
  const page = mount(<TipProposalDetail state={model}/>);
  fireEvent.click(screen.getByRole("button",{name:"Approve"}));
  page.rerender(<RevampThemeProvider><TipProposalDetail state={{...model,canApprove:false,
    selected:{...selected,status:"expired"}}}/></RevampThemeProvider>);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("alert")).toHaveTextContent("This proposal expired before submission.");
  expect(model.approve).not.toHaveBeenCalled();
});

test("the detail keeps one approval error visible when the deadline closes the dialog during signing", async () => {
  const expiresAt = Date.now() + 60000;
  const selected = {...detailRow(),expiresAt};
  let reject!: (error:Error)=>void;
  const approve = jest.fn(()=>new Promise<`0x${string}`>((_,fail)=>{reject=fail;}));
  const model = state({detailMode:true,viewerLockHash:hash(9),selected,approve});
  const page = mount(<TipProposalDetail state={model}/>);
  fireEvent.click(screen.getByRole("button",{name:"Endorse"}));
  const dialog = within(screen.getByRole("dialog"));
  const date = new Date(expiresAt).toISOString();
  expect(dialog.getByText(date.slice(0,19).replace("T"," ")+" UTC")).toHaveAttribute("dateTime",date);
  const submit = dialog.getByRole("button",{name:"Confirm & sign"});
  fireEvent.click(submit);
  fireEvent.click(submit);
  expect(approve).toHaveBeenCalledTimes(1);
  const message = "This proposal expired before submission.";
  page.rerender(<RevampThemeProvider><TipProposalDetail state={{...model,canApprove:false,
    selected:{...selected,status:"expired"},operation:{key:"session",phase:"error",error:message}}}/></RevampThemeProvider>);
  await act(async()=>reject(new Error(message)));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("alert")).toHaveTextContent(message);
  expect(screen.queryByRole("button",{name:/^Endorse$|Confirm & sign/})).toBeNull();
  expect(approve).toHaveBeenCalledTimes(1);
});

test.each(["Approve","Endorse","Reject proposal"])("stops a late %s before the timer refreshes the proposal", action => {
  const expiresAt = Date.now()+60000;
  const selected = {...detailRow(),expiresAt,...(action==="Endorse"?{}:{status:"pending" as const,supporters:[]})};
  const model = state({detailMode:true,viewerLockHash:hash(9),selected});
  mount(<TipProposalDetail state={model}/>);
  if(action!=="Reject proposal")fireEvent.click(screen.getByRole("button",{name:action}));
  const now = jest.spyOn(Date,"now").mockReturnValue(expiresAt);
  try {
    fireEvent.click(screen.getByRole("button",{name:action==="Reject proposal"?action:"Confirm & sign"}));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("This proposal expired before submission.");
    expect(screen.getByRole("alert")).toHaveFocus();
    expect(screen.getByText("Proposal expired")).toBeVisible();
    expect(screen.getByText(action==="Endorse"?"1 approval recorded":"0 approvals recorded")).toBeVisible();
    expect(screen.queryByRole("button",{name:/^(Approve|Endorse|Reject proposal|Add funds)$/})).toBeNull();
    expect(model.approve).not.toHaveBeenCalled();
  } finally { now.mockRestore(); }
});

test("a saved receipt displaces the review permanently and keeps read-only confirmation accessible", async () => {
  const selected = {...detailRow(),status:"pending" as const,supporters:[]};
  const model = state({detailMode:true,selected});
  const page = mount(<TipProposalDetail state={model}/>);
  fireEvent.click(screen.getByRole("button",{name:"Approve"}));
  expect(screen.getByRole("dialog")).toBeVisible();
  const pendingReceipt = {schema:"ckboost-admin-tip-pending/v1" as const,action:`support:${selected.id}:${hash(4)}:0`,transactionHash:hash(5)};
  page.rerender(<RevampThemeProvider><TipProposalDetail state={{...model,pendingReceipt,
    operation:{key:"session",phase:"confirming",transactionHash:hash(5)}}}/></RevampThemeProvider>);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText(/Checking the transaction/)).toBeVisible();
  expect(screen.getByRole("button",{name:"Approve"})).toBeDisabled();
  fireEvent.click(screen.getByRole("button",{name:"Check pending confirmation"}));
  await waitFor(()=>expect(model.checkPendingConfirmation).toHaveBeenCalledTimes(1));
  page.rerender(<RevampThemeProvider><TipProposalDetail state={model}/></RevampThemeProvider>);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(model.approve).not.toHaveBeenCalled();
});

test.each(["wallet","proposal"])("an open approval cannot follow a %s switch or leak late feedback",async change=>{
  let reject!: (error:Error)=>void;
  const approve = jest.fn(()=>new Promise<`0x${string}`>((_,fail)=>{reject=fail;}));
  const selected = {...detailRow(),status:"pending" as const,supporters:[]};
  const model = state({detailMode:true,selected,approve});
  const page = mount(<TipProposalDetail state={model}/>);
  fireEvent.click(screen.getByRole("button",{name:"Approve"}));
  fireEvent.click(screen.getByRole("button",{name:"Confirm & sign"}));
  const next = change==="wallet"? {...model,viewerLockHash:hash(8)} : {...model,selected:{...selected,id:hash(8)}};
  page.rerender(<RevampThemeProvider><TipProposalDetail state={next}/></RevampThemeProvider>);
  await act(async()=>reject(new Error("Prior approval failed")));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("Prior approval failed")).toBeNull();
  expect(approve).toHaveBeenCalledTimes(1);
});
test("a detail Approver cannot open Add funds even if this proposal has a shortfall",()=>{
  const model=state({detailMode:true,isAdmin:false,canManage:false,viewerLockHash:hash(9),selected:detailRow(),pool:{ckb:0n,udts:[],cells:[]}});
  mount(<TipProposalDetail state={model}/>);expect(screen.getByText(/Shortfall:/)).toBeInTheDocument();expect(screen.queryByRole("button",{name:"Add funds"})).not.toBeInTheDocument();expect(model.fund).not.toHaveBeenCalled();
});
test("a detail Approver sees why first approval remains unavailable",()=>{
  const row={...detailRow(),supporters:[],status:"pending" as const},model=state({detailMode:true,isAdmin:false,canManage:false,canApprove:false,viewerLockHash:hash(9),selected:row,supportUnavailableReason:"The first approval must be given by a current platform Admin."});
  mount(<TipProposalDetail state={model}/>);expect(screen.getByRole("button",{name:"Approve"})).toBeDisabled();expect(screen.getByText(/first approval must be given/)).toBeInTheDocument();expect(model.approve).not.toHaveBeenCalled();
});
test("read-only pending confirmation remains available when the current wallet's review role was revoked",async()=>{
  const model=state({access:"denied",detailMode:true,isAdmin:false,canManage:false,canApprove:false,selected:null,pendingReceipt:{schema:"ckboost-admin-tip-pending/v1",action:`support:${hash(3)}:${hash(4)}:0`,transactionHash:hash(5)}});
  mount(<TipProposalDetail state={model}/>);fireEvent.click(screen.getByRole("button",{name:"Check pending confirmation"}));await waitFor(()=>expect(model.checkPendingConfirmation).toHaveBeenCalledTimes(1));expect(model.approve).not.toHaveBeenCalled();expect(model.fund).not.toHaveBeenCalled();expect(screen.queryByRole("button",{name:"Confirm & sign"})).not.toBeInTheDocument();
});
test("reopening a proposal checks only its saved receipt once and keeps technical tools collapsed",async()=>{
  const saved=actualCapacityProof.diagnosticReceipt as NonNullable<AdminTippingState["pendingReceipt"]>;
  const model=state({pendingReceipt:saved});
  jest.useFakeTimers();
  try {
    const view=mount(<TipProposalForm state={model}/>);
    expect(screen.getByText("Transaction details").closest("details")).not.toHaveAttribute("open");
    await act(async()=>{await jest.advanceTimersByTimeAsync(500);});
    expect(model.checkPendingConfirmation).toHaveBeenCalledWith(saved);
    view.rerender(<RevampThemeProvider><TipProposalForm state={{...model}}/></RevampThemeProvider>);
    await act(async()=>{await jest.advanceTimersByTimeAsync(5000);});
    expect(model.checkPendingConfirmation).toHaveBeenCalledTimes(1);
    expect(model.archiveInvalidPending).not.toHaveBeenCalled();
    expect(model.createProposal).not.toHaveBeenCalled();
    expect(screen.getByRole("button",{name:"Submit for review"})).toBeDisabled();
    view.rerender(<RevampThemeProvider><TipProposalForm state={{...model,pendingReceipt:null,
      operation:{key:model.scopeKey,phase:"confirmed",proposalId:hash(6),transactionHash:saved.transactionHash}}}/></RevampThemeProvider>);
    expect(screen.getByRole("link",{name:"View proposal"})).toHaveAttribute("href",`/revamp/admin/tipping/${hash(6)}`);
    expect(screen.queryByText("Transaction details")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  } finally { jest.useRealTimers(); }
});
test("index lag is one status, conflicting proof is one alert and a recovered draft cannot be resubmitted unchanged",async()=>{
  const saved=actualCapacityProof.diagnosticReceipt as NonNullable<AdminTippingState["pendingReceipt"]>;
  const error="Transaction confirmed. The proposal is still being indexed.";
  const model=state({createProposal:jest.fn().mockRejectedValue(new Error(error))});
  const view=mount(<TipProposalForm state={model}/>);
  for(const [name,value] of [["Proposal title","Help Bob"],["Recipient CKB address","ckt1qa-recipient"],["Contribution summary","Test"],["Reward 1 amount","1000"]])
    fireEvent.change(screen.getByLabelText(name),{target:{value}});
  fireEvent.click(screen.getByRole("button",{name:"Submit for review"}));
  await act(async()=>fireEvent.click(screen.getByRole("button",{name:"Confirm & sign"})));
  const pending={...model,pendingReceipt:saved};
  view.rerender(<RevampThemeProvider><TipProposalForm state={{...pending,operation:{key:model.scopeKey,phase:"waiting",waiting:"proposal",notice:error}}}/></RevampThemeProvider>);
  expect(screen.getAllByText(error)).toHaveLength(1);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  view.rerender(<RevampThemeProvider><TipProposalForm state={{...pending,operation:{key:model.scopeKey,phase:"error",error:"Block mismatch"}}}/></RevampThemeProvider>);
  expect(screen.getByRole("alert")).toHaveTextContent("Block mismatch");
  expect(screen.queryByText(error)).toBeNull();
  view.rerender(<RevampThemeProvider><TipProposalForm state={{...model,operation:{key:model.scopeKey,phase:"confirmed",proposalId:hash(6)}}}/></RevampThemeProvider>);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("button",{name:"Submit for review"})).toBeDisabled();
  expect(model.createProposal).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByLabelText("Proposal title"),{target:{value:"Second proposal"}});
  expect(screen.getByRole("button",{name:"Submit for review"})).toBeEnabled();
});
test("the real legacy016c recovery entry requires a public body and preserves the creation draft",async()=>{
  const proof=actualCapacityProof as unknown as NonNullable<AdminTippingState["archivedCapacityDiagnostic"]>,archiveInvalidPending=jest.fn().mockResolvedValue(proof),saved={schema:"ckboost-admin-tip-pending/v1" as const,action:proof.action,transactionHash:proof.transactionHash},model=state({pendingReceipt:saved,archiveInvalidPending}),view=mount(<TipProposalForm state={model}/>);
  fireEvent.click(screen.getByText("Transaction details"));
  const archive=screen.getByRole("button",{name:"Verify capacity & archive · no signing"});expect(archive).toBeDisabled();expect(archiveInvalidPending).not.toHaveBeenCalled();fireEvent.change(screen.getByLabelText("Proposal title"),{target:{value:"Keep this filled draft"}});fireEvent.change(screen.getByLabelText("Public transaction JSON or canonical hex"),{target:{value:JSON.stringify(actualPublicTransaction)}});expect(archive).toBeEnabled();fireEvent.click(archive);await waitFor(()=>expect(archiveInvalidPending).toHaveBeenCalledTimes(1));expect(archiveInvalidPending).toHaveBeenCalledWith(JSON.stringify(actualPublicTransaction));expect(model.createProposal).not.toHaveBeenCalled();
  const updated=state({...model,pendingReceipt:null,archivedCapacityDiagnostic:proof,operation:{key:"offline-ui-scope",phase:"invalid",transactionHash:proof.transactionHash}});view.rerender(<RevampThemeProvider><TipProposalForm state={updated}/></RevampThemeProvider>);expect(await screen.findByText(/This invalid transaction was archived locally/)).toBeInTheDocument();expect(screen.getByText(/576 CKB provided; 630 CKB required \(54 CKB short\)/)).toBeInTheDocument();expect(screen.getByLabelText("Proposal title")).toHaveValue("Keep this filled draft");expect(screen.queryByText(/Transaction confirmed/)).not.toBeInTheDocument();expect(model.approve).not.toHaveBeenCalled();expect(model.fund).not.toHaveBeenCalled();
  const old=Object.getOwnPropertyDescriptor(URL,"createObjectURL"),revoke=Object.getOwnPropertyDescriptor(URL,"revokeObjectURL"),create=jest.fn(()=>"blob:public-diagnostic"),click=jest.spyOn(HTMLAnchorElement.prototype,"click").mockImplementation(()=>{});Object.defineProperty(URL,"createObjectURL",{configurable:true,value:create});Object.defineProperty(URL,"revokeObjectURL",{configurable:true,value:jest.fn()});
  try{fireEvent.click(screen.getByRole("button",{name:"Download archived public diagnostic"}));expect(create).toHaveBeenCalledWith(expect.any(Blob));expect(click).toHaveBeenCalledTimes(1);}finally{click.mockRestore();if(old)Object.defineProperty(URL,"createObjectURL",old);else delete (URL as unknown as Record<string,unknown>).createObjectURL;if(revoke)Object.defineProperty(URL,"revokeObjectURL",revoke);}
});
test("a captured V2 public body needs no manual import and never archives automatically",()=>{
  const proof=actualCapacityProof as unknown as NonNullable<AdminTippingState["archivedCapacityDiagnostic"]>,model=state({pendingReceipt:proof.diagnosticReceipt});mount(<TipPendingConfirmation state={model}/>);fireEvent.click(screen.getByText("Transaction details"));expect(screen.queryByLabelText("Public transaction JSON or canonical hex")).not.toBeInTheDocument();expect(screen.getByRole("button",{name:"Verify capacity & archive · no signing"})).toBeEnabled();expect(screen.getByRole("button",{name:"Download saved public receipt"})).toBeInTheDocument();expect(model.archiveInvalidPending).not.toHaveBeenCalled();expect(model.checkPendingConfirmation).not.toHaveBeenCalled();expect(model.createProposal).not.toHaveBeenCalled();
});
test("a pending node response keeps the saved recovery UI and never claims invalid or confirmed",async()=>{
  const proof=actualCapacityProof as unknown as NonNullable<AdminTippingState["archivedCapacityDiagnostic"]>,model=state({pendingReceipt:proof.diagnosticReceipt,archiveInvalidPending:jest.fn().mockRejectedValue(new Error("The transaction is still pending. Keep its receipt."))});mount(<TipPendingConfirmation state={model}/>);fireEvent.click(screen.getByText("Transaction details"));fireEvent.click(screen.getByRole("button",{name:"Verify capacity & archive · no signing"}));expect(await screen.findByRole("alert")).toHaveTextContent("still pending");expect(screen.getByRole("button",{name:"Check pending confirmation"})).toBeInTheDocument();expect(screen.queryByText(/was archived locally/)).not.toBeInTheDocument();expect(screen.queryByText(/Transaction confirmed/)).not.toBeInTheDocument();expect(model.createProposal).not.toHaveBeenCalled();expect(model.approve).not.toHaveBeenCalled();
});

test.each(["wallet", "transaction"])("pending recovery clears the pasted body and ignores late errors on a new %s", async (change) => {
  const receipt = {schema:"ckboost-admin-tip-pending/v1" as const, action:"create:pending", transactionHash:hash(5)};
  let fail!: (error: Error) => void;
  const checkPendingConfirmation = jest.fn(() => new Promise<never>((_, reject) => {fail = reject;}));
  const original = state({pendingReceipt:receipt, checkPendingConfirmation});
  const next = change === "wallet"
    ? state({scopeKey:"other-wallet", viewerLockHash:hash(2), pendingReceipt:receipt})
    : state({pendingReceipt:{...receipt, transactionHash:hash(6)}});
  const view = mount(<TipPendingConfirmation state={original}/>);
  const body = () => screen.getByLabelText("Public transaction JSON or canonical hex");
  fireEvent.change(body(), {target:{value:"0x1234"}});
  fireEvent.click(screen.getByRole("button", {name:"Check pending confirmation"}));
  expect(body()).toBeDisabled();
  view.rerender(<RevampThemeProvider><TipPendingConfirmation state={next}/></RevampThemeProvider>);
  expect(body()).toBeEnabled();
  expect(body()).toHaveValue("");
  fireEvent.change(body(), {target:{value:"0xabcd"}});
  await act(async () => fail(new Error("Previous session failed")));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(body()).toHaveValue("0xabcd");
  expect(next.checkPendingConfirmation).not.toHaveBeenCalled();
  expect(next.archiveInvalidPending).not.toHaveBeenCalled();
});

test("proposal history renders a stable server placeholder and hydrates with local time", () => {
  const event = {id:"creation", kind:"created" as const, actorLockHash:hash(1), at:1795600000000, transactionHash:hash(4)};
  const model = state({detailMode:true, selected:detailRow(), history:[event]});
  const page = <RevampThemeProvider><TipProposalDetail state={model}/></RevampThemeProvider>;
  const container = document.createElement("div");
  container.innerHTML = renderToString(page);
  expect(container).toHaveTextContent("Loading local time…");
  document.body.appendChild(container);
  render(page, {container, hydrate:true});
  const time = new Date(event.at).toLocaleString("en-US", {month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false});
  expect(within(container).getByTitle(event.transactionHash)).toHaveTextContent(time);
  expect(within(container).getByText(time)).toHaveAttribute("datetime",new Date(event.at).toISOString());
  expect(container).not.toHaveTextContent("Loading local time…");
});

test("proposal details abbreviate the ID and wallet addresses but copy each original value", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator,"clipboard");
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText}});
  try {
    const selected = detailRow();
    const address = "ckt15638qqqqqqqqqqqqqqqqq3owe39x4k";
    selected.recipient = {...selected.recipient, name:"Fiber Builder", address};
    mount(<TipProposalDetail state={state({detailMode:true,selected})}/>);
    expect(screen.getByText("0x0000…0003")).toHaveAttribute("title",selected.id);
    expect(screen.getByText("ckt15638…3owe39x4k")).toHaveAttribute("title",address);
    for (const [label,value] of [["Proposal type ID",selected.id],["Recipient identity",address]]) {
      fireEvent.click(screen.getByRole("button",{name:"Copy "+label}));
      expect(await screen.findByText(label+" copied.")).toBeInTheDocument();
      expect(writeText).toHaveBeenLastCalledWith(value);
    }
    expect(screen.getByRole("button",{name:"Copy Proposal type ID"})).toBeEnabled();
    expect(screen.queryByText("Proposal type ID copied.")).not.toBeInTheDocument();
  } finally {
    if(descriptor) Object.defineProperty(navigator,"clipboard",descriptor);
    else Reflect.deleteProperty(navigator,"clipboard");
  }
});

test("only the latest proposal copy attempt can report a result and success clears after 1.5s", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator,"clipboard");
  let finishFirst!:()=>void;
  const writeText = jest.fn().mockReturnValueOnce(new Promise<void>(resolve=>{finishFirst=resolve;}))
    .mockRejectedValueOnce(new Error("Denied")).mockResolvedValue(undefined);
  Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText}});
  jest.useFakeTimers();
  try {
    const selected = detailRow();
    mount(<TipProposalDetail state={state({detailMode:true,selected})}/>);
    const clickCopy = (field:string) => fireEvent.click(screen.getByRole("button",{name:"Copy "+field}));
    clickCopy("Proposal type ID");
    await act(async()=>{clickCopy("Recipient identity");});
    expect(screen.getByText("Copy unavailable.")).toBeVisible();
    await act(async()=>{finishFirst();});
    expect(screen.queryByText("Proposal type ID copied.")).not.toBeInTheDocument();
    expect(screen.getByText("Copy unavailable.")).toBeVisible();
    await act(async()=>{clickCopy("Proposer identity");});
    expect(screen.queryByText("Copy unavailable.")).not.toBeInTheDocument();
    expect(screen.getByRole("button",{name:"Proposer identity copied"})).toHaveAttribute("data-copied","true");
    act(()=>{jest.advanceTimersByTime(1500);});
    expect(screen.queryByText("Proposer identity copied.")).not.toBeInTheDocument();
    expect(screen.getByRole("button",{name:"Copy Proposer identity"})).toBeEnabled();
  } finally {
    jest.useRealTimers();
    if(descriptor) Object.defineProperty(navigator,"clipboard",descriptor);
    else Reflect.deleteProperty(navigator,"clipboard");
  }
});

test("the pending review queue uses the short address while searching the full recipient", () => {
  const address = "ckt1abcdef1234567890uvwxyz4567890dxn0";
  const selected: AdminTipRow = {
    ...detailRow(), status: "pending", supporters: [],
    recipient: {name: "QA workflow contributor", address, lockHash: hash(2)},
    rewards: [{asset: {id:"points", kind:"points", symbol:"Points", decimals:0}, amount:1n, precisionKnown:true}],
  };
  mount(<AdminTippingWorkspace state={state({rows:[selected]})}/>);
  const table = within(screen.getByRole("table", {name: "Tip proposals"}));
  expect(table.getByText("Pending review")).toBeInTheDocument();
  expect(table.getByText("ckt1…dxn0")).toHaveAttribute("title",address);
  expect(table.getByText("1 point")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Search proposals"),{target:{value:"uvwxyz"}});
  expect(table.getByRole("link",{name:selected.title})).toHaveAttribute("href", "/revamp/admin/tipping/"+selected.id);
  fireEvent.click(table.getByRole("button",{name:"Proposal"}));
  expect(table.getByRole("columnheader",{name:"Proposal"})).toHaveAttribute("aria-sort","ascending");
  fireEvent.click(table.getByRole("button",{name:"Proposal"}));
  expect(table.getByRole("columnheader",{name:"Proposal"})).toHaveAttribute("aria-sort","descending");
});

test.each([
  ["rejected", "Proposal rejected", "snackbar-error"],
  ["expired", "Proposal expired", "schedule-calendar"],
] as const)("%s proposals use a terminal symbol instead of a pending ring and hide review actions", (status, label, icon) => {
  const selected = {...detailRow(), status, supporters:[]};
  mount(<TipProposalDetail state={state({detailMode:true,selected})}/>);
  const progress = screen.getByText(label).closest("[data-status]");
  expect(progress).toHaveAttribute("data-status",status);
  expect(progress?.querySelector("img")).toBeNull();
  const symbol = progress?.querySelector<HTMLElement>('[aria-hidden="true"]');
  expect(symbol?.style.maskImage).toContain(`/assets/revamp/${icon}.svg`);
  expect(screen.queryByRole("button",{name:/^(Approve|Reject proposal|Endorse)$/})).not.toBeInTheDocument();
});

test.each([
  ["pending", "Pending admin review"],
  ["endorsing", "Awaiting endorsements"],
  ["granted", "Rewards granted"],
] as const)("%s proposals keep their own progress ring", (status,label) => {
  const selected = {...detailRow(),status};
  mount(<TipProposalDetail state={state({detailMode:true,selected})}/>);
  const progress = screen.getByText(label).closest("[data-status]");
  expect(progress).toHaveAttribute("data-status",status);
  expect(progress?.querySelector("img")).toHaveAttribute("src",`/assets/revamp/admin-tip-ring-${status}.svg`);
});

test("rejection precedes approval and a recovery failure blocks both review actions", () => {
  const model = state({
    selected:{...detailRow(),status:"pending",supporters:[]},
    pool:{ckb:20000000000n,udts:[],cells:[]}, detailMode:true,
  });
  const page = mount(<TipProposalDetail state={model}/>);
  const reject = screen.getByRole("button",{name:"Reject proposal"});
  const approve = screen.getByRole("button",{name:"Approve"});
  expect(reject).toBeEnabled();
  expect(reject).toHaveAttribute("data-intent","danger");
  expect(reject.compareDocumentPosition(approve) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  page.rerender(<RevampThemeProvider><TipProposalDetail state={{...model,pendingReceiptError:"Receipt unavailable"}}/></RevampThemeProvider>);
  expect(screen.getByText("Receipt unavailable")).toBeInTheDocument();
  expect(screen.getByRole("button",{name:"Reject proposal"})).toBeDisabled();
  expect(screen.getByRole("button",{name:"Approve"})).toBeDisabled();
  expect(model.approve).not.toHaveBeenCalled();
});

describe("community pool funding and reward menus", () => {
  const udt = {kind: "udt" as const, id: "qaudt", symbol: "QAUDT", decimals: 0};
  const mocks = ["hasPointerCapture", "scrollIntoView"] as const;
  const previous = mocks.map(key => Object.getOwnPropertyDescriptor(HTMLElement.prototype, key));
  beforeAll(() => {
    HTMLElement.prototype.hasPointerCapture = jest.fn(() => false);
    HTMLElement.prototype.scrollIntoView = jest.fn();
  });
  afterAll(() => {
    mocks.forEach((key, index) => {
      const descriptor = previous[index];
      if (descriptor) Object.defineProperty(HTMLElement.prototype, key, descriptor);
      else Reflect.deleteProperty(HTMLElement.prototype, key);
    });
  });
  const changeAmount = (value:string) => fireEvent.change(screen.getByLabelText("Funding amount"), {target:{value}});
  const submitButton = () => screen.getByRole("button", {name: "Add funds"});
  const menu = (name:string) => fireEvent.keyDown(screen.getByRole("combobox",{name}),{key:"ArrowDown"});

  test.each([
    {supporters:[hash(1)], required:2, progress:"0 / 1"},
    {supporters:[hash(1),hash(8)], required:3, progress:"1 / 2"},
  ])("the admin list counts $progress endorsements after publication without altering the full approval requirement",async({supporters,required,progress})=>{
    const row={...detailRow(),supporters,requiredApprovals:required};
    mount(<AdminTippingWorkspace state={state({rows:[row],viewerLockHash:hash(1)})}/>);
    menu("Proposal view");
    fireEvent.click(await screen.findByRole("option",{name:"Endorsing"}));
    const table=within(screen.getByRole("table",{name:"Tip proposals"}));
    expect(table.getByText("Endorsing "+progress)).toBeVisible();
    expect(table.queryByText(`Endorsing ${supporters.length} / ${required}`)).toBeNull();
    expect(row.supporters).toHaveLength(required-1);
    expect(row.requiredApprovals).toBe(required);
  });

  test("admins can find another author's expired proposal without adding it to Needs my review",async()=>{
    const expired:AdminTipRow={...detailRow(),status:"expired",supporters:[hash(8)],proposer:{lockHash:hash(9),name:null,address:null}};
    const pending:AdminTipRow={...detailRow(),id:hash(6),status:"pending",supporters:[],title:"Needs approval"};
    mount(<AdminTippingWorkspace state={state({rows:[expired,pending]})}/>);
    const table=within(screen.getByRole("table",{name:"Tip proposals"}));
    expect(table.queryByText(expired.title)).toBeNull();
    expect(table.getByText(pending.title)).toBeVisible();
    menu("Proposal view");
    expect(await screen.findByRole("option",{name:"Needs my review (1)"})).toBeVisible();
    fireEvent.click(screen.getByRole("option",{name:"Expired"}));
    expect(table.queryByText(pending.title)).toBeNull();
    expect(table.getByRole("link",{name:expired.title})).toHaveAttribute("href","/revamp/admin/tipping/"+expired.id);
    menu("Proposal view");
    fireEvent.click(await screen.findByRole("option",{name:"All proposals"}));
    expect(table.getByText(expired.title)).toBeVisible();
    expect(table.getByText(pending.title)).toBeVisible();
  });

  test("invalid values cannot submit by button or Enter, even one shannon under the CKB minimum", async () => {
    const model = state({scope:adminUsersFixture().scope});
    mount(<TipFundingModal state={model} onClose={jest.fn()}/>);
    await screen.findByText("Wallet balance: 1,000 CKB");
    for (const value of ["0", "-1", "72.99999999", "73.000000001", "1000.00000001"]) {
      changeAmount(value);
      expect(submitButton()).toBeDisabled();
      expect(screen.getByLabelText("Funding amount")).toHaveAttribute("aria-invalid","true");
      fireEvent.submit(screen.getByLabelText("Funding amount").closest("form")!);
    }
    expect(model.fund).not.toHaveBeenCalled();
    changeAmount("73");
    expect(submitButton()).toBeEnabled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("switching assets clears the amount, ignores stale balance reads and enforces whole QAUDT", async () => {
    let finish!: (balance:bigint) => void;
    const model = state({assets:[...state().assets,udt],walletBalance:jest.fn()
      .mockImplementationOnce(() => new Promise<bigint>(resolve => {finish=resolve;}))
      .mockResolvedValueOnce(589n)});
    mount(<TipFundingModal state={model} onClose={jest.fn()}/>);
    changeAmount("100");
    expect(submitButton()).toBeDisabled();
    menu("Funding asset");
    const option = await screen.findByRole("option",{name:"QAUDT"});
    expect(screen.queryByRole("option",{name:"Points"})).toBeNull();
    fireEvent.click(option);
    await screen.findByText("Wallet balance: 589 QAUDT");
    expect(screen.getByLabelText("Funding amount")).toHaveValue("");
    await act(async () => { finish(100_000_000_000n); });
    expect(screen.getByText("Wallet balance: 589 QAUDT")).toBeVisible();
    changeAmount("0.5");
    expect(screen.getByRole("alert")).toHaveTextContent("whole number");
    expect(submitButton()).toBeDisabled();
    changeAmount("590");
    expect(screen.getByRole("alert")).toHaveTextContent("Insufficient QAUDT");
    expect(submitButton()).toBeDisabled();
    changeAmount("1");
    expect(submitButton()).toBeEnabled();
    expect(model.fund).not.toHaveBeenCalled();
  });

  test("read failure keeps funding blocked and retry preserves the typed amount", async () => {
    const model = state({walletBalance:jest.fn().mockRejectedValueOnce(new Error("RPC timeout")).mockResolvedValueOnce(10_000_000_000n)});
    mount(<TipFundingModal state={model} onClose={jest.fn()}/>);
    await screen.findByText("Wallet balance unavailable.");
    changeAmount("73");
    expect(submitButton()).toBeDisabled();
    fireEvent.click(screen.getByRole("button",{name:"Retry"}));
    await screen.findByText("Wallet balance: 100 CKB");
    expect(submitButton()).toBeEnabled();
    expect(model.fund).not.toHaveBeenCalled();
  });

  test("the third reward menu contains only assets not used by other rewards", async () => {
    const model = state({assets:[...state().assets,udt,{...udt,id:"other",symbol:"SECOND"}]});
    mount(<TipProposalForm state={model}/>);
    const add=screen.getByRole("button",{name:"Add reward"});
    fireEvent.click(add);
    fireEvent.click(add);
    fireEvent.change(screen.getByLabelText("Reward 3 amount"),{target:{value:"5"}});
    menu("Reward 3 type");
    const other=await screen.findByRole("option",{name:"SECOND"});
    expect(screen.getAllByRole("option")).toHaveLength(2);
    expect(screen.getByRole("option",{name:"QAUDT"})).toBeInTheDocument();
    fireEvent.click(other);
    expect(screen.getByLabelText("Reward 3 amount")).toHaveValue("");
    expect(model.createProposal).not.toHaveBeenCalled();
  });

  test("removing the middle reward keeps the remaining amount and makes the released asset selectable", async () => {
    const model = state({assets:[...state().assets,udt]});
    mount(<TipProposalForm state={model}/>);
    const add=screen.getByRole("button",{name:"Add reward"});
    fireEvent.click(add);
    fireEvent.click(add);
    fireEvent.change(screen.getByLabelText("Reward 3 amount"),{target:{value:"42"}});
    fireEvent.click(screen.getByRole("button",{name:"Remove reward 2"}));
    expect(screen.queryByLabelText("Reward 3 type")).toBeNull();
    expect(screen.getByLabelText("Reward 2 type")).toHaveTextContent("QAUDT");
    expect(screen.getByLabelText("Reward 2 amount")).toHaveValue("42");
    menu("Reward 2 type");
    expect(await screen.findByRole("option",{name:"Points"})).toBeInTheDocument();
    expect(screen.queryByRole("option",{name:"CKB"})).toBeNull();
  });

  test("policy-limited duration is frozen for review and cannot be submitted after the capability disappears", async () => {
    const model=state({canChooseExpiration:true,settings:{...state().settings!,expirationSeconds:"604800"}});
    const page=mount(<TipProposalForm state={model}/>);
    expect(screen.getByLabelText("Proposal expiration")).toHaveTextContent("1 week");
    expect(screen.getByRole("button",{name:"Submit for review"})).toBeDisabled();
    menu("Proposal expiration");
    const option=await screen.findByRole("option",{name:"3 days"});
    expect(screen.queryByRole("option",{name:"1 month"})).toBeNull();
    expect(screen.queryByRole("option",{name:"No expiration"})).toBeNull();
    fireEvent.click(option);
    for(const [name,value] of [["Proposal title","Test"],["Recipient CKB address","ckt1qa"],["Contribution summary","Summary"],["Reward 1 amount","100"]]) {
      fireEvent.change(screen.getByLabelText(name),{target:{value}});
    }
    fireEvent.click(screen.getByRole("button",{name:"Submit for review"}));
    expect(screen.getByRole("dialog")).toHaveTextContent("3 days");
    fireEvent.click(screen.getByRole("button",{name:"Back"}));
    expect(screen.getByLabelText("Proposal expiration")).toHaveTextContent("3 days");
    fireEvent.click(screen.getByRole("button",{name:"Submit for review"}));
    page.rerender(<RevampThemeProvider><TipProposalForm state={{...model,canChooseExpiration:false}}/></RevampThemeProvider>);
    expect(screen.getByRole("button",{name:"Confirm & sign"})).toBeDisabled();
    expect(model.createProposal).not.toHaveBeenCalled();
  });

  test("changing the default policy cannot relabel a proposal under review", async () => {
    const model = state({canChooseExpiration:true});
    const page = mount(<TipProposalForm state={model}/>);
    for (const [name,value] of [["Proposal title","Test"],["Recipient CKB address","ckt1qa"],["Contribution summary","Summary"],["Reward 1 amount","100"]]) {
      fireEvent.change(screen.getByLabelText(name),{target:{value}});
    }
    fireEvent.click(screen.getByRole("button",{name:"Submit for review"}));
    expect(screen.getByRole("dialog")).toHaveTextContent("1 month");
    page.rerender(<RevampThemeProvider><TipProposalForm state={{...model,settings:{...model.settings!,expirationSeconds:"604800"}}}/></RevampThemeProvider>);
    expect(screen.getByRole("dialog")).toHaveTextContent("1 month");
    expect(screen.getByRole("button",{name:"Confirm & sign"})).toBeDisabled();
    expect(model.createProposal).not.toHaveBeenCalled();
  });

  test("verified policy sends the reviewed duration once", async () => {
    const model=state({canChooseExpiration:true});
    mount(<TipProposalForm state={model}/>);
    menu("Proposal expiration");
    fireEvent.click(await screen.findByRole("option",{name:"1 week"}));
    for(const [name,value] of [["Proposal title","Test"],["Recipient CKB address","ckt1qa"],["Contribution summary","Summary"],["Reward 1 amount","100"]]) {
      fireEvent.change(screen.getByLabelText(name),{target:{value}});
    }
    fireEvent.click(screen.getByRole("button",{name:"Submit for review"}));
    expect(model.createProposal).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button",{name:"Confirm & sign"}));
    await waitFor(()=>expect(model.createProposal).toHaveBeenCalledTimes(1));
    expect(model.createProposal).toHaveBeenCalledWith(expect.objectContaining({expirationSeconds:"604800"}));
  });
});

const payout = {id:"payment",kind:"granted" as const,actorLockHash:hash(1),at:1795600000000,transactionHash:hash(41)};
const approved = {...payout,id:"approval",kind:"approved" as const,transactionHash:hash(40)};
test("granted admin detail copies the full verified payout ID and links to the same testnet transaction", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator,"clipboard");
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText}});
  try {
    const row = detailRow();
    const selected = {...row,status:"granted" as const,data:{...row.data,granted_at:1795500000000n}};
    mount(<TipProposalDetail state={state({detailMode:true,selected,history:[payout,approved]})}/>);
    const record = screen.getByText("Granted at").parentElement!;
    expect(record.querySelector("time")).toHaveAttribute("datetime", new Date(payout.at).toISOString());
    expect(record).toHaveTextContent(/\(UTC[+-]\d\d:\d\d\)/);
    expect(screen.queryByText("Available pool")).not.toBeInTheDocument();
    expect(screen.queryByRole("button",{name:"Approve"})).not.toBeInTheDocument();
    expect(screen.getByRole("link",{name:"View payout transaction"})).toHaveAttribute("href",
      "https://pudge.explorer.nervos.org/transaction/"+payout.transactionHash);
    fireEvent.click(screen.getByRole("button",{name:"Copy payout transaction ID"}));
    expect(await screen.findByText("payout transaction ID copied.")).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(payout.transactionHash);
    writeText.mockRejectedValueOnce(new Error("Clipboard permission denied"));
    fireEvent.click(screen.getByRole("button",{name:"payout transaction ID copied"}));
    expect(await screen.findByText("Copy unavailable.")).toBeVisible();
    expect(screen.queryByText("payout transaction ID copied.")).not.toBeInTheDocument();
    expect(screen.getByRole("button",{name:"Copy payout transaction ID"})).toBeEnabled();
  } finally {
    if(descriptor) Object.defineProperty(navigator,"clipboard",descriptor);
    else Reflect.deleteProperty(navigator,"clipboard");
  }
});
test.each([
  {history:[approved]},
  {history:[payout],historyLoading:true},
  {history:[payout],historyError:"Confirmation unavailable"},
  {history:[payout,{...payout,id:"another",transactionHash:hash(42)}]},
])("never guesses a payout from incomplete or ambiguous history %#", (overrides) => {
  const selected = {...detailRow(),status:"granted" as const};
  mount(<TipProposalDetail state={state({detailMode:true,selected,...overrides})}/>);
  expect(screen.queryByRole("button",{name:"Copy payout transaction ID"})).not.toBeInTheDocument();
  expect(screen.queryByRole("link",{name:"View payout transaction"})).not.toBeInTheDocument();
});
test.each([
  ["approved","endorsing"],["endorsed","endorsing"],["approved","expired"],["endorsed","expired"],
] as const)("the reviewer who already %s sees only their own receipt when %s", (kind,status) => {
  const vote = {...approved,kind};
  const other = {...approved,id:"other",actorLockHash:hash(2),transactionHash:hash(43)};
  const selected = {...detailRow(),status,supporters:[hash(1),hash(2)],requiredApprovals:3};
  mount(<TipProposalDetail state={state({detailMode:true,selected,history:[other,vote]})}/>);
  expect(screen.getByText("Approved at")).toBeInTheDocument();
  expect(screen.getByRole("link",{name:"View approval transaction"})).toHaveAttribute("href",
    "https://pudge.explorer.nervos.org/transaction/"+vote.transactionHash);
  expect(screen.getByRole("button",{name:"Copy approval transaction ID"})).toBeEnabled();
  expect(screen.queryByRole("button",{name:/^Approve$|^Endorse$/})).not.toBeInTheDocument();
  expect(screen.queryByText("Payout transaction ID")).not.toBeInTheDocument();
});
test("another reviewer's approval cannot fill in a missing receipt or hide the shortfall", () => {
  const vote = {...approved,actorLockHash:hash(2)};
  const selected = {...detailRow(),supporters:[hash(1),hash(2)],requiredApprovals:3};
  mount(<TipProposalDetail state={state({detailMode:true,selected,history:[vote],pool:{ckb:0n,udts:[],cells:[]}})}/>);
  expect(screen.getByText("Approval transaction unavailable")).toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Copy approval transaction ID"})).not.toBeInTheDocument();
  expect(screen.getByText(/Shortfall/)).toBeInTheDocument();
});
