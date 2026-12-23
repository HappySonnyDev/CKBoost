import "@testing-library/jest-dom";
import {ccc} from "@ckb-ccc/connector-react";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {act,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {adminUsersFixture,userHash} from "@/lib/revamp/__tests__/admin-users-fixtures";
import {tipPoolLock} from "@/lib/revamp/admin-tipping-model";
import {personalTipAssets,personalTipReceiptKey,preparePersonalTip,readPersonalTipBalance,signPersonalTip,submitPersonalTip,ProposalTipUnavailable,
  type PersonalTipMemo,type PersonalTipReceipt} from "@/lib/revamp/personal-tip-transactions";
import {RevampThemeProvider} from "../theme";
import {DirectTipModal,ProfileTipButton} from "../personal-tip";

let mockAccount: {address:string|null;lockHash:ccc.Hex|null;isConnected:boolean};
const mockSigner={getRecommendedAddressObj:jest.fn()};
const mockRegister=jest.fn();
jest.mock("@/lib/providers/pending-transaction-provider",()=>({usePendingTransactions:()=>({register:mockRegister})}));
jest.mock("@ckb-ccc/connector-react",()=>({
  ccc:{...jest.requireActual("@ckb-ccc/core"),useSigner:()=>mockSigner,useCcc:()=>({open:jest.fn()})},
}));
jest.mock("@/lib/revamp/use-header-account",()=>({useHeaderAccount:()=>mockAccount}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:jest.fn(()=>null)}));
jest.mock("@/lib/revamp/personal-tip-transactions",()=>({
  ...jest.requireActual("@/lib/revamp/personal-tip-transactions"),
  personalTipAssets:jest.fn(),readPersonalTipBalance:jest.fn(async()=>20000000000n),
  preparePersonalTip:jest.fn(),signPersonalTip:jest.fn(),submitPersonalTip:jest.fn(),
}));
jest.mock("../contributor-popover",()=>({ContributorPopover:()=>null}));

afterEach(()=>{localStorage.clear();jest.clearAllMocks();});

function fixture({pool=false,proposal=null,token=false,phase="signed"}:{
  pool?:boolean;proposal?:ccc.Hex|null;token?:boolean;phase?:PersonalTipReceipt["phase"];
}={}){
  const {scope,lock,targetLock,address}=adminUsersFixture();
  const recipient=pool?tipPoolLock(scope):targetLock;
  const type=ccc.Script.from({codeHash:userHash("f"),hashType:"type",args:"0x11"});
  const destination=(script:ccc.Script,name:string)=>({
    lock:script,lockHash:script.hash(),address:ccc.Address.fromScript(script,scope.client).toString(),
    name,userTypeId:null,telegram:false,submissions:[],
  });
  const original=destination(recipient,pool?"Community tip pool":"Alice");
  const other=destination(ccc.Script.from({...targetLock,args:"0x33"}),"Bob");
  const memo:PersonalTipMemo={
    schema:"ckboost-personal-tip/v1",protocolHash:scope.protocolHash,sender:lock.hash(),recipient:recipient.hash(),
    assetId:token?type.hash():"ckb",amount:token?"3":"10000000000",message:"Thank you",proposalId:proposal,
  };
  const transaction=ccc.Transaction.from({
    inputs:[{previousOutput:{txHash:userHash("7"),index:0}}],
    outputs:[{lock:recipient,capacity:token?20000000000n:10000000000n,type:token?type:undefined}],
    outputsData:[token?ccc.hexFrom(ccc.numLeToBytes(3n,16)):"0x"],
    witnesses:["0x",ccc.hexFrom(ccc.bytesFrom("CKBOOST_TIP_V1\n"+JSON.stringify(memo),"utf8"))],
  });
  const receipt:PersonalTipReceipt={schema:"ckboost-personal-tip-receipt/v1",phase,
    transactionHex:ccc.hexFrom(transaction.toBytes()),transactionHash:transaction.hash(),memo};
  const key=personalTipReceiptKey(scope,lock.hash());
  localStorage.setItem(key,JSON.stringify(receipt));
  const getTipHeader=jest.fn(async()=>({number:15n}));
  Object.assign(scope.client,{
    getTransactionNoCache:jest.fn(async()=>({status:"committed",transaction,blockNumber:10n,blockHash:userHash("8")})),
    getHeaderByNumberNoCache:jest.fn(async()=>({hash:userHash("8")})),getTipHeader,
  });
  jest.mocked(personalTipAssets).mockReturnValue([
    {kind:"ckb",id:"ckb",symbol:"CKB",decimals:8},
    {kind:"udt",id:type.hash(),symbol:"QAUDT",decimals:0,typeScript:type},
  ]);
  mockAccount={address:address.toString(),isConnected:true,lockHash:lock.hash()};
  mockSigner.getRecommendedAddressObj.mockResolvedValue(address);
  const onConfirmed=jest.fn(),onClose=jest.fn(),client=new QueryClient({defaultOptions:{queries:{retry:false}}});
  function modal(person=original,proposalId?:ccc.Hex,poolDeposit=false,proposalUnavailable=false){
    return <QueryClientProvider client={client}><RevampThemeProvider>
      <DirectTipModal scope={scope} recipient={person} proposalId={proposalId} proposalUnavailable={proposalUnavailable} poolDeposit={poolDeposit} onClose={onClose} onConfirmed={onConfirmed}/>
    </RevampThemeProvider></QueryClientProvider>;
  }
  return {modal,original,other,onConfirmed,onClose,key,receipt,getTipHeader,transaction,scope,client};
}

it("returns focus to Send tip even when resolving the wallet remounts the form",async()=>{
  const f=fixture();
  localStorage.removeItem(f.key);
  const account=mockAccount;
  const trigger=<button>Send tip</button>;
  const view=render(<>{trigger}</>);
  const opener=screen.getByRole("button",{name:"Send tip"});
  opener.focus();
  mockAccount={...account,lockHash:null,address:null};
  view.rerender(<>{trigger}{f.modal()}</>);
  await screen.findByText("Checking wallet…");
  mockAccount=account;
  view.rerender(<>{trigger}{f.modal()}</>);
  const close=await screen.findByRole("button",{name:"Close dialog"});
  expect(close).toHaveFocus();
  fireEvent.keyDown(close,{key:"Escape"});
  expect(f.onClose).toHaveBeenCalledTimes(1);
  view.rerender(<>{trigger}</>);
  await waitFor(()=>expect(opener).toHaveFocus());
  expect(signPersonalTip).not.toHaveBeenCalled();
});

async function reviewProposal(){
  const proposal=userHash("a");
  const f=fixture({proposal});
  localStorage.removeItem(f.key);
  jest.mocked(preparePersonalTip).mockResolvedValueOnce({
    transaction:f.transaction,memo:f.receipt.memo,actor:f.receipt.memo.sender,
    fee:1234n,asset:personalTipAssets(f.scope)[0],recipientCapacity:10000000000n,
  });
  render(f.modal(f.original,proposal));
  expect(screen.getByRole("dialog",{name:"Send personal tip"})).toBeInTheDocument();
  expect(screen.getByText("Tip with CKB or any supported UDT in your connected wallet.")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Tip amount"),{target:{value:"100"}});
  fireEvent.change(screen.getByLabelText("Tip message"),{target:{value:"Thank you"}});
  const review=screen.getByText("Review transaction");
  await waitFor(()=>expect(review).toBeEnabled());
  fireEvent.click(review);
  await screen.findByText("Continue to wallet");
  expect(signPersonalTip).not.toHaveBeenCalled();
  return f;
}

test("direct tips keep an explicit fee review between the amount form and signing",async()=>{
  const f=fixture();
  localStorage.removeItem(f.key);
  jest.mocked(preparePersonalTip).mockResolvedValueOnce({
    transaction:f.transaction,memo:f.receipt.memo,actor:f.receipt.memo.sender,
    fee:1234n,asset:personalTipAssets(f.scope)[0],recipientCapacity:10000000000n,
  });
  render(f.modal());
  const amount=screen.getByLabelText("Tip amount");
  fireEvent.change(amount,{target:{value:"100"}});
  const first=screen.getByRole("button",{name:"Continue to wallet"});
  await waitFor(()=>expect(first).toBeEnabled());
  fireEvent.click(first);
  await screen.findByText(/Network fee: 0.00001234 tCKB/);
  expect(screen.getByText("Confirm in wallet")).toBeEnabled();
  expect(signPersonalTip).not.toHaveBeenCalled();
  fireEvent.change(amount,{target:{value:"101"}});
  expect(screen.queryByText("Confirm in wallet")).not.toBeInTheDocument();
  expect(screen.getByText("Continue to wallet")).toBeEnabled();
});

test.each(["ckb","udt"])("MAX cannot fill zero or start a review without spendable %s",async kind=>{
  const f=fixture();
  localStorage.removeItem(f.key);
  const asset=personalTipAssets(f.scope).find(a=>a.kind===kind)!;
  jest.mocked(personalTipAssets).mockReturnValue([asset]);
  jest.mocked(readPersonalTipBalance).mockResolvedValueOnce(kind==="ckb"?100_000_000n:0n);
  render(f.modal());
  await screen.findByText(kind==="ckb"?/No CKB is available after reserving .* for change and fees/:/No QAUDT is available/);
  const max=screen.getByRole("button",{name:"MAX"});
  expect(max).toBeDisabled();
  fireEvent.click(max);
  expect(screen.getByLabelText("Tip amount")).toHaveValue("");
  fireEvent.change(screen.getByLabelText("Tip amount"),{target:{value:"1"}});
  expect(screen.getByRole("button",{name:"Continue to wallet"})).toBeDisabled();
  expect(preparePersonalTip).not.toHaveBeenCalled();
});

test("the proposal form does not advertise unavailable UDTs when only CKB is supported", async () => {
  const id = userHash("a");
  const f = fixture({proposal:id});
  localStorage.removeItem(f.key);
  jest.mocked(personalTipAssets).mockReturnValue(personalTipAssets(f.scope).filter(asset=>asset.kind==="ckb"));
  render(f.modal(f.original,id));
  expect(await screen.findByText("Tip with CKB from your connected wallet.")).toBeVisible();
  expect(screen.queryByText(/any supported UDT/)).toBeNull();
  expect(signPersonalTip).not.toHaveBeenCalled();
});

test("MAX replaces a reviewed amount with available CKB and preserves the message",async()=>{
  const f=await reviewProposal();
  const capacity=ccc.CellOutput.from({lock:f.scope.walletLock},"0x").capacity;
  fireEvent.click(screen.getByRole("button",{name:"MAX"}));
  expect(screen.getByLabelText("Tip amount")).toHaveValue(String(200n-capacity/100_000_000n-1n));
  expect(screen.getByLabelText("Tip message")).toHaveValue("Thank you");
  expect(screen.queryByText("Continue to wallet")).not.toBeInTheDocument();
  expect(screen.getByText("Review transaction")).toBeEnabled();
  fireEvent.change(screen.getByLabelText("Tip amount"),{target:{value:"0.00"}});
  expect(screen.getByText("Review transaction")).toBeDisabled();
  expect(signPersonalTip).not.toHaveBeenCalled();
});

test("tracks a personal tip from preflight to confirmation without opening another review or signing twice",async()=>{
  const f=await reviewProposal();
  let dispatch!:()=>void, signed!:()=>void, submitted!:()=>void;
  jest.mocked(signPersonalTip).mockImplementationOnce((_scope,_signer,_prepared,onRequest)=>new Promise(resolve=>{
    dispatch=onRequest!;
    signed=()=>{localStorage.setItem(f.key,JSON.stringify(f.receipt));resolve(f.receipt)};
  }));
  jest.mocked(submitPersonalTip).mockImplementationOnce(()=>new Promise<void>(resolve=>{
    submitted=()=>{localStorage.setItem(f.key,JSON.stringify({...f.receipt,phase:"broadcast-attempted"}));resolve()};
  }));
  fireEvent.click(screen.getByText("Continue to wallet"));
  const progress=(count:number)=>expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow",String(count));
  expect(screen.queryByRole("dialog")).toBeNull();
  progress(0);
  act(()=>dispatch());
  progress(1);
  fireEvent.click(screen.getByRole("button",{name:"Minimize signing progress"}));
  await act(async()=>signed());
  progress(2);
  fireEvent.click(screen.getByRole("button",{name:"Expand signing progress"}));
  expect(screen.getByText(f.receipt.transactionHash)).toBeVisible();
  expect(mockRegister).not.toHaveBeenCalled();
  await act(async()=>submitted());
  expect(mockRegister).toHaveBeenCalledWith(f.receipt.transactionHash,{label:"Send personal tip"});
  progress(3);
  expect(screen.getByRole("button",{name:"Check confirmation"})).toBeEnabled();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(signPersonalTip).toHaveBeenCalledTimes(1);
  expect(submitPersonalTip).toHaveBeenCalledTimes(1);
});

test("a closed proposal at the signing check cannot look like an ambiguous wallet response",async()=>{
  await reviewProposal();
  jest.mocked(signPersonalTip).mockRejectedValueOnce(new ProposalTipUnavailable("Proposal expired.",true));
  fireEvent.click(screen.getByText("Continue to wallet"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Proposal expired.");
  expect(screen.queryByText(/Try again|Continue to wallet|Review transaction/)).toBeNull();
  expect(submitPersonalTip).not.toHaveBeenCalled();
});

test("closure between signing and broadcast leaves the signed tip checkable without a retry",async()=>{
  const f=await reviewProposal();
  jest.mocked(signPersonalTip).mockImplementationOnce(async()=>{
    localStorage.setItem(f.key,JSON.stringify(f.receipt));
    return f.receipt;
  });
  jest.mocked(submitPersonalTip).mockRejectedValueOnce(new ProposalTipUnavailable("Proposal expired.",true));
  fireEvent.click(screen.getByText("Continue to wallet"));
  expect(await screen.findByText(/No broadcast attempt is recorded/)).toBeVisible();
  expect(screen.queryByText(/Submit saved signature|Continue to wallet|Review transaction/)).toBeNull();
  jest.mocked(f.scope.client.getTransactionNoCache).mockResolvedValueOnce(undefined);
  fireEvent.click(screen.getByText("Check confirmation"));
  expect(await screen.findByText(/Six confirmations could not be verified/)).toBeVisible();
  expect(screen.queryByText(/Awaiting six confirmations/)).toBeNull();
  expect(localStorage.getItem(f.key)).toBe(JSON.stringify(f.receipt));
  expect(mockRegister).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Check confirmation"));
  expect(await screen.findByText("Done")).toBeEnabled();
  expect(signPersonalTip).toHaveBeenCalledTimes(1);
  expect(submitPersonalTip).toHaveBeenCalledTimes(1);
});

test("an open form blocks new payments after a grant and keeps saved confirmation available",async()=>{
  const id=userHash("a"),f=fixture({proposal:id});
  const viewer=render(f.modal(f.original,id));
  expect(screen.getByText("Submit saved signature")).toBeEnabled();
  viewer.rerender(f.modal(f.original,id,false,true));
  expect(screen.queryByText("Submit saved signature")).toBeNull();
  expect(localStorage.getItem(f.key)).toBe(JSON.stringify(f.receipt));
  fireEvent.click(screen.getByText("Check confirmation"));
  expect(await screen.findByText("Done")).toBeEnabled();
  expect(localStorage.getItem(f.key)).toBeNull();
  expect(submitPersonalTip).not.toHaveBeenCalled();
  expect(signPersonalTip).not.toHaveBeenCalled();
});

test("declining a proposal tip preserves the review without automatically requesting a signature",async()=>{
  await reviewProposal();
  jest.mocked(signPersonalTip).mockRejectedValueOnce({code:4001});
  fireEvent.click(screen.getByText("Continue to wallet"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Wallet request declined");
  expect(screen.getByText("Amount (CKB)")).toBeInTheDocument();
  expect(screen.getByLabelText("Tip amount")).toHaveValue("100");
  expect(screen.queryByLabelText("Tip message")).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("Try again"));
  expect(screen.getByText("Continue to wallet")).toBeEnabled();
  expect(screen.getByText("Network fee: 0.00001234 tCKB")).toBeInTheDocument();
  expect(screen.getByLabelText("Tip message")).toHaveValue("Thank you");
  expect(preparePersonalTip).toHaveBeenCalledTimes(1);
  expect(signPersonalTip).toHaveBeenCalledTimes(1);
  expect(submitPersonalTip).not.toHaveBeenCalled();
});

test("editing a declined proposal tip invalidates the old review",async()=>{
  await reviewProposal();
  jest.mocked(signPersonalTip).mockRejectedValueOnce(new Error("User rejected the request."));
  fireEvent.click(screen.getByText("Continue to wallet"));
  await screen.findByText("Try again");
  fireEvent.change(screen.getByLabelText("Tip amount"),{target:{value:"95"}});
  expect(screen.getByText("Review transaction")).toBeEnabled();
  expect(screen.queryByText("Continue to wallet")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Tip message")).toHaveValue("Thank you");
  expect(submitPersonalTip).not.toHaveBeenCalled();
});

test("ambiguous wallet errors cannot be retried as user refusals",async()=>{
  await reviewProposal();
  jest.mocked(signPersonalTip).mockRejectedValueOnce(new Error("RPC request rejected"));
  fireEvent.click(screen.getByText("Continue to wallet"));
  expect(await screen.findByRole("alert")).toHaveTextContent("could not be verified");
  expect(screen.queryByText(/Try again|Continue to wallet|Review transaction/)).not.toBeInTheDocument();
  expect(submitPersonalTip).not.toHaveBeenCalled();
});

test("a saved signature takes precedence over a wallet cancellation code",async()=>{
  const f=await reviewProposal();
  jest.mocked(signPersonalTip).mockImplementationOnce(async()=>{
    localStorage.setItem(f.key,JSON.stringify(f.receipt));
    throw {code:4001};
  });
  fireEvent.click(screen.getByText("Continue to wallet"));
  expect(await screen.findByText("Submit saved signature")).toBeEnabled();
  expect(screen.queryByText(/Try again|Continue to wallet|Review transaction/)).not.toBeInTheDocument();
  expect(submitPersonalTip).not.toHaveBeenCalled();
});

test("a submission error with a cancellation code cannot reopen the signing step",async()=>{
  const f=await reviewProposal();
  jest.mocked(signPersonalTip).mockResolvedValueOnce(f.receipt);
  jest.mocked(submitPersonalTip).mockRejectedValueOnce({code:4001});
  fireEvent.click(screen.getByText("Continue to wallet"));
  expect(await screen.findByRole("alert")).toHaveTextContent("could not be verified");
  expect(screen.queryByText(/Try again|Continue to wallet|Review transaction/)).not.toBeInTheDocument();
  expect(submitPersonalTip).toHaveBeenCalledTimes(1);
});

test("a missing receipt during saved submission never offers another signature",async()=>{
  const proposal=userHash("a");
  const f=fixture({proposal});
  jest.mocked(submitPersonalTip).mockImplementationOnce(async()=>{
    localStorage.removeItem(f.key);
    throw new Error("The saved tip receipt changed.");
  });
  render(f.modal(f.original,proposal));
  fireEvent.click(screen.getByText("Submit saved signature"));
  expect(await screen.findByRole("alert")).toHaveTextContent("could not be verified");
  expect(screen.queryByText(/Try again|Continue to wallet|Review transaction/)).not.toBeInTheDocument();
  expect(signPersonalTip).not.toHaveBeenCalled();
});

test.each([true,false])("confirmed proposal tips show the correct asset and only matching chain timestamps (token %s)",async token=>{
  const proposal=userHash("a");
  const f=fixture({proposal,token,phase:"broadcast-attempted"});
  const {scope,receipt}=f;
  const key=["revamp-public-tipping",scope.network,scope.protocolHash,scope.protocolCell.outPoint.txHash];
  f.client.setQueryData([...key,"people"],new Map([[receipt.memo.sender,{name:"Test sender",address:mockAccount.address}]]));
  f.client.setQueryData([...key,"personal",receipt.memo.recipient,proposal],[{
    transactionHash:token?receipt.transactionHash:userHash("f"),memo:receipt.memo,at:new Date(2026,11,8,14,2).getTime(),
  }]);
  render(f.modal(f.original,proposal));
  f.getTipHeader.mockResolvedValueOnce({number:14n});
  fireEvent.click(screen.getByText("Check confirmation"));
  await screen.findByText(/Awaiting six confirmations/);
  expect(screen.queryByRole("button",{name:"Done"})).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("Check confirmation"));
  const done=await screen.findByRole("button",{name:"Done"});
  expect(screen.getByRole("dialog",{name:"Personal tip successfully added"})).toBeInTheDocument();
  expect(screen.getByText(token?"3 QAUDT":"100 CKB")).toBeInTheDocument();
  expect(screen.getByText("Test sender")).toBeInTheDocument();
  expect(screen.getByText("Alice")).toBeInTheDocument();
  expect(screen.getByText(token?/Dec 8 · 14:02 \(UTC[+-]/:"Unavailable")).toBeInTheDocument();
  if(!token){
    act(()=>{f.client.setQueryData([...key,"personal",receipt.memo.recipient,proposal],[{
      transactionHash:receipt.transactionHash,memo:receipt.memo,at:new Date(2026,11,8,15,30).getTime(),
    }]);});
    expect(await screen.findByText(/Dec 8 · 15:30 \(UTC[+-]/)).toBeInTheDocument();
  }
  expect(screen.getByRole("link",{name:"View transaction"})).toHaveAttribute("href","https://pudge.explorer.nervos.org/transaction/"+receipt.transactionHash);
  expect(screen.queryByText(/Tip sent!/)).not.toBeInTheDocument();
  expect(f.onConfirmed).toHaveBeenCalledTimes(1);
  expect(done).toHaveFocus();
  fireEvent.click(done);
  expect(f.onClose).toHaveBeenCalledTimes(1);
});

test("changing recipients isolates the signed UDT receipt until its own six confirmations",async()=>{
  const f=fixture({token:true});
  const viewer=render(f.modal());
  expect(screen.getByText("3 QAUDT")).toBeInTheDocument();
  expect(screen.queryByText(/^\d[\d.]* CKB$/)).not.toBeInTheDocument();
  expect(screen.getByRole("button",{name:"Submit saved signature"})).toBeEnabled();

  viewer.rerender(f.modal(f.other));
  expect(screen.getByRole("region",{name:"Previous transaction progress"})).toBeVisible();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByTitle(f.original.address)).toBeInTheDocument();
  expect(screen.queryByText("Bob")).not.toBeInTheDocument();
  expect(screen.queryByText("Submit saved signature")).not.toBeInTheDocument();
  expect(screen.queryByText("Review transaction")).not.toBeInTheDocument();

  f.getTipHeader.mockResolvedValueOnce({number:14n});
  fireEvent.click(screen.getByText("Check confirmation"));
  expect(await screen.findByText(/Awaiting six confirmations/)).toBeInTheDocument();
  expect(localStorage.getItem(f.key)).toEqual(JSON.stringify(f.receipt));
  fireEvent.click(screen.getByText("Check confirmation"));
  expect(await screen.findByText("Bob")).toBeInTheDocument();
  expect(screen.getByRole("combobox",{name:"Tip asset"})).toBeEnabled();
  expect(screen.getByLabelText("Tip amount")).toHaveValue("");
  expect(screen.queryByText(/Tip sent/)).not.toBeInTheDocument();
  expect(localStorage.getItem(f.key)).toBeNull();
  expect(f.onConfirmed).not.toHaveBeenCalled();
  expect(signPersonalTip).not.toHaveBeenCalled();
  expect(submitPersonalTip).not.toHaveBeenCalled();
});

test("a proposal receipt only resumes in the original proposal, even with the same recipient",()=>{
  const f=fixture({proposal:userHash("a")});
  const viewer=render(f.modal());
  expect(screen.queryByText("Submit saved signature")).not.toBeInTheDocument();
  viewer.rerender(f.modal(f.original,userHash("b")));
  expect(screen.queryByText("Submit saved signature")).not.toBeInTheDocument();
  expect(screen.getByRole("link",{name:/^0xa/})).toHaveAttribute("href","/revamp/tipping/"+userHash("a"));
  viewer.rerender(f.modal(f.original,userHash("a")));
  expect(screen.getByText("Submit saved signature")).toBeEnabled();
});

test("pool deposits stay distinct from tips and only the actual pool reports success",async()=>{
  const f=fixture({pool:true,phase:"broadcast-attempted"});
  const viewer=render(f.modal());
  expect(screen.getByText("Community tip pool")).toBeInTheDocument();
  expect(screen.getByText("Previous transaction")).toBeInTheDocument();
  viewer.rerender(f.modal(f.original,undefined,true));
  expect(screen.getByText("100 CKB")).toBeInTheDocument();
  expect(screen.queryByText("Submit saved signature")).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("Check confirmation"));
  expect(await screen.findByText("Funds added")).toBeInTheDocument();
  expect(screen.queryByText(/Tip sent!/)).not.toBeInTheDocument();
  expect(f.onConfirmed).toHaveBeenCalledTimes(1);
});

test("an ambiguous submission keeps the broadcast marker and disables resubmission",async()=>{
  const f=fixture();
  jest.mocked(submitPersonalTip).mockImplementationOnce(async()=>{
    localStorage.setItem(f.key,JSON.stringify({...f.receipt,phase:"broadcast-attempted"}));
    throw new Error("RPC timed out");
  });
  render(f.modal());
  fireEvent.click(screen.getByText("Submit saved signature"));
  expect(await screen.findByRole("alert")).toHaveTextContent("RPC timed out");
  expect(screen.queryByText("Submit saved signature")).not.toBeInTheDocument();
  expect(screen.getByText("Check confirmation")).toBeEnabled();
  expect(localStorage.getItem(f.key)).toContain("broadcast-attempted");
});

test("a modified recipient in a saved memo does not unblock a new payment",async()=>{
  const f=fixture();
  f.receipt.memo.recipient=f.other.lockHash;
  localStorage.setItem(f.key,JSON.stringify(f.receipt));
  render(f.modal(f.other));
  expect(screen.getByRole("alert")).toHaveTextContent("could not be verified");
  expect(screen.queryByText("Submit saved signature")).not.toBeInTheDocument();
  expect(screen.queryByText("Review transaction")).not.toBeInTheDocument();
  expect(localStorage.getItem(f.key)).not.toBeNull();
});

test("switching wallets does not expose another sender's receipt",async()=>{
  const f=fixture();
  const viewer=render(f.modal());
  mockAccount={address:f.other.address,lockHash:f.other.lockHash,isConnected:true};
  viewer.rerender(f.modal());
  await waitFor(()=>expect(screen.getByText("Continue to wallet")).toBeInTheDocument());
  expect(screen.queryByText("Submit saved signature")).not.toBeInTheDocument();
  expect(localStorage.getItem(f.key)).not.toBeNull();
});

test.each([
  {token:false,expected:"Tip sent! 100 CKB transferred to Fiber Builder."},
  {token:true,expected:"Tip sent! 3 QAUDT transferred to Fiber Builder."},
])("the receipt and matching $expected appear only after canonical confirmation",async({token,expected})=>{
  const f=fixture({token,phase:"broadcast-attempted"});
  f.original.name="Fiber Builder";
  render(f.modal());
  f.getTipHeader.mockResolvedValueOnce({number:14n});
  fireEvent.click(screen.getByText("Check confirmation"));
  expect(await screen.findByText(/Awaiting six confirmations/)).toBeInTheDocument();
  expect(screen.queryByText(expected)).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("Check confirmation"));
  const toast=await screen.findByRole("button",{name:"Dismiss notification · "+expected});
  expect(toast).toHaveAttribute("data-tone","success");
  expect(toast).toHaveTextContent(expected);
  fireEvent.click(toast);
  expect(screen.queryByText(expected)).not.toBeInTheDocument();
  expect(screen.getByRole("link",{name:"View transaction"})).toHaveAttribute("href","https://pudge.explorer.nervos.org/transaction/"+f.receipt.transactionHash);
  expect(screen.getByText("Done")).toBeEnabled();
  expect(f.onConfirmed).toHaveBeenCalledTimes(1);
});

test.each([[false,"100 CKB"],[true,"3 QAUDT"]] as const)("profile closes only on verified success and refreshes the matching history (%s)",async(token,amount)=>{
  const f=fixture({token,phase:"broadcast-attempted"});
  const history=["profile-personal-tips",f.scope.network,f.scope.protocolHash,f.original.lockHash];
  const unrelated=[history[0],history[1],userHash("3"),history[3]];
  f.client.setQueryData(history,[]);
  f.client.setQueryData(unrelated,[]);
  render(<QueryClientProvider client={f.client}><RevampThemeProvider>
    <main><ProfileTipButton scope={f.scope} recipient={f.original}/></main>
  </RevampThemeProvider></QueryClientProvider>);
  const button=screen.getByRole("button",{name:"Send tip"});
  button.focus();
  fireEvent.click(button);
  f.getTipHeader.mockResolvedValueOnce({number:14n});
  fireEvent.click(await screen.findByText("Check confirmation"));
  expect(await screen.findByText(/Awaiting six confirmations/)).toBeInTheDocument();
  expect(screen.queryByText(/Tip sent!/)).not.toBeInTheDocument();
  expect(f.client.getQueryState(history)?.isInvalidated).toBe(false);
  fireEvent.click(screen.getByText("Check confirmation"));
  const toast=await screen.findByRole("button",{name:`Dismiss notification · Tip sent! ${amount} transferred to Alice.`});
  expect(toast.closest("main")).toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(f.client.getQueryState(history)?.isInvalidated).toBe(true);
  expect(f.client.getQueryState(unrelated)?.isInvalidated).toBe(false);
  await waitFor(()=>expect(button).toHaveFocus());
  fireEvent.click(button);
  expect(screen.queryByText(/Tip sent!/)).not.toBeInTheDocument();
  expect(await screen.findByLabelText("Tip amount")).toHaveValue("");
  expect(signPersonalTip).not.toHaveBeenCalled();
  expect(submitPersonalTip).not.toHaveBeenCalled();
});

test("a removed token cannot be resubmitted or displayed as a CKB success",async()=>{
  const f=fixture({token:true});
  jest.mocked(personalTipAssets).mockReturnValue([{kind:"ckb",id:"ckb",symbol:"CKB",decimals:8}]);
  render(f.modal());
  expect(screen.queryByText("Submit saved signature")).not.toBeInTheDocument();
  expect(screen.getByText(/3 base units/)).toBeInTheDocument();
  fireEvent.click(screen.getByText("Check confirmation"));
  expect(await screen.findByText("Done")).toBeEnabled();
  expect(screen.queryByText(/Tip sent!/)).not.toBeInTheDocument();
  expect(screen.queryByText(/ CKB/)).not.toBeInTheDocument();
});
