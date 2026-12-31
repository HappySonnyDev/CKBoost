import {ccc} from "@ckb-ccc/connector-react";
import type {QuestDataLike} from "ssri-ckboost/types";
import {completionFundingRequirement,readCompletionApprovalFunding} from "../completion-approval-funding";
import {readCompletionFunding} from "../completion-funding";
import {reviewDepositAmounts,rewardDepositHref} from "../review-funding-amounts";
import {QA_UDT_TYPE_SCRIPT} from "../qa-udt-setup";
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core").ccc}));
jest.mock("../completion-funding",()=>({readCompletionFunding:jest.fn()}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>null}));
const id=`0x${"11".repeat(32)}`,CKB=100000000n,minimum=73n*CKB;
const quest=(native=0n,token=100n):QuestDataLike=>({
  quest_id:1,points:1,completion_count:0,completion_deadline:0,status:1,sub_tasks:[],accepted_submission_user_type_ids:[],
  metadata:{title:"Review",short_description:"",long_description:"",requirements:"",difficulty:1,time_estimate:1},
  rewards_on_completion:[{ckb_amount:native,points_amount:1,nft_assets:[],
    udt_assets:token>0n?[{udt_script:QA_UDT_TYPE_SCRIPT,amount:token}]:[]}],
});

describe("approval shortfall → editable funding link → selection recheck",()=>{
  const path=`/revamp/campaign/${id}/funding?`;
  const amounts=(ckb:bigint,token=0n)=>({native:ckb*CKB,token});
  test.each([
    ["D05.03",100n,0n,amounts(0n),"native=200","native=100",amounts(100n)],
    ["D05.05",100n,5n,amounts(0n,2n),"native=200&token=8","native=100&token=3",amounts(100n,5n)],
    ["D05.05 token only",0n,5n,amounts(0n,2n),"token=8","token=3",amounts(0n,5n)],
    ["D05.05 native already covered",100n,5n,amounts(200n,2n),"token=8","token=3",amounts(100n,5n)],
    ["D05.07",200n,0n,amounts(0n),"native=400","native=200",amounts(200n)],
  ] as const)("%s keeps queue and selected amounts separate",(_,native,token,available,all,one,left)=>{
    const source=quest(native*CKB,token);
    const quote=completionFundingRequirement(id,source,1,available,minimum,2);
    expect(quote.needsFunding).toBe(true);
    expect(quote.topupHref).toBe(path+all);
    expect(rewardDepositHref(id,quote.plan!.minimum)).toBe(path+one);
    const review=(selected:number,query:string)=>{
      const {plan}=completionFundingRequirement(id,source,selected,available,minimum);
      const params=new URLSearchParams(query);
      return reviewDepositAmounts(plan!,params.get("native")??"",params.get("token")??"");
    };
    expect(review(1,all).remaining).toEqual(left);
    expect(review(1,one).deposit).toEqual(quote.plan!.minimum);
    expect(()=>review(2,one)).toThrow(/selected submissions/);
    expect(review(2,all).remaining).toEqual(amounts(0n));
  });

  test("does not block a covered selection for a larger unpaid queue",()=>{
    const quote=completionFundingRequirement(id,quest(100n*CKB,5n),1,amounts(100n,5n),minimum,2);
    expect(quote.needsFunding).toBe(false);
    expect(quote.plan!.minimum).toEqual(amounts(0n));
    expect(quote.plan!.suggested).toEqual(amounts(100n,5n));
  });

  test("aggregates matching reward rows before multiplying and preserves shannons and large QAUDT",()=>{
    const large=(1n<<96n)+7n,source=quest(100n*CKB,large);
    source.rewards_on_completion.push(...quest(1n,3n).rewards_on_completion);
    const quote=completionFundingRequirement(id,source,1,amounts(0n,2n),minimum,2);
    const token=2n*(large+3n)-2n;
    expect(quote.topupHref).toBe(path+`native=200.00000002&token=${token}`);
    expect(reviewDepositAmounts(quote.plan!,"100.00000001",String(large+1n)).remaining).toEqual(amounts(0n));
    expect(()=>reviewDepositAmounts(quote.plan!,"100",String(token))).toThrow(/selected submissions/);
    expect(()=>reviewDepositAmounts(quote.plan!,"200.00000002",String(large))).toThrow(/selected submissions/);
  });
});
test("calculates exact selected-submission shortfalls and a local editable top-up link",()=>{const q=completionFundingRequirement(id,quest(),2,{native:0n,token:50n},minimum);expect(q.assets).toEqual([{symbol:"QAUDT",decimals:0,required:"200",available:"50",shortfall:"150",suggested:"150"}]);expect(q.needsFunding).toBe(true);expect(q.topupHref).toBe(`/revamp/campaign/${id}/funding?token=150`);});
test("funded and Points-only approvals need no deposit",()=>{expect(completionFundingRequirement(id,quest(),1,{native:0n,token:100n},minimum).needsFunding).toBe(false);expect(completionFundingRequirement(id,quest(0n,0n),5,{native:0n,token:0n},minimum).assets).toEqual([]);});
test("mixed suggestions preserve exact values and native minimum change",()=>{const q=completionFundingRequirement(id,quest(100n*CKB),1,{native:99n*CKB,token:50n},minimum);expect(q.assets[0]).toMatchObject({shortfall:CKB.toString(),suggested:(74n*CKB).toString()});expect(q.topupHref).toBe(`/revamp/campaign/${id}/funding?native=74&token=50`);});
test("native dust gets a spendable deposit suggestion while exact exhaustion needs none",()=>{const q=completionFundingRequirement(id,quest(100n*CKB,0n),1,{native:150n*CKB,token:0n},minimum);expect(q.assets[0]).toMatchObject({shortfall:(23n*CKB).toString(),suggested:minimum.toString()});expect(completionFundingRequirement(id,quest(100n*CKB,0n),1,{native:100n*CKB,token:0n},minimum).needsFunding).toBe(false);expect(completionFundingRequirement(id,quest(63n*CKB,0n),1,{native:0n,token:0n},minimum).assets[0].suggested).toBe((136n*CKB).toString());});
test("large UDT shortfalls remain full integers rather than Number values",()=>{const amount=(1n<<96n)+7n,q=completionFundingRequirement(id,quest(0n,amount),2,{native:0n,token:11n},minimum);expect(q.assets[0].suggested).toBe((2n*amount-11n).toString());});
test.each([0,-1,1.5,0x100000000])("rejects invalid selected count %s",count=>expect(()=>completionFundingRequirement(id,quest(),count,{native:0n,token:0n},minimum)).toThrow());
test("rejects reward overflow, NFT and unconfigured token identities",()=>{
  expect(()=>completionFundingRequirement(id,quest(0n,(1n<<128n)-1n),2,{native:0n,token:0n},minimum)).toThrow(/limits/);
  const nft=quest();
  nft.rewards_on_completion[0].nft_assets=[QA_UDT_TYPE_SCRIPT];
  expect(()=>completionFundingRequirement(id,nft,1,{native:0n,token:0n},minimum)).toThrow(/NFT/);
  const other=quest();
  other.rewards_on_completion[0].udt_assets[0].udt_script={...QA_UDT_TYPE_SCRIPT,args:"0x"};
  expect(()=>completionFundingRequirement(id,other,1,{native:0n,token:0n},minimum)).toThrow(/supports/);
});
test("binds the funding quote to the exact current protocol and campaign data/outpoints",async()=>{
  const cell={outPoint:{txHash:id,index:0n},outputData:"0x12"},protocol={outPoint:{txHash:`0x${"22".repeat(32)}`,index:1n},outputData:"0x34"};
  const lock=ccc.Script.from({codeHash:id,hashType:"type",args:`0x${"44".repeat(32)}`});
  jest.mocked(readCompletionFunding).mockResolvedValue({
    snapshot:{campaignCell:cell,protocolCell:protocol},campaignData:{quests:[quest()]},lock,nativeBalance:0n,tokenBalance:0n,
  } as unknown as Awaited<ReturnType<typeof readCompletionFunding>>);
  const q=await readCompletionApprovalFunding({}as ccc.Signer,id,1,1,()=>true,2);
  expect(q).toMatchObject({campaignOutPoint:`${id}:0`,protocolOutPoint:`${protocol.outPoint.txHash}:1`,
    campaignDataHex:"0x12",protocolDataHex:"0x34",needsFunding:true,topupHref:`/revamp/campaign/${id}/funding?token=200`,
    plan:{selectedCount:1,pendingCount:2,minimum:{native:0n,token:100n}}});
});
