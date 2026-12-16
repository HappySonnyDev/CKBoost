import "@testing-library/jest-dom";
import {act,fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {ccc} from "@ckb-ccc/connector-react";
import {RewardPeriodSettlement,type RewardPeriodSettlementProps} from "../reward-period-settlement";
import {buildRewardSettlementPreview,rewardSettlementConfigDigest,rewardSettlementPeriodKey,type RewardSettlementSnapshot} from "@/lib/revamp/reward-settlement-model";
import type {AdminRewardPeriod} from "@/lib/revamp/admin-rewards-model";

jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
let consoleError:jest.SpyInstance;
beforeEach(()=>{consoleError=jest.spyOn(console,"error");});
afterEach(()=>{try{expect(consoleError).not.toHaveBeenCalled();}finally{consoleError.mockRestore();}});
const h=(n:number)=>`0x${n.toString(16).padStart(64,"0")}` as ccc.Hex;
function fixture(count=5):RewardPeriodSettlementProps {
  const period:AdminRewardPeriod={id:"offline-ui-period",name:"Offline UI fixture",startAtMs:1800000000000,endAtMs:1800000010000,timeZone:"UTC",asset:{id:"points",kind:"points",symbol:"Points",decimals:0,typeScript:{codeHash:h(9),hashType:"type",args:h(1)}},totalAmount:"100",tiers:[{fromRank:1,toRank:1,shareBps:4000},{fromRank:2,toRank:2,shareBps:2500},{fromRank:3,toRank:3,shareBps:1500},{fromRank:4,toRank:10,shareBps:2000}],eligibility:{minimumPoints:"1",minimumApprovedQuests:1,verification:"manual"}};
  const snapshot:RewardSettlementSnapshot={schema:"ckboost-reward-settlement-snapshot/v1",protocolHash:h(1),registryTypeHash:h(2),period,periodKey:rewardSettlementPeriodKey(h(1),h(2),period.id),configDigest:rewardSettlementConfigDigest(period),anchor:{number:"14",hash:h(14),timestampMs:period.endAtMs+1000,tipNumber:"20",confirmationTarget:6},participants:Array.from({length:count},(_,i)=>{const lock=ccc.Script.from({codeHash:h(3),hashType:"type",args:h(i+4)});return{lockHash:lock.hash(),lockScript:lock,points:String(count-i),userTypeId:h(i+100),userTypeHash:h(i+200),approvedQuests:1,telegram:false,manual:true};}),coverage:{historyComplete:true,eligibility:"current-records-at-confirmed-anchor",historicalApprovalTimeProven:false,transactionsScanned:count,mintTransactions:count,excludedSettlementTransactions:0,userCells:count,campaignCells:1,limitations:["Offline fixture: direct-wallet mint attribution only; pool coverage is not inferred."]}};
  return {period,network:"testnet",setupReady:true,preview:buildRewardSettlementPreview(snapshot),phase:"review",error:null,transactionHash:null,storageCkbShannons:"72000000000",ledgerIncreaseShannons:"3300000000",feeShannons:"12345",onPrepare:jest.fn().mockResolvedValue(undefined),onConfirm:jest.fn().mockResolvedValue(undefined),onCheckConfirmation:jest.fn().mockResolvedValue(undefined),onReset:jest.fn()};
}

describe("Reward settlement explicit review and confirmation",()=>{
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
    expect(screen.getByText("720 CKB")).toBeInTheDocument();expect(screen.getByText("33 CKB")).toBeInTheDocument();expect(screen.getByText("0.00012345 CKB")).toBeInTheDocument();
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
