jest.mock("@/lib/revamp/use-tipping-description",()=>({useTippingDescription:()=>({data:null,isPending:false,error:null,refetch:jest.fn()})}));
import React from "react";
import {fireEvent,render,screen,waitFor,within} from "@testing-library/react";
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
function state(overrides:Partial<AdminTippingState>={}):AdminTippingState {
  return {scopeKey:"offline-ui-scope",access:"allowed",error:null,isAdmin:true,canManage:true,canApprove:true,detailMode:false,supportUnavailableReason:null,rows:[],recordsLoading:false,recordsError:null,selected:null,pool:{ckb:10000000000n,udts:[],cells:[]},poolLoading:false,poolError:null,
    adminLockHashes:[hash(1)],assets:[{id:"points",kind:"points",symbol:"Points",decimals:0},{id:"ckb",kind:"ckb",symbol:"CKB",decimals:8}],settings:{expirationSeconds:"2592000",approverLockHashes:[],thresholdsShannons:[]},
    settingsAvailable:false,settingsUnavailableReason:"Final reviewed QA upgrade required.",pendingReceipt:null,pendingReceiptError:null,archivedCapacityDiagnostic:null,checkPendingConfirmation:jest.fn().mockResolvedValue(hash(3)),archiveInvalidPending:jest.fn(),history:null,historyLoading:false,historyError:null,viewerLockHash:hash(1),people:new Map(),operation:null,
    approve:jest.fn(),createProposal:jest.fn().mockResolvedValue(hash(2)),fund:jest.fn().mockResolvedValue(hash(3)),saveSettings:jest.fn(),walletBalance:jest.fn().mockResolvedValue(100000000000n),resolveApprover:jest.fn(),
    onConnect:jest.fn(),onRetry:jest.fn(),onRefresh:jest.fn(),onRefreshHistory:jest.fn(),...overrides} as unknown as AdminTippingState;
}
function mount(children:React.ReactNode){return render(<RevampThemeProvider>{children}</RevampThemeProvider>);}
beforeEach(()=>{push.mockClear();localStorage.clear();});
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
  fireEvent.click(screen.getByRole("button",{name:"Add proposal"}));
  expect(await screen.findByText("Add at least one reward with an amount greater than zero.")).toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();expect(model.createProposal).not.toHaveBeenCalled();
});
test("a valid proposal requires a concrete review and one explicit confirmation",async()=>{
  const model=state();mount(<TipProposalForm state={model}/>);
  fireEvent.change(screen.getByLabelText("Proposal title"),{target:{value:"QA contribution"}});
  fireEvent.change(screen.getByLabelText("Recipient CKB address"),{target:{value:"ckt1qa-recipient"}});
  fireEvent.change(screen.getByLabelText("Contribution summary"),{target:{value:"Test contribution"}});
  fireEvent.change(screen.getByLabelText("Reward 1 amount"),{target:{value:"1"}});
  fireEvent.click(screen.getByRole("button",{name:"Add proposal"}));
  const dialog=await screen.findByRole("dialog");expect(within(dialog).getByText("ckt1qa-recipient")).toBeInTheDocument();expect(model.createProposal).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button",{name:"Confirm & sign"}));
  await waitFor(()=>expect(model.createProposal).toHaveBeenCalledTimes(1));
  await waitFor(()=>expect(push).toHaveBeenCalledWith(`/revamp/admin/tipping/${hash(2)}`));
});
test.each([false,true])("proposal feedback deduplicates identical errors but preserves distinct errors (distinct=%s)",async distinct=>{
  const failure="Contract code verification timed out.",operationError=distinct?"A different saved transaction needs confirmation.":failure;
  const model=state();model.createProposal=jest.fn(async()=>{model.operation={key:"offline-ui-scope",phase:"error",error:operationError};throw new Error(failure);});
  mount(<TipProposalForm state={model}/>);
  fireEvent.change(screen.getByLabelText("Proposal title"),{target:{value:"QA contribution"}});fireEvent.change(screen.getByLabelText("Recipient CKB address"),{target:{value:"ckt1qa-recipient"}});fireEvent.change(screen.getByLabelText("Contribution summary"),{target:{value:"Test contribution"}});fireEvent.change(screen.getByLabelText("Reward 1 amount"),{target:{value:"2"}});
  fireEvent.click(screen.getByRole("button",{name:"Add proposal"}));const dialog=await screen.findByRole("dialog");fireEvent.click(within(dialog).getByRole("button",{name:"Confirm & sign"}));
  await waitFor(()=>expect(within(dialog).getAllByRole("alert")).toHaveLength(distinct?2:1));
  expect(within(dialog).getAllByText(failure)).toHaveLength(1);if(distinct)expect(within(dialog).getByText(operationError)).toBeInTheDocument();expect(model.createProposal).toHaveBeenCalledTimes(1);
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
  fireEvent.change(screen.getByLabelText("Funding amount"),{target:{value:"100"}});fireEvent.click(screen.getByRole("button",{name:"Add funds"}));
  expect(fund).toHaveBeenCalledTimes(1);expect(onClose).not.toHaveBeenCalled();expect(screen.getByRole("button",{name:"Add funds"})).toBeDisabled();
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
  expect(preview.getByText("30 days")).toBeInTheDocument();
  expect(preview.getByText(hash(3))).toBeInTheDocument();
  expect(saveSettings).not.toHaveBeenCalled();
  fireEvent.click(preview.getByRole("button",{name:"Confirm & sign"}));
  await waitFor(()=>expect(saveSettings).toHaveBeenCalledWith({expirationDays:"30",thresholdsCkb:["100","5000","10000"],approverLockHashes:[hash(3)]},settings));
});
test("completed proposals show recorded votes without implying a historical threshold",()=>{
  mount(<TipProposalDetail state={state({detailMode:true,selected:{...detailRow(),status:"granted",requiredApprovals:1}})}/>);
  expect(screen.getByText("1 approval recorded")).toBeInTheDocument();
});
function detailRow():AdminTipRow{return {id:hash(3),title:"Offline proposal detail",summary:"A contributor reward",createdAt:1795600000000,expiresAt:null,status:"endorsing",supporters:[hash(1)],requiredApprovals:2,proposer:{lockHash:hash(1),name:null,address:null},recipient:{lockHash:hash(2),name:null,address:null},rewards:[{asset:{id:"ckb",kind:"ckb",symbol:"CKB",decimals:8},amount:10000000000n,precisionKnown:true}],data:{metadata:{long_description:""}}} as AdminTipRow;}
test.each([[1, "1 / 1 approval"], [2, "1 / 2 approvals"]] as const)("uses the correct approval unit for a threshold of %i", (requiredApprovals, label) => {
  const selected = {...detailRow(), requiredApprovals};
  mount(<TipProposalDetail state={state({detailMode:true, selected})}/>);
  expect(screen.getByText(label)).toBeInTheDocument();
});
test("a configured standalone Approver endorses only after explicit review and wallet confirmation",async()=>{
  const approve=jest.fn().mockResolvedValue(hash(4)),model=state({detailMode:true,isAdmin:false,canManage:false,canApprove:true,viewerLockHash:hash(9),selected:detailRow(),approve});
  mount(<TipProposalDetail state={model}/>);expect(approve).not.toHaveBeenCalled();fireEvent.click(screen.getByRole("button",{name:"Endorse"}));
  const dialog=await screen.findByRole("dialog");expect(within(dialog).getByText(hash(2))).toBeInTheDocument();expect(approve).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button",{name:"Confirm & sign"}));await waitFor(()=>expect(approve).toHaveBeenCalledTimes(1));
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
test("the real legacy016c recovery entry requires a public body and preserves the creation draft",async()=>{
  const proof=actualCapacityProof as unknown as NonNullable<AdminTippingState["archivedCapacityDiagnostic"]>,archiveInvalidPending=jest.fn().mockResolvedValue(proof),saved={schema:"ckboost-admin-tip-pending/v1" as const,action:proof.action,transactionHash:proof.transactionHash},model=state({pendingReceipt:saved,archiveInvalidPending}),view=mount(<TipProposalForm state={model}/>);
  const archive=screen.getByRole("button",{name:"Verify capacity & archive · no signing"});expect(archive).toBeDisabled();expect(archiveInvalidPending).not.toHaveBeenCalled();fireEvent.change(screen.getByLabelText("Proposal title"),{target:{value:"Keep this filled draft"}});fireEvent.change(screen.getByLabelText("Public transaction JSON or canonical hex"),{target:{value:JSON.stringify(actualPublicTransaction)}});expect(archive).toBeEnabled();fireEvent.click(archive);await waitFor(()=>expect(archiveInvalidPending).toHaveBeenCalledTimes(1));expect(archiveInvalidPending).toHaveBeenCalledWith(JSON.stringify(actualPublicTransaction));expect(model.createProposal).not.toHaveBeenCalled();
  const updated=state({...model,pendingReceipt:null,archivedCapacityDiagnostic:proof,operation:{key:"offline-ui-scope",phase:"invalid",transactionHash:proof.transactionHash}});view.rerender(<RevampThemeProvider><TipProposalForm state={updated}/></RevampThemeProvider>);expect(await screen.findByText(/This invalid transaction was archived locally/)).toBeInTheDocument();expect(screen.getByText(/576 CKB provided; 630 CKB required \(54 CKB short\)/)).toBeInTheDocument();expect(screen.getByLabelText("Proposal title")).toHaveValue("Keep this filled draft");expect(screen.queryByText(/Transaction confirmed/)).not.toBeInTheDocument();expect(model.approve).not.toHaveBeenCalled();expect(model.fund).not.toHaveBeenCalled();
  const old=Object.getOwnPropertyDescriptor(URL,"createObjectURL"),revoke=Object.getOwnPropertyDescriptor(URL,"revokeObjectURL"),create=jest.fn(()=>"blob:public-diagnostic"),click=jest.spyOn(HTMLAnchorElement.prototype,"click").mockImplementation(()=>{});Object.defineProperty(URL,"createObjectURL",{configurable:true,value:create});Object.defineProperty(URL,"revokeObjectURL",{configurable:true,value:jest.fn()});
  try{fireEvent.click(screen.getByRole("button",{name:"Download archived public diagnostic"}));expect(create).toHaveBeenCalledWith(expect.any(Blob));expect(click).toHaveBeenCalledTimes(1);}finally{click.mockRestore();if(old)Object.defineProperty(URL,"createObjectURL",old);else delete (URL as unknown as Record<string,unknown>).createObjectURL;if(revoke)Object.defineProperty(URL,"revokeObjectURL",revoke);}
});
test("a captured V2 public body needs no manual import and never archives automatically",()=>{
  const proof=actualCapacityProof as unknown as NonNullable<AdminTippingState["archivedCapacityDiagnostic"]>,model=state({pendingReceipt:proof.diagnosticReceipt});mount(<TipPendingConfirmation state={model}/>);expect(screen.queryByLabelText("Public transaction JSON or canonical hex")).not.toBeInTheDocument();expect(screen.getByRole("button",{name:"Verify capacity & archive · no signing"})).toBeEnabled();expect(screen.getByRole("button",{name:"Download saved public receipt"})).toBeInTheDocument();expect(model.archiveInvalidPending).not.toHaveBeenCalled();expect(model.checkPendingConfirmation).not.toHaveBeenCalled();expect(model.createProposal).not.toHaveBeenCalled();
});
test("a pending node response keeps the saved recovery UI and never claims invalid or confirmed",async()=>{
  const proof=actualCapacityProof as unknown as NonNullable<AdminTippingState["archivedCapacityDiagnostic"]>,model=state({pendingReceipt:proof.diagnosticReceipt,archiveInvalidPending:jest.fn().mockRejectedValue(new Error("The transaction is still pending. Keep its receipt."))});mount(<TipPendingConfirmation state={model}/>);fireEvent.click(screen.getByRole("button",{name:"Verify capacity & archive · no signing"}));expect(await screen.findByRole("alert")).toHaveTextContent("still pending");expect(screen.getByRole("button",{name:"Check pending confirmation"})).toBeInTheDocument();expect(screen.queryByText(/was archived locally/)).not.toBeInTheDocument();expect(screen.queryByText(/Transaction confirmed/)).not.toBeInTheDocument();expect(model.createProposal).not.toHaveBeenCalled();expect(model.approve).not.toHaveBeenCalled();
});
