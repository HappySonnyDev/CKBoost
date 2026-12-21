import "@testing-library/jest-dom";
import {act,fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {ccc} from "@ckb-ccc/connector-react";
import {RewardPeriodSettlement,type RewardPeriodSettlementProps} from "../reward-period-settlement";
import {RewardPeriodSettlementContainer} from "../reward-period-settlement-container";
import {useRewardPeriodSettlement} from "@/lib/revamp/use-reward-period-settlement";
import {buildRewardSettlementPreview,rewardSettlementConfigDigest,rewardSettlementPeriodKey,type RewardSettlementSnapshot} from "@/lib/revamp/reward-settlement-model";
import type {AdminRewardPeriod} from "@/lib/revamp/admin-rewards-model";

jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("../theme",()=>({useRevampTheme:()=>({portalContainer:undefined})}));
jest.mock("@/lib/revamp/use-reward-period-settlement",()=>({useRewardPeriodSettlement:jest.fn()}));
let consoleError:jest.SpyInstance;
beforeEach(()=>{consoleError=jest.spyOn(console,"error");});
afterEach(()=>{try{expect(consoleError).not.toHaveBeenCalled();}finally{consoleError.mockRestore();}});
const h=(n:number)=>`0x${n.toString(16).padStart(64,"0")}` as ccc.Hex;
function fixture(count=5):RewardPeriodSettlementProps {
  const period:AdminRewardPeriod={id:"offline-ui-period",name:"Offline UI fixture",startAtMs:1800000000000,endAtMs:1800000010000,timeZone:"UTC",asset:{id:"points",kind:"points",symbol:"Points",decimals:0,typeScript:{codeHash:h(9),hashType:"type",args:h(1)}},totalAmount:"100",tiers:[{fromRank:1,toRank:1,shareBps:4000},{fromRank:2,toRank:2,shareBps:2500},{fromRank:3,toRank:3,shareBps:1500},{fromRank:4,toRank:10,shareBps:2000}],eligibility:{minimumPoints:"1",minimumApprovedQuests:1,verification:"manual"}};
  const snapshot:RewardSettlementSnapshot={schema:"ckboost-reward-settlement-snapshot/v1",protocolHash:h(1),registryTypeHash:h(2),period,periodKey:rewardSettlementPeriodKey(h(1),h(2),period.id),configDigest:rewardSettlementConfigDigest(period),anchor:{number:"14",hash:h(14),timestampMs:period.endAtMs+1000,tipNumber:"20",confirmationTarget:6},participants:Array.from({length:count},(_,i)=>{const lock=ccc.Script.from({codeHash:h(3),hashType:"type",args:h(i+4)});return{lockHash:lock.hash(),lockScript:lock,points:String(count-i),userTypeId:h(i+100),userTypeHash:h(i+200),approvedQuests:1,telegram:false,manual:true};}),coverage:{historyComplete:true,eligibility:"current-records-at-confirmed-anchor",historicalApprovalTimeProven:false,transactionsScanned:count,mintTransactions:count,excludedSettlementTransactions:0,userCells:count,campaignCells:1,limitations:["Offline fixture: direct-wallet mint attribution only; pool coverage is not inferred."]}};
  return {period,network:"testnet",setupReady:true,preview:buildRewardSettlementPreview(snapshot),phase:"review",error:null,transactionHash:null,storageCkbShannons:"72000000000",ledgerIncreaseShannons:"3300000000",feeShannons:"12345",onPrepare:jest.fn().mockResolvedValue(undefined),onConfirm:jest.fn().mockResolvedValue(undefined),onCheckConfirmation:jest.fn().mockResolvedValue(undefined),onReset:jest.fn()};
}

test("an interrupted signature needs explicit review and a separate first submission, never another wallet prompt",async()=>{
  const p={...fixture(2),transactionHash:h(23)},review=jest.fn(),submit=jest.fn();
  const ui=render(<RewardPeriodSettlement {...p} phase="awaiting" preview={null} onReviewSigned={review}/>);
  expect(screen.queryByText("Confirm & sign")).toBeNull();
  expect(screen.queryByText("Submit saved transaction")).toBeNull();
  await act(async()=>{fireEvent.click(screen.getByText("Review saved transaction"));});
  expect(review).toHaveBeenCalledTimes(1);
  ui.rerender(<RewardPeriodSettlement {...p} onSubmitSigned={submit}/>);
  expect(screen.getByText("Check confirmation")).toBeVisible();
  expect(screen.queryByText("Confirm & sign")).toBeNull();
  expect(submit).not.toHaveBeenCalled();
  await act(async()=>{fireEvent.click(screen.getByText("Submit saved transaction"));});
  expect(submit).toHaveBeenCalledTimes(1);
  expect(p.onConfirm).not.toHaveBeenCalled();
  ui.rerender(<RewardPeriodSettlement {...p} phase="awaiting" onSubmitSigned={submit}/>);
  expect(screen.queryByText("Submit saved transaction")).toBeNull();
});

describe("Settlement asset selection",()=>{
  const scroll=Object.getOwnPropertyDescriptor(HTMLElement.prototype,"scrollIntoView");
  beforeAll(()=>{HTMLElement.prototype.scrollIntoView=jest.fn();});
  afterAll(()=>{
    if(scroll)Object.defineProperty(HTMLElement.prototype,"scrollIntoView",scroll);
    else Reflect.deleteProperty(HTMLElement.prototype,"scrollIntoView");
  });
  const choose=async(name:string|RegExp)=>{
    fireEvent.keyDown(screen.getByRole("combobox",{name:"Settlement asset"}),{key:"ArrowDown"});
    fireEvent.click(await screen.findByRole("option",{name}));
  };
  it("reports only the confirmed asset and lets the admin check a different one without signing",async()=>{
    const p=fixture(2),points=p.period!;
    const root:AdminRewardPeriod={...points,asset:{kind:"ckb",symbol:"CKB",id:"ckb",decimals:8},totalAmount:"100000000",
      additionalPools:[{asset:points.asset,totalAmount:points.totalAmount,tiers:points.tiers}]};
    jest.mocked(useRewardPeriodSettlement).mockImplementation(({period})=>({
      ...p,period,preview:null,phase:period?.id===root.id?"confirmed":"idle",
      settledRecord:period?.id===root.id?{periodId:root.id,awardedAmount:"65000000",remainderAmount:"35000000"}:null,
    }));
    render(<RewardPeriodSettlementContainer period={root} enabled sessionKey="qa"/>);
    expect(screen.getByRole("heading",{name:"CKB settlement"})).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("CKB settlement confirmed on chain.");
    expect(screen.queryByText(/publish CKB first|this period has been settled/i)).toBeNull();
    expect(screen.queryByRole("button",{name:"Prepare read-only review"})).toBeNull();
    await choose("Points");
    expect(screen.getByRole("heading",{name:"Points settlement"})).toBeVisible();
    expect(screen.queryByText(/confirmed on chain|publish CKB first/i)).toBeNull();
    expect(screen.getByRole("button",{name:"Prepare read-only review"})).toBeEnabled();
    expect(p.onPrepare).not.toHaveBeenCalled();
    expect(p.onConfirm).not.toHaveBeenCalled();
  });
  it("opens only the chosen saved settlement, even for matching token symbols and short IDs",()=>{
    const p=fixture(2),base=p.period!;
    const asset={...base.asset,kind:"udt" as const,symbol:"Token",id:h(1)};
    const root={...base,additionalPools:[asset,{...asset,id:h(0x1000001)}].map(entry=>({asset:entry,totalAmount:base.totalAmount,tiers:base.tiers}))};
    let busy=true;
    jest.mocked(useRewardPeriodSettlement).mockImplementation(({period})=>({
      ...p,period,preview:null,phase:busy?"signing":period===root?"idle":"awaiting",
      transactionHash:period===root?null:h(90),pendingPoolIds:[root.id+"_asset2",root.id+"_asset3"],
    }));
    const container=()=> <RewardPeriodSettlementContainer period={root} enabled sessionKey="qa"/>;
    const view=render(container());
    const action=()=>screen.getByRole("button",{name:/View Token.*#3.*transaction/});
    expect(action()).toBeDisabled();
    fireEvent.click(action());
    expect(screen.getByRole("heading",{name:"Points settlement"})).toBeVisible();
    busy=false;
    view.rerender(container());
    action().focus();
    fireEvent.click(action());
    expect(screen.getByRole("heading",{name:/Token.*#3.*settlement/})).toBeVisible();
    expect(screen.getByRole("region",{name:/Token.*#3.*settlement/})).toHaveFocus();
    expect(screen.getByText(h(0x1000001))).toBeVisible();
    expect(screen.queryByRole("button",{name:/View Token.*#3/})).toBeNull();
    expect(screen.getByRole("button",{name:/View Token.*#2/})).toBeVisible();
    expect(screen.getByRole("button",{name:"Check confirmation"})).toBeEnabled();
    screen.getByRole("button",{name:"Check confirmation"}).focus();
    view.rerender(container());
    expect(screen.getByRole("button",{name:"Check confirmation"})).toHaveFocus();
    expect(p.onPrepare).not.toHaveBeenCalled();
    expect(p.onConfirm).not.toHaveBeenCalled();
    expect(p.onCheckConfirmation).not.toHaveBeenCalled();
  });
  it("keeps the selected token unambiguous when symbols and abbreviated IDs match",async()=>{
    const p=fixture(2),base=p.period!;
    const asset={...base.asset,kind:"udt" as const,symbol:"Token",id:h(1)};
    const other={...asset,id:h(0x1000001)};
    const root={...base,asset,additionalPools:[{asset:other,totalAmount:base.totalAmount,tiers:base.tiers}]};
    jest.mocked(useRewardPeriodSettlement).mockImplementation(({period})=>({...p,period,preview:null,phase:"idle"}));
    render(<RewardPeriodSettlementContainer period={root} enabled sessionKey="qa"/>);
    expect(screen.getByText(asset.id)).toBeVisible();
    expect(screen.getByRole("heading",{name:/Token.*#1.*settlement/})).toBeVisible();
    await choose(/Token.*#2/);
    expect(screen.getByText(other.id)).toBeVisible();
    expect(screen.queryByText(asset.id)).toBeNull();
    expect(screen.getByRole("heading",{name:/Token.*#2.*settlement/})).toBeVisible();
  });
});

describe("Reward settlement explicit review and confirmation",()=>{
  it("keeps ranks while excluding ineligible wallets from the qualified count and shared tier",()=>{
    const p=fixture(5),initial=p.preview!;
    const preview=buildRewardSettlementPreview({...initial,
      participants:initial.ranking.map(r=>({...r,manual:r.rank!==1&&r.rank!==4})),
      coverage:{...initial.coverage,rankAllWallets:true}});
    render(<RewardPeriodSettlement {...p} preview={preview}/>);
    expect(screen.getByText("Qualified wallets").nextElementSibling).toHaveTextContent(/^3$/);
    expect(screen.getByText(/20% among 1 actual qualified wallet\./)).toBeVisible();
    expect(screen.getByText(/Rank 1 has no eligible wallet. Its 40% stays unallocated/)).toBeVisible();
    const rows=within(screen.getByRole("table")).getAllByRole("row");
    expect(rows).toHaveLength(6);
    expect(within(rows[1]).getByText("Ineligible")).toBeVisible();
    expect(within(rows[4]).getByText("Ineligible")).toBeVisible();
    expect(within(rows[5]).getByText("20")).toBeVisible();
    expect(p.onConfirm).not.toHaveBeenCalled();
  });
  it("reports zero qualifying wallets even when positive scores have ranks",()=>{
    const p=fixture(2),initial=p.preview!;
    const preview=buildRewardSettlementPreview({...initial,
      participants:initial.ranking.map(r=>({...r,manual:false})),
      coverage:{...initial.coverage,rankAllWallets:true}});
    render(<RewardPeriodSettlement {...p} preview={preview}/>);
    expect(screen.getByText("Qualified wallets").nextElementSibling).toHaveTextContent(/^0$/);
    expect(screen.getByText(/No wallets qualify\. This settlement awards 0 Points/)).toBeVisible();
    expect(screen.getAllByText("Ineligible")).toHaveLength(2);
    expect(screen.getByRole("button",{name:"Record zero awards & sign"})).toBeEnabled();
  });
  it("keeps token awards separate from native storage and fee subtotals",()=>{
    const p=fixture(2);
    const period={...p.period!,asset:{...p.period!.asset,id:h(777),kind:"udt" as const,symbol:"QAUDT"},totalAmount:"20"};
    const preview=buildRewardSettlementPreview({...p.preview!,period,configDigest:rewardSettlementConfigDigest(period),participants:p.preview!.ranking});
    const props={...p,period,preview,storageCkbShannons:"53800000000",ledgerIncreaseShannons:"77200000000",feeShannons:"10376"};
    const {rerender}=render(<RewardPeriodSettlement {...props}/>);
    expect(screen.getByText("13 QAUDT")).toBeVisible();
    expect(screen.getByText("7 QAUDT")).toBeVisible();
    expect(screen.getByText(/Rank 3 has no eligible wallet. Its 15% stays unallocated/)).toBeVisible();
    expect(screen.getByText("1310.00010376 tCKB")).toBeVisible();
    expect(screen.queryByText(/Estimated total including rewards/)).toBeNull();
    rerender(<RewardPeriodSettlement {...props} network="mainnet"/>);
    expect(screen.getByText("1310.00010376 CKB")).toBeVisible();
    rerender(<RewardPeriodSettlement {...props} ledgerIncreaseShannons={null}/>);
    expect(screen.queryByText("Storage and fee subtotal")).toBeNull();
    rerender(<RewardPeriodSettlement {...props} feeShannons={null}/>);
    expect(screen.queryByText("Storage and fee subtotal")).toBeNull();
    expect(screen.getByText("Calculated in wallet")).toBeVisible();
  });
  it("adds only distributed CKB to both capacity costs and the exact fee when all estimates exist",()=>{
    const p=fixture(2);
    const period={...p.period!,asset:{id:"ckb",kind:"ckb" as const,symbol:"CKB",decimals:8},totalAmount:"100000000"};
    const preview={...p.preview!,period,configDigest:rewardSettlementConfigDigest(period),distributedAmount:"65000000",unallocatedAmount:"35000000"};
    const review={...p,period,preview,storageCkbShannons:"37535000000",ledgerIncreaseShannons:"68700000000",feeShannons:"8879"};
    const {rerender}=render(<RewardPeriodSettlement {...review}/>);
    expect(screen.getByText("1063.00008879 tCKB")).toBeVisible();
    expect(screen.getByText(/No wallets qualify for ranks 4–10/)).toBeInTheDocument();
    rerender(<RewardPeriodSettlement {...review} feeShannons={null}/>);
    expect(screen.queryByText(/Estimated total/)).toBeNull();
    rerender(<RewardPeriodSettlement {...p}/>);
    expect(screen.queryByText(/Estimated total/)).toBeNull();
  });
  it("distinguishes validation, wallet response and a saved signature without enabling retries",()=>{
    const p=fixture();
    const view=render(<RewardPeriodSettlement {...p} phase="validating"/>);
    expect(screen.getByRole("status")).toHaveTextContent(/before requesting a signature/);
    expect(screen.getByRole("button",{name:"Confirm & sign"})).toBeDisabled();
    view.rerender(<RewardPeriodSettlement {...p} phase="signing"/>);
    expect(screen.getByRole("status")).toHaveTextContent(/waiting for your wallet.*do not sign again/i);
    expect(screen.getByRole("button",{name:"Review again"})).toBeDisabled();
    view.rerender(<RewardPeriodSettlement {...p} phase="signed" transactionHash={h(781)}/>);
    expect(screen.getByRole("status")).toHaveTextContent(/signature saved.*before submission/i);
    expect(screen.getByText(h(781))).toBeInTheDocument();
    expect(screen.getByRole("button",{name:"Check confirmation"})).toBeDisabled();
    expect(screen.queryByRole("button",{name:"Confirm & sign"})).not.toBeInTheDocument();
    expect(p.onConfirm).not.toHaveBeenCalled();
  });
  it("prepares read-only on explicit click and never signs from mounting or preparing",async()=>{
    const p=fixture();render(<RewardPeriodSettlement {...p} preview={null} phase="idle"/>);
    expect(p.onPrepare).not.toHaveBeenCalled();expect(p.onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button",{name:"Prepare read-only review"}));
    await waitFor(()=>expect(p.onPrepare).toHaveBeenCalledTimes(1));expect(p.onConfirm).not.toHaveBeenCalled();
  });
  it("displays full addresses, real awards, allocation coverage and separate costs before one explicit signature",async()=>{
    const p=fixture();render(<RewardPeriodSettlement {...p}/>);
    for(const row of p.preview!.ranking){const address=ccc.Address.from({script:row.lockScript,prefix:"ckt"}).toString();expect(screen.getByText(address)).toBeInTheDocument();}
    expect(screen.getByText(/20% among 2 actual qualified wallets/)).toBeInTheDocument();
    const table=screen.getByRole("table");expect(within(table).getAllByRole("row")).toHaveLength(6);
    const finalRow=within(table).getAllByRole("row")[5];expect(within(finalRow).getByText("10")).toBeInTheDocument();
    expect(screen.getByText("720 tCKB")).toBeInTheDocument();expect(screen.getByText("33 tCKB")).toBeInTheDocument();expect(screen.getByText("0.00012345 tCKB")).toBeInTheDocument();
    expect(screen.getByText(/does not prove that approval or verification happened during this period/)).toBeInTheDocument();
    expect(screen.getByText(/pool coverage is not inferred/)).toBeInTheDocument();
    expect(p.onConfirm).not.toHaveBeenCalled();fireEvent.click(screen.getByRole("button",{name:"Confirm & sign"}));
    await waitFor(()=>expect(p.onConfirm).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button",{name:"Confirm & sign"}));expect(p.onConfirm).toHaveBeenCalledTimes(1);
  });
  it("keeps undeployed setup honest and read-only, with no signing fallback",async()=>{
    const p=fixture(),view=render(<RewardPeriodSettlement {...p} setupReady={false} setupUnavailableReason="Settlement ledger is not deployed."/>);
    expect(screen.getByText(/Settlement ledger is not deployed/)).toBeInTheDocument();
    expect(screen.getByRole("button",{name:"Confirm & sign"})).toBeDisabled();
    fireEvent.click(screen.getByRole("button",{name:"Confirm & sign"}));expect(p.onConfirm).not.toHaveBeenCalled();
    view.rerender(<RewardPeriodSettlement {...p} setupReady={false} preview={null} phase="idle"/>);
    fireEvent.click(screen.getByRole("button",{name:"Prepare read-only review"}));await waitFor(()=>expect(p.onPrepare).toHaveBeenCalledTimes(1));expect(p.onConfirm).not.toHaveBeenCalled();
  });
  it("records zero awards explicitly and never presents the configured 100 Points as a payout",async()=>{
    const p=fixture(0);render(<RewardPeriodSettlement {...p}/>);
    expect(screen.getByText(/awards 0 Points/)).toBeInTheDocument();expect(screen.getByText(/full 100 Points will not be minted/)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();expect(screen.queryByRole("button",{name:"Confirm & sign"})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Record zero awards & sign"}));await waitFor(()=>expect(p.onConfirm).toHaveBeenCalledTimes(1));
  });
  it("also requires explicit zero-award recording when qualified ranks have no funded tier",()=>{
    const p=fixture(1),period={...p.period!,tiers:p.period!.tiers.map((tier,index)=>({...tier,shareBps:index===3?10000:0}))};
    const preview={...p.preview!,period,configDigest:rewardSettlementConfigDigest(period),payouts:[],distributedAmount:"0",unallocatedAmount:"100"};
    render(<RewardPeriodSettlement {...p} period={period} preview={preview}/>);
    expect(screen.getByText(/configured allocation gives no qualified wallet a positive award/)).toBeInTheDocument();
    expect(screen.getByRole("table")).toBeInTheDocument();expect(screen.getByRole("button",{name:"Record zero awards & sign"})).toBeEnabled();
    expect(screen.queryByRole("button",{name:"Confirm & sign"})).not.toBeInTheDocument();
  });
  it("keeps unallocated CKB in the Admin wallet and never describes it as unminted",()=>{
    const p=fixture(0),period={...p.period!,asset:{id:"ckb",kind:"ckb" as const,symbol:"CKB",decimals:8},totalAmount:"10000000000"};
    const preview={...p.preview!,period,configDigest:rewardSettlementConfigDigest(period),unallocatedAmount:period.totalAmount};
    render(<RewardPeriodSettlement {...p} period={period} preview={preview}/>);
    expect(screen.getByText(/full 100 CKB remains in the Admin wallet/)).toBeInTheDocument();expect(screen.queryByText(/not minted/)).not.toBeInTheDocument();
  });
  it.each(["error","review","idle","awaiting"] as const)("permits only confirmation for an already recorded hash in phase %s",async phase=>{
    const p=fixture();render(<RewardPeriodSettlement {...p} phase={phase} error={phase==="error"?"RPC acknowledgement was lost.":null} transactionHash={h(777)}/>);
    expect(screen.getByText(h(777))).toBeInTheDocument();
    expect(screen.queryByRole("button",{name:"Confirm & sign"})).not.toBeInTheDocument();expect(screen.queryByRole("button",{name:"Review again"})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Check confirmation"}));await waitFor(()=>expect(p.onCheckConfirmation).toHaveBeenCalledTimes(1));expect(p.onConfirm).not.toHaveBeenCalled();expect(p.onPrepare).not.toHaveBeenCalled();
  });
  it("prevents duplicate settlement from the confirmed on-chain record even after local operation reset",()=>{
    const p=fixture();render(<RewardPeriodSettlement {...p} phase="idle" settledRecord={{periodId:p.period!.id,awardedAmount:"80",remainderAmount:"20",txHash:h(88)}}/>);
    expect(screen.getByText("This period has been settled on chain.")).toBeInTheDocument();expect(screen.getByText("80 Points")).toBeInTheDocument();expect(screen.getByText("20 Points")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();expect(p.onConfirm).not.toHaveBeenCalled();
  });
  it("only rechecks the saved transaction, then shows one set of totals and no new action after reload",async()=>{
    const p=fixture(2),transactionHash=h(99);
    const settledRecord={periodId:p.period!.id,awardedAmount:"65",remainderAmount:"35"};
    const view=render(<RewardPeriodSettlement {...p} phase="broadcasting" transactionHash={transactionHash}/>);
    const check=screen.getByRole("button",{name:"Check confirmation"});
    expect(check).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent(/submitting the signed transaction once/i);
    view.rerender(<RewardPeriodSettlement {...p} phase="awaiting" transactionHash={transactionHash} confirmationNotice="Waiting for confirmation (3 of 6)."/>);
    expect(screen.getByRole("status")).toHaveTextContent("Waiting for confirmation (3 of 6).");
    expect(check).toBeEnabled();
    fireEvent.click(check);
    await waitFor(()=>expect(p.onCheckConfirmation).toHaveBeenCalledTimes(1));
    view.rerender(<RewardPeriodSettlement {...p} phase="confirming" transactionHash={transactionHash}/>);
    expect(check).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent(/no new signature or broadcast/i);
    view.rerender(<RewardPeriodSettlement {...p} phase="confirmed" transactionHash={transactionHash} settledRecord={{...settledRecord,txHash:transactionHash}}/>);
    expect(screen.getByRole("table")).toBeVisible();
    expect(screen.getByText("65 Points")).toBeVisible();
    expect(screen.getByText("35 Points")).toBeVisible();
    expect(screen.queryByText(/review the ranking and publish|review its final fee/i)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    view.rerender(<RewardPeriodSettlement {...p} phase="confirmed" setupReady={false} preview={null} settledRecord={settledRecord}/>);
    expect(screen.getByRole("status")).toHaveTextContent(/duplicate settlement is disabled/i);
    expect(screen.getByText("65 Points")).toBeVisible();
    expect(screen.getByText("35 Points")).toBeVisible();
    expect(screen.queryByText(transactionHash)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(p.onConfirm).not.toHaveBeenCalled();
    expect(p.onPrepare).not.toHaveBeenCalled();
  });
  it("discards a stale ranking when the ledger transaction or its totals differ",()=>{
    const p=fixture(2),ledger={periodId:p.period!.id,awardedAmount:"65",remainderAmount:"35",txHash:h(100)};
    const view=render(<RewardPeriodSettlement {...p} phase="confirmed" transactionHash={h(99)} settledRecord={ledger}/>);
    expect(screen.getByText(ledger.txHash)).toBeVisible();
    expect(screen.queryByText(h(99))).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    view.rerender(<RewardPeriodSettlement {...p} phase="confirmed" transactionHash={ledger.txHash} settledRecord={{...ledger,awardedAmount:"80",remainderAmount:"20"}}/>);
    expect(screen.getByText("80 Points")).toBeVisible();
    expect(screen.queryByText("65 Points")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("rejects a preview for a changed period configuration without losing the fresh-review entry",async()=>{
    const p=fixture();render(<RewardPeriodSettlement {...p} period={{...p.period!,totalAmount:"200"}}/>);
    expect(screen.getByRole("alert")).toHaveTextContent(/different period or configuration/);expect(screen.queryByRole("button",{name:"Confirm & sign"})).not.toBeInTheDocument();
    await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"Prepare read-only review"}));});expect(p.onPrepare).toHaveBeenCalledTimes(1);
  });
  it("does not call a different period settled when an older confirmation phase is retained",()=>{
    const p=fixture();render(<RewardPeriodSettlement {...p} period={{...p.period!,id:"different-period"}} phase="confirmed" transactionHash={h(777)}/>);
    expect(screen.queryByText("This period has been settled on chain.")).not.toBeInTheDocument();expect(screen.getByRole("alert")).toHaveTextContent(/different period or configuration/);
    expect(screen.getByRole("button",{name:"Check confirmation"})).toBeEnabled();expect(screen.queryByRole("button",{name:"Confirm & sign"})).not.toBeInTheDocument();
  });
  it("retains a failed wallet review and requires reset instead of issuing a second signature",async()=>{
    const p=fixture();p.onConfirm=jest.fn().mockRejectedValue(new Error("Wallet rejected this request."));render(<RewardPeriodSettlement {...p}/>);
    fireEvent.click(screen.getByRole("button",{name:"Confirm & sign"}));await waitFor(()=>expect(screen.getByRole("alert")).toHaveTextContent("Wallet rejected this request."));
    expect(screen.getByRole("button",{name:"Confirm & sign"})).toBeDisabled();
    fireEvent.click(screen.getByRole("button",{name:"Review again"}));expect(p.onReset).toHaveBeenCalledTimes(1);expect(p.onConfirm).toHaveBeenCalledTimes(1);
  });
  it("does not put a delayed previous-period callback error into the new period",async()=>{
    const p=fixture();let reject!: (reason:Error)=>void;p.onPrepare=jest.fn(()=>new Promise<void>((_,fail)=>{reject=fail;}));
    const view=render(<RewardPeriodSettlement {...p} preview={null} phase="idle"/>);fireEvent.click(screen.getByRole("button",{name:"Prepare read-only review"}));
    view.rerender(<RewardPeriodSettlement {...p} period={{...p.period!,id:"next-period"}} preview={null} phase="idle"/>);
    await act(async()=>reject(new Error("Old read failed.")));expect(screen.queryByText("Old read failed.")).not.toBeInTheDocument();expect(screen.getByRole("button",{name:"Prepare read-only review"})).toBeEnabled();
  });
  it("shows unavailable rather than a fabricated zero when capacity or fee has not been prepared",()=>{
    const p=fixture();render(<RewardPeriodSettlement {...p} storageCkbShannons={null} ledgerIncreaseShannons={null} feeShannons={null}/>);
    expect(screen.getByText("Calculated in wallet")).toBeInTheDocument();expect(screen.queryByText("0 CKB")).not.toBeInTheDocument();
  });
});
