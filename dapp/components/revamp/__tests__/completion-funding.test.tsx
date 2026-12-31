import {act,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {CompletionFundingWorkspace} from "../completion-funding";
import {readCompletionFunding,prepareCompletionFunding,completionFundingAction,type CompletionFundingPrepared,type CompletionFundingReceipt} from "@/lib/revamp/completion-funding";
import {currentReviewFunding,FundingBalanceError,startReviewFunding,takeReviewFundingReturn,takeReviewFundingSelection} from "@/lib/revamp/submission-review-feedback";
import {QA_UDT_TYPE_SCRIPT} from "@/lib/revamp/qa-udt-setup";
let mockMutationBlock="";
jest.mock("@/lib/revamp/use-campaign-mutation",()=>({useCampaignMutationBlock:()=>mockMutationBlock}));

test("a concluded pool blocks new funding without hiding a saved deposit or its confirmation",async()=>{
  mockMutationBlock="Campaign concluded.";
  try{
    jest.mocked(completionFundingAction.read).mockReturnValue({...receipt,phase:"signed"});
    render(<CompletionFundingWorkspace campaignTypeId={id}/>);
    expect(await screen.findByRole("button",{name:"Check confirmation"})).toBeEnabled();
    expect(screen.getByRole("button",{name:"Save transaction receipt"})).toBeEnabled();
    expect(screen.getByRole("button",{name:"Submit saved signature"})).toBeDisabled();
    expect(screen.queryByLabelText("Add QAUDT")).toBeNull();
  }finally{mockMutationBlock="";}
});
let mockSigner:{client:object;getRecommendedAddressObj:()=>Promise<{script:{hash:()=>string}}>};
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{...jest.requireActual("@ckb-ccc/core").ccc,useSigner:()=>mockSigner,useCcc:()=>({open:jest.fn()})}}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>null}));
jest.mock("@/lib/revamp/completion-funding",()=>({fundingBalanceIssue:jest.requireActual("@/lib/revamp/completion-funding").fundingBalanceIssue,readCompletionFunding:jest.fn(),prepareCompletionFunding:jest.fn(),completionFundingAction:{read:jest.fn(),sign:jest.fn(),broadcast:jest.fn(),confirmation:jest.fn(),archiveConfirmed:jest.fn()}}));
jest.mock("../site-shell",()=>({RevampSiteShell:({children}:{children:React.ReactNode})=><>{children}</>}));
jest.mock("next/link",()=>({__esModule:true,default:({children,href,onNavigate}:{children:React.ReactNode;href:string;onNavigate?:()=>void})=>
 <a href={href} onClick={event=>{event.preventDefault();onNavigate?.();}}>{children}</a>}));
const id=`0x${"11".repeat(32)}`,hash=`0x${"22".repeat(32)}`,actor=`0x${"33".repeat(32)}`;
const loaded={campaignData:{metadata:{title:"QA rewards"}},native:false,udt:true,nativeBalance:0n,tokenBalance:100n} as unknown as Awaited<ReturnType<typeof readCompletionFunding>>;
const prepared={schema:"ckboost-completion-funding-prepared/v1",campaignTypeId:id,campaignTitle:"QA rewards",actorLockHash:actor,nativeShannons:"0",tokenUnits:"100",fundingBaseline:{nativeBalance:"0",tokenBalance:"100"},feeShannons:"100000",storageShannons:"15400000000",transactionHash:hash} as CompletionFundingPrepared;
const receipt={...prepared,schema:"ckboost-completion-funding-receipt/v1",phase:"broadcast-attempted"} satisfies CompletionFundingReceipt;
beforeEach(()=>{jest.clearAllMocks();mockSigner={client:{},getRecommendedAddressObj:jest.fn(async()=>({script:{hash:()=>actor}}))};jest.mocked(readCompletionFunding).mockResolvedValue(loaded);jest.mocked(prepareCompletionFunding).mockResolvedValue(prepared);jest.mocked(completionFundingAction.read).mockReturnValue(null);jest.mocked(completionFundingAction.sign).mockResolvedValue({...receipt,phase:"signed"});jest.mocked(completionFundingAction.broadcast).mockResolvedValue(receipt);jest.mocked(completionFundingAction.confirmation).mockResolvedValue({status:"confirmed",confirmations:6});jest.mocked(completionFundingAction.archiveConfirmed).mockResolvedValue();});
async function ready(){const rendered=render(<CompletionFundingWorkspace campaignTypeId={id}/>);await screen.findByLabelText("Add QAUDT");return rendered;}
async function review(){fireEvent.change(screen.getByLabelText("Add QAUDT"),{target:{value:"100"}});fireEvent.click(screen.getByRole("button",{name:"Review reward deposit"}));await screen.findByRole("button",{name:"Confirm & sign"});}
const dismiss=()=>screen.queryByRole("button",{name:/Dismiss notification/});
describe("deposit wallet handoff",()=>{
 afterEach(()=>sessionStorage.clear());
 const begin=async()=>{
  const page=await ready();await review();
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"Confirm & sign"}));});
  return page;
 };
 test("separates preflight, wallet dispatch, durable signature and submission",async()=>{
  let dispatch!:()=>void,sign!:()=>void,submit!:()=>void;
  jest.mocked(completionFundingAction.sign).mockImplementationOnce(async(_signer,_value,_guard,_store,request)=>{
   dispatch=request!;
   await new Promise<void>(resolve=>{sign=resolve;});
   return {...receipt,phase:"signed"};
  });
  jest.mocked(completionFundingAction.broadcast).mockImplementationOnce(async()=>{
   await new Promise<void>(resolve=>{submit=resolve;});
   return receipt;
  });
  await begin();
  expect(await screen.findByText(/Checking permissions and balances/)).toBeVisible();
  await waitFor(()=>expect(dispatch).toBeDefined());
  expect(screen.queryByText(/Waiting for your wallet/)).toBeNull();
  act(()=>dispatch());
  expect(screen.getByText(/Waiting for your wallet/)).toBeVisible();
  expect(screen.getByRole("button",{name:"Confirm & sign"})).toBeDisabled();
  await act(async()=>sign());
  expect(await screen.findByText(/Signature saved\. Checking/)).toBeVisible();
  expect(screen.queryByText(/Waiting for your wallet/)).toBeNull();
  await act(async()=>submit());
  expect(await screen.findByText(/Deposit submitted/)).toBeVisible();
  expect(screen.queryByText(/Signature saved\. Checking/)).toBeNull();
  expect(completionFundingAction.sign).toHaveBeenCalledTimes(1);
  expect(completionFundingAction.broadcast).toHaveBeenCalledTimes(1);
 });
 test("an interrupted wallet response leaves only a hash for this tab, campaign and wallet",async()=>{
  jest.mocked(completionFundingAction.sign).mockImplementationOnce(async(_s,_v,_g,_store,request)=>{
   request!();throw Error("Wallet disconnected");
  });
  const page=await begin();
  expect(await screen.findByText(/No signed receipt was found/)).toBeVisible();
  expect(screen.queryByRole("button",{name:"Confirm & sign"})).toBeNull();
  page.unmount();
  const other=render(<CompletionFundingWorkspace campaignTypeId={hash}/>);
  await screen.findByLabelText("Add QAUDT");
  expect(screen.queryByText(/No signed receipt/)).toBeNull();
  other.unmount();
  const first=mockSigner;
  mockSigner={client:{},getRecommendedAddressObj:async()=>({script:{hash:()=>id}})};
  const switched=await ready();
  expect(screen.queryByText(/No signed receipt/)).toBeNull();
  switched.unmount();
  mockSigner=first;
  const resumed=render(<CompletionFundingWorkspace campaignTypeId={id} initialToken="100"/>);
  expect(await screen.findByLabelText("Add QAUDT")).toHaveValue("");
  expect(screen.getByText(hash).closest("a")).toHaveAttribute("href","https://pudge.explorer.nervos.org/transaction/"+hash);
  expect(screen.queryByRole("button",{name:"Submit saved signature"})).toBeNull();
  expect(screen.queryByRole("button",{name:"Check confirmation"})).toBeNull();
  expect(completionFundingAction.sign).toHaveBeenCalledTimes(1);
  expect(completionFundingAction.broadcast).not.toHaveBeenCalled();
  resumed.unmount();
  jest.mocked(completionFundingAction.read).mockReturnValue(receipt);
  render(<CompletionFundingWorkspace campaignTypeId={id}/>);
  expect(await screen.findByRole("button",{name:"Check confirmation"})).toBeEnabled();
  expect(screen.queryByText(/No signed receipt/)).toBeNull();
 });
 test("explicit rejection does not leave a request hint",async()=>{
  jest.mocked(completionFundingAction.sign).mockImplementationOnce(async(_s,_v,_g,_store,request)=>{
   request!();throw Object.assign(Error("Denied"),{code:4001});
  });
  const page=await begin();
  expect(await screen.findByRole("alert")).toHaveTextContent("Denied");
  page.unmount();await ready();
  expect(screen.queryByText(/No signed receipt/)).toBeNull();
  expect(completionFundingAction.broadcast).not.toHaveBeenCalled();
 });
});
test.each([
 ["balance","Insufficient funds in wallet."],
 ["fee","Not enough CKB for fees."],
] as const)("shows a proven %s shortage before wallet signing",async(reason,expected)=>{
 jest.mocked(prepareCompletionFunding).mockRejectedValueOnce(new FundingBalanceError(reason,"Detailed balance error"));
 await ready();
 fireEvent.change(screen.getByLabelText("Add QAUDT"),{target:{value:"100"}});
 fireEvent.click(screen.getByRole("button",{name:"Review reward deposit"}));
 expect(await screen.findByRole("alert")).toHaveTextContent("Detailed balance error");
 expect(dismiss()).toHaveAttribute("data-tone","error");
 expect(dismiss()).toHaveTextContent(expected);
 expect(completionFundingAction.sign).not.toHaveBeenCalled();
});

test("reports an explicit funding cancellation only at signing and clears feedback on wallet change",async()=>{
 const page=await ready();await review();
 jest.mocked(completionFundingAction.sign).mockRejectedValueOnce(Object.assign(Error("Denied"),{code:4001}));
 fireEvent.click(screen.getByRole("button",{name:"Confirm & sign"}));
 expect(await screen.findByRole("button",{name:"Dismiss notification · Funding canceled in wallet."})).toHaveAttribute("data-tone","warning");
 expect(screen.getByRole("alert")).toHaveTextContent("Denied");
 expect(screen.getByRole("button",{name:"Confirm & sign"})).toBeEnabled();
 expect(screen.getByRole("button",{name:"Back"})).toBeEnabled();
 expect(completionFundingAction.broadcast).not.toHaveBeenCalled();
 mockSigner={...mockSigner};
 page.rerender(<CompletionFundingWorkspace campaignTypeId={id}/>);
 await screen.findByLabelText("Add QAUDT");
 expect(dismiss()).toBeNull();
});

test.each(["unknown","pending","rejected"] as const)("shows a failure only for a rejected deposit and keeps %s receipts checkable",async status=>{
 jest.mocked(completionFundingAction.read).mockReturnValue(receipt);
 jest.mocked(completionFundingAction.confirmation).mockResolvedValue({status,confirmations:0});
 render(<CompletionFundingWorkspace campaignTypeId={id}/>);
 const check=await screen.findByRole("button",{name:"Check confirmation"});
 fireEvent.click(check);
 await screen.findByText(/Keep the saved receipt/);
 if(status==="rejected"){
  expect(dismiss()).toHaveTextContent("Funding transaction failed.");
  expect(dismiss()).toHaveAttribute("data-tone","error");
  fireEvent.click(dismiss()!);
  fireEvent.click(check);
  await waitFor(()=>expect(check).toBeEnabled());
 }
 expect(dismiss()).toBeNull();
 expect(check).toBeEnabled();
 expect(completionFundingAction.sign).not.toHaveBeenCalled();
 expect(completionFundingAction.archiveConfirmed).not.toHaveBeenCalled();
});

test("exposes the mobile receipt action on rejection once without resubmitting",async()=>{
 const original=Object.getOwnPropertyDescriptor(HTMLElement.prototype,"scrollIntoView");
 const width=window.innerWidth;
 const scrolled=jest.fn();
 Object.defineProperty(HTMLElement.prototype,"scrollIntoView",{configurable:true,value:scrolled});
 try{
  Object.defineProperty(window,"innerWidth",{configurable:true,value:375});
  jest.mocked(completionFundingAction.read).mockReturnValue(receipt);
  jest.mocked(completionFundingAction.confirmation)
    .mockResolvedValueOnce({status:"pending",confirmations:0})
    .mockResolvedValue({status:"rejected",confirmations:0});
  render(<CompletionFundingWorkspace campaignTypeId={id}/>);
  const check=await screen.findByRole("button",{name:"Check confirmation"});
  const save=screen.getByRole("button",{name:"Save transaction receipt"});
  fireEvent.click(check);await screen.findByText(/Deposit pending/);
  expect(scrolled).not.toHaveBeenCalled();
  fireEvent.click(check);await screen.findByText(/Deposit rejected/);
  expect(scrolled.mock.contexts).toContain(save);
  expect(scrolled).toHaveBeenCalledWith({block:"nearest"});
  fireEvent.click(check);await waitFor(()=>expect(check).toBeEnabled());
  expect(scrolled).toHaveBeenCalledTimes(1);
  expect(completionFundingAction.sign).not.toHaveBeenCalled();
  expect(completionFundingAction.broadcast).not.toHaveBeenCalled();
 }finally{
  Object.defineProperty(window,"innerWidth",{configurable:true,value:width});
  if(original)Object.defineProperty(HTMLElement.prototype,"scrollIntoView",original);
  else Reflect.deleteProperty(HTMLElement.prototype,"scrollIntoView");
 }
});

test("does not mistake a lost submission acknowledgement for wallet cancellation or rejection",async()=>{
 await ready();await review();
 jest.mocked(completionFundingAction.broadcast).mockImplementationOnce(async()=>{
  jest.mocked(completionFundingAction.read).mockReturnValue(receipt);
  throw Object.assign(Error("Connection lost"),{code:4001});
 });
 fireEvent.click(screen.getByRole("button",{name:"Confirm & sign"}));
 await screen.findByRole("button",{name:"Check confirmation"});
 expect(dismiss()).toBeNull();
 expect(screen.getByRole("alert")).toHaveTextContent("Connection lost");
});

const selection={campaignTypeId:id,actorLockHash:actor,questId:1,userTypeIds:[hash]};
function shortfall(native=0n,token=100n,approved:string[]=[]){
 return {...loaded,tokenBalance:0n,native:native>0n,snapshot:{lockHash:actor},
  lock:{codeHash:id,hashType:"type",args:hash},campaignData:{metadata:{title:"QA rewards"},quests:[{
   quest_id:1,accepted_submission_user_type_ids:approved,rewards_on_completion:[{
    ckb_amount:native,nft_assets:[],udt_assets:[{amount:token,udt_script:QA_UDT_TYPE_SCRIPT}],
   }],
  }]}} as unknown as typeof loaded;
}
test.each(["Return to review submissions","← Review submissions"])("returning via %s after archiving confirms the selection once",async link=>{
 jest.mocked(readCompletionFunding).mockResolvedValue(shortfall());
 startReviewFunding(mockSigner,selection);
 await ready();await review();
 fireEvent.click(screen.getByRole("button",{name:"Confirm & sign"}));
 fireEvent.click(await screen.findByRole("button",{name:"Check confirmation"}));
 await screen.findByRole("link",{name:"Return to review submissions"});
 const back=screen.getByRole("link",{name:link});
 expect(completionFundingAction.archiveConfirmed).toHaveBeenCalledTimes(1);
 expect(screen.queryByRole("button",{name:"Review reward deposit"})).toBeNull();
 fireEvent.click(back);
 expect(takeReviewFundingReturn(mockSigner,selection)).toBe(true);
 expect(takeReviewFundingReturn(mockSigner,selection)).toBe(false);
});
test("a delayed deposit confirmation restores the pending row once without reviving the quote",async()=>{
 jest.mocked(readCompletionFunding).mockResolvedValue(shortfall());
 startReviewFunding(mockSigner,selection);
 await ready();await review();
 fireEvent.click(screen.getByRole("button",{name:"Confirm & sign"}));
 const check=await screen.findByRole("button",{name:"Check confirmation"});
 const clock=jest.spyOn(Date,"now").mockReturnValue(Date.now()+14*60_000);
 try{
  expect(currentReviewFunding(mockSigner,id,actor)).toBeUndefined();
  fireEvent.click(check);
  const back=await screen.findByRole("link",{name:"Return to review submissions"});
  expect(completionFundingAction.archiveConfirmed).toHaveBeenCalledTimes(1);
  expect(currentReviewFunding(mockSigner,id,actor)).toBeUndefined();
  fireEvent.click(back);
  const pending=()=>[{key:"other",userTypeId:actor},{key:"selected",userTypeId:hash}];
  expect(takeReviewFundingSelection(mockSigner,selection,pending)).toEqual({questId:1,key:"selected",count:1,confirmed:true});
  expect(takeReviewFundingSelection(mockSigner,selection,pending)).toBeUndefined();
  expect(completionFundingAction.sign).toHaveBeenCalledTimes(1);
  expect(completionFundingAction.broadcast).toHaveBeenCalledTimes(1);
 }finally{clock.mockRestore();}
});
test("archive failure cannot extend an expired handoff or discard the unarchived deposit",async()=>{
 jest.mocked(readCompletionFunding).mockResolvedValue(shortfall());
 startReviewFunding(mockSigner,selection);
 await ready();await review();
 fireEvent.click(screen.getByRole("button",{name:"Confirm & sign"}));
 const check=await screen.findByRole("button",{name:"Check confirmation"});
 jest.mocked(completionFundingAction.read).mockReturnValue(receipt);
 jest.mocked(completionFundingAction.archiveConfirmed).mockRejectedValueOnce(Error("Archive failed"));
 const clock=jest.spyOn(Date,"now").mockReturnValue(Date.now()+14*60_000);
 try{
  fireEvent.click(check);
  expect(await screen.findByRole("alert")).toHaveTextContent("Archive failed");
  expect(screen.getByRole("button",{name:"Check confirmation"})).toBeEnabled();
  expect(screen.queryByRole("link",{name:"Return to review submissions"})).toBeNull();
  expect(takeReviewFundingSelection(mockSigner,selection,()=>[{key:"selected",userTypeId:hash}])).toBeUndefined();
  expect(completionFundingAction.sign).toHaveBeenCalledTimes(1);
 }finally{clock.mockRestore();}
});
test("enforces the actual selected minimum and the native change minimum for a mixed top-up",async()=>{
 const unit=100_000_000n;
 const data={...shortfall(100n*unit,1n),nativeBalance:154n*unit};
 jest.mocked(readCompletionFunding).mockResolvedValue(data);
 startReviewFunding(mockSigner,{...selection,userTypeIds:[hash,actor]});
 render(<CompletionFundingWorkspace campaignTypeId={id} initialNative="119" initialToken="1"/>);
 const button=await screen.findByRole("button",{name:"Review reward deposit"});
 expect(screen.getByText(/at least 119 tCKB \+ 2 QAUDT/)).toBeVisible();
 expect(screen.getByRole("alert")).toHaveTextContent(/must cover the selected/);
 expect(button).toBeDisabled();
 fireEvent.change(screen.getByLabelText("Add QAUDT"),{target:{value:"2"}});
 fireEvent.change(screen.getByLabelText("Add tCKB"),{target:{value:"118"}});
 expect(button).toBeDisabled();
 expect(prepareCompletionFunding).not.toHaveBeenCalled();
 fireEvent.change(screen.getByLabelText("Add tCKB"),{target:{value:"119"}});
 expect(button).toBeEnabled();
 fireEvent.click(button);
 await screen.findByRole("button",{name:"Confirm & sign"});
 const validate=jest.mocked(prepareCompletionFunding).mock.calls[0][5]!;
 expect(()=>validate(data)).not.toThrow();
 expect(()=>validate({...data,tokenBalance:1n})).toThrow(/funding changed/);
 expect(()=>validate({...data,campaignData:shortfall(100n*unit,1n,[hash]).campaignData})).toThrow(/already been approved/);
 expect(completionFundingAction.sign).not.toHaveBeenCalled();
});
test("manual top-up can cover one submission exactly but cannot strand native change below capacity",async()=>{
 jest.mocked(readCompletionFunding).mockResolvedValue(shortfall(100n*100_000_000n,1n));
 startReviewFunding(mockSigner,selection);
 render(<CompletionFundingWorkspace campaignTypeId={id} initialNative="200" initialToken="2"/>);
 const button=await screen.findByRole("button",{name:"Review reward deposit"});
 expect(button).toBeEnabled();
 fireEvent.change(screen.getByLabelText("Add tCKB"),{target:{value:"101"}});
 expect(screen.getByRole("alert")).toHaveTextContent(/any change must each be zero or at least 73 tCKB/);
 expect(button).toBeDisabled();
 fireEvent.change(screen.getByLabelText("Add tCKB"),{target:{value:"100"}});
 fireEvent.change(screen.getByLabelText("Add QAUDT"),{target:{value:"1"}});
 expect(screen.queryByRole("alert")).toBeNull();
 expect(button).toBeEnabled();
 fireEvent.click(button);
 await screen.findByRole("button",{name:"Confirm & sign"});
 expect(prepareCompletionFunding).toHaveBeenCalledWith(mockSigner,id,"100","1",expect.any(Function),expect.any(Function));
 expect(completionFundingAction.sign).not.toHaveBeenCalled();
});
test.each(["approved","funded","wallet","expired"])("blocks a stale %s review before requesting a signature",async mode=>{
 const data=shortfall(0n,100n,mode==="approved"?[hash]:[]);
 if(mode==="funded")data.tokenBalance=100n;
 jest.mocked(readCompletionFunding).mockResolvedValue(data);
 startReviewFunding(mockSigner,selection);
 const page=render(<CompletionFundingWorkspace campaignTypeId={id} initialToken="100"/>);
 await screen.findByRole("button",{name:"Review reward deposit"});
 if(mode==="wallet"){
  mockSigner={...mockSigner};
  page.rerender(<CompletionFundingWorkspace campaignTypeId={id} initialToken="100"/>);
 }
 if(mode==="expired"){
  fireEvent.click(screen.getByRole("button",{name:"Review reward deposit"}));
  const sign=await screen.findByRole("button",{name:"Confirm & sign"});
  const clock=jest.spyOn(Date,"now").mockReturnValue(Date.now()+610_000);
  try{
   await act(async()=>{fireEvent.click(sign);});
  }finally{clock.mockRestore();}
 }else{
  expect(await screen.findByRole("button",{name:"Review reward deposit"})).toBeDisabled();
  expect(prepareCompletionFunding).not.toHaveBeenCalled();
 }
 expect(await screen.findByRole("alert")).toHaveTextContent("Return to review submissions.");
 expect(completionFundingAction.sign).not.toHaveBeenCalled();
 expect(completionFundingAction.broadcast).not.toHaveBeenCalled();
});
test("a signature that arrives after preview must be inspected instead of automatically broadcast",async()=>{
 await ready();await review();
 jest.mocked(completionFundingAction.read).mockReturnValue({...receipt,phase:"signed"});
 fireEvent.click(screen.getByRole("button",{name:"Confirm & sign"}));
 await screen.findByRole("button",{name:"Submit saved signature"});
 expect(completionFundingAction.sign).not.toHaveBeenCalled();
 expect(completionFundingAction.broadcast).not.toHaveBeenCalled();
});
test("shows actual shared funding and a separate explicit deposit review before any signature",async()=>{await ready();expect(screen.getByText("100 QAUDT")).toBeInTheDocument();expect(screen.queryByLabelText("Add tCKB")).not.toBeInTheDocument();await review();expect(screen.getByText("154 tCKB")).toBeInTheDocument();expect(screen.getByText("0.001 tCKB")).toBeInTheDocument();expect(prepareCompletionFunding).toHaveBeenCalledWith(mockSigner,id,"","100",expect.any(Function));expect(completionFundingAction.sign).not.toHaveBeenCalled();});
test("requires one user signature, prevents duplicate clicks and confirms before clearing its receipt",async()=>{await ready();await review();fireEvent.click(screen.getByRole("button",{name:"Confirm & sign"}));await screen.findByRole("button",{name:"Check confirmation"});expect(completionFundingAction.sign).toHaveBeenCalledTimes(1);expect(completionFundingAction.broadcast).toHaveBeenCalledTimes(1);expect(screen.queryByLabelText("Add QAUDT")).not.toBeInTheDocument();jest.mocked(readCompletionFunding).mockResolvedValue({...loaded,tokenBalance:200n});fireEvent.click(screen.getByRole("button",{name:"Check confirmation"}));await screen.findByText("200 QAUDT");expect(completionFundingAction.archiveConfirmed).toHaveBeenCalledTimes(1);});
test("restores an uncertain submitted deposit without permitting a second signature",async()=>{jest.mocked(completionFundingAction.read).mockReturnValue(receipt);render(<CompletionFundingWorkspace campaignTypeId={id}/>);await screen.findByRole("button",{name:"Check confirmation"});expect(screen.queryByRole("button",{name:"Confirm & sign"})).not.toBeInTheDocument();expect(screen.queryByLabelText("Add QAUDT")).not.toBeInTheDocument();jest.mocked(completionFundingAction.confirmation).mockResolvedValue({status:"unknown",confirmations:0});fireEvent.click(screen.getByRole("button",{name:"Check confirmation"}));await screen.findByText(/Keep the saved receipt/);expect(completionFundingAction.sign).not.toHaveBeenCalled();expect(completionFundingAction.archiveConfirmed).not.toHaveBeenCalled();});
test("discards an old-wallet preparation resolving after the account changes",async()=>{let resolve!:(p:CompletionFundingPrepared)=>void;const pending=new Promise<CompletionFundingPrepared>(r=>{resolve=r;});jest.mocked(prepareCompletionFunding).mockReturnValue(pending);const view=await ready();fireEvent.change(screen.getByLabelText("Add QAUDT"),{target:{value:"100"}});fireEvent.click(screen.getByRole("button",{name:"Review reward deposit"}));await waitFor(()=>expect(prepareCompletionFunding).toHaveBeenCalledTimes(1));mockSigner={...mockSigner};view.rerender(<CompletionFundingWorkspace campaignTypeId={id}/>);await act(async()=>{resolve(prepared);});expect(screen.queryByRole("button",{name:"Confirm & sign"})).not.toBeInTheDocument();expect(completionFundingAction.sign).not.toHaveBeenCalled();});
test("access failures show no deposit form or signature controls",async()=>{jest.mocked(readCompletionFunding).mockRejectedValue(Error("Only current Edit permission can fund"));render(<CompletionFundingWorkspace campaignTypeId={id}/>);await screen.findByRole("alert");expect(screen.queryByLabelText("Add QAUDT")).not.toBeInTheDocument();expect(screen.queryByRole("button",{name:"Confirm & sign"})).not.toBeInTheDocument();});
test.each(["no handoff","expired","other wallet","other campaign"] as const)("drops stale URL suggestions with %s and permits an explicit manual top-up",async mode=>{
 const data={...shortfall(200n*100_000_000n),nativeBalance:400n*100_000_000n,tokenBalance:200n};
 jest.mocked(readCompletionFunding).mockResolvedValue(data);
 if(mode==="expired"){
  const clock=jest.spyOn(Date,"now").mockReturnValue(Date.now()-610_000);
  try{startReviewFunding(mockSigner,selection);}finally{clock.mockRestore();}
 }
 if(mode==="other wallet")startReviewFunding(mockSigner,{...selection,actorLockHash:hash});
 if(mode==="other campaign")startReviewFunding(mockSigner,{...selection,campaignTypeId:hash});
 render(<CompletionFundingWorkspace campaignTypeId={id} initialNative="400" initialToken="200"/>);
 expect(await screen.findByLabelText("Add tCKB")).toHaveValue("");
 expect(screen.getByLabelText("Add QAUDT")).toHaveValue("");
 expect(screen.getByText(/original review selection is unavailable/)).toBeVisible();
 const button=screen.getByRole("button",{name:"Review reward deposit"});
 expect(button).toBeDisabled();
 fireEvent.click(button);
 expect(prepareCompletionFunding).not.toHaveBeenCalled();
 fireEvent.change(screen.getByLabelText("Add tCKB"),{target:{value:"101"}});
 fireEvent.click(button);
 await screen.findByRole("button",{name:"Confirm & sign"});
 expect(prepareCompletionFunding).toHaveBeenCalledWith(mockSigner,id,"101","",expect.any(Function));
 expect(completionFundingAction.sign).not.toHaveBeenCalled();
});
test.each(["changed","legacy"])("a %s signed receipt can be saved and checked but cannot be sent again",async mode=>{
 const signed={...receipt,phase:"signed" as const,fundingBaseline:mode==="legacy"?undefined:{nativeBalance:"0",tokenBalance:"0"}};
 jest.mocked(completionFundingAction.read).mockReturnValue(signed);
 render(<CompletionFundingWorkspace campaignTypeId={id} initialNative="400"/>);
 expect(await screen.findByRole("alert")).toHaveTextContent(/Keep the .*receipt and check confirmation/);
 const submit=screen.getByRole("button",{name:"Submit saved signature"});
 expect(submit).toBeDisabled();
 fireEvent.click(submit);
 expect(screen.getByRole("button",{name:"Save transaction receipt"})).toBeEnabled();
 expect(screen.getByRole("button",{name:"Check confirmation"})).toBeEnabled();
 expect(screen.queryByLabelText("Add QAUDT")).toBeNull();
 expect(completionFundingAction.sign).not.toHaveBeenCalled();
 expect(completionFundingAction.broadcast).not.toHaveBeenCalled();
});
test("preserves a signed deposit when another wallet covers the rewards during signing",async()=>{
 const data=shortfall();
 jest.mocked(readCompletionFunding).mockResolvedValue(data);
 startReviewFunding(mockSigner,selection);
 const signed={...receipt,phase:"signed" as const,fundingBaseline:{nativeBalance:"0",tokenBalance:"0"}};
 jest.mocked(completionFundingAction.sign).mockImplementationOnce(async()=>{
  jest.mocked(completionFundingAction.read).mockReturnValue(signed);
  return signed;
 });
 jest.mocked(completionFundingAction.broadcast).mockRejectedValueOnce(Error("Campaign funding changed. This signature was saved but not submitted."));
 render(<CompletionFundingWorkspace campaignTypeId={id} initialToken="100"/>);
 expect(await screen.findByLabelText("Add QAUDT")).toHaveValue("100");
 fireEvent.click(screen.getByRole("button",{name:"Review reward deposit"}));
 fireEvent.click(await screen.findByRole("button",{name:"Confirm & sign"}));
 expect(await screen.findByRole("alert")).toHaveTextContent(/funding changed/);
 expect(screen.getByRole("button",{name:"Submit saved signature"})).toBeDisabled();
 expect(screen.getByRole("button",{name:"Check confirmation"})).toBeEnabled();
 expect(screen.queryByRole("button",{name:"Confirm & sign"})).toBeNull();
 expect(completionFundingAction.sign).toHaveBeenCalledTimes(1);
});

test("validates both amounts locally and clears feedback as each field is corrected",async()=>{
 jest.mocked(readCompletionFunding).mockResolvedValue({...loaded,native:true});
 await ready();
 const native=screen.getByLabelText("Add tCKB"),token=screen.getByLabelText("Add QAUDT");
 const button=screen.getByRole("button",{name:"Review reward deposit"});
 const change=(input:HTMLElement,value:string)=>fireEvent.change(input,{target:{value}});
 change(token,"0.1");
 expect(token).toHaveAccessibleDescription("Enter a whole number of QAUDT.");
 expect(token).toBeInvalid();
 change(native,"100.000000001");
 expect(native).toHaveAccessibleDescription(/at most 8 decimal places/);
 change(token,"1");
 expect(token).toBeValid();
 expect(screen.getAllByRole("alert")).toHaveLength(1);
 expect(button).toBeDisabled();
 change(native,"0");
 expect(button).toBeEnabled();
 change(token,"0");
 expect(button).toBeDisabled();
 expect(screen.getByRole("alert")).toHaveTextContent(/positive amount/);
 expect(prepareCompletionFunding).not.toHaveBeenCalled();
 change(token,"1");
 expect(screen.queryByRole("alert")).toBeNull();
 fireEvent.click(button);
 expect(await screen.findByRole("button",{name:"Confirm & sign"})).toBeEnabled();
 fireEvent.click(screen.getByRole("button",{name:"Back"}));
 expect(screen.getByLabelText("Add QAUDT")).toHaveValue("1");
 expect(completionFundingAction.sign).not.toHaveBeenCalled();
});

test("clears a previous balance error on edit without initiating a second review",async()=>{
 jest.mocked(prepareCompletionFunding).mockRejectedValueOnce(new FundingBalanceError("balance","Insufficient QAUDT."));
 await ready();
 const token=screen.getByLabelText("Add QAUDT");
 fireEvent.change(token,{target:{value:"101"}});
 fireEvent.click(screen.getByRole("button",{name:"Review reward deposit"}));
 expect(await screen.findByRole("alert")).toHaveTextContent("Insufficient QAUDT.");
 fireEvent.change(token,{target:{value:"1"}});
 expect(screen.queryByRole("alert")).toBeNull();
 expect(dismiss()).toBeNull();
 expect(prepareCompletionFunding).toHaveBeenCalledTimes(1);
});
