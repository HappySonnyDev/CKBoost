import {ccc} from "@ckb-ccc/connector-react";
import {CampaignData, ConnectedTypeID, TransactionRecipe} from "ssri-ckboost/types";
import type {CampaignDisplay} from "@/lib/utils/campaign-utils";
import type {ContributorIdentity} from "../contributor-data";
import {readContributorApprovalTimes, readReviewApprovalTime} from "../contributor-approval-time";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import type {ReviewDataset} from "../use-submission-review";
import {h, rewardQaFixture} from "./reward-qa.fixture";

jest.mock("@ckb-ccc/connector-react", () => ({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime:jest.fn()}));

const user = h(456), other = h(457);
const stamp = (height: number) => 1_798_000_000_123 + height * 10_000;

function recipe(id: number, ids: ccc.Hex[], method = "CKBoostCampaign.approve_completion") {
  const outputType = TransactionRecipe.encode({
    method_path:ccc.bytesFrom(method, "utf8"),
    arguments:[
      {arg_type:2, data:ccc.numLeToBytes(1, 4)},
      {arg_type:0, data:ccc.numLeToBytes(id, 4)},
      {arg_type:0, data:ccc.mol.Byte32Vec.encode(ids)},
    ],
    cell_deps:null, header_deps:null,
  });
  return ccc.hexFrom(ccc.WitnessArgs.from({outputType}).toBytes());
}

function fixture() {
  const f = rewardQaFixture();
  const protocolHash = f.protocolCell.cellOutput.type!.hash();
  const userCell = ccc.Cell.from({
    outPoint:{txHash:h(499), index:0},
    cellOutput:{lock:f.actor, type:{codeHash:h(88), hashType:"type",
      args:ConnectedTypeID.encode({type_id:user, connected_key:protocolHash})}},
    outputData:"0x",
  });
  const identity = {userTypeId:user, userCell, signer:f.signer, protocolHash, lockHash:f.actorHash} as ContributorIdentity;
  const history: {transaction:ccc.Transaction; blockHash:ccc.Hex; blockNumber:bigint; status:string}[] = [];
  const headers = new Map<bigint, {hash:ccc.Hex; number:bigint; timestamp:bigint}>();
  const rows: ccc.ClientFindTransactionsGroupedResponse["transactions"] = [];
  let campaign: CampaignDisplay;
  function add(first: ccc.Hex[], second: ccc.Hex[], witness = "0x" as ccc.Hex) {
    const height = history.length + 100, blockNumber = BigInt(height), blockHash = h(900 + height);
    const data = CampaignData.decode(f.campaignCell.outputData);
    data.metadata.last_updated = BigInt(1_788_888_888 + height);
    data.quests = [first, second, [other]].map((ids,index)=>({
      ...data.quests[0], quest_id:index + 11, accepted_submission_user_type_ids:ids,
      completion_count:ids.length,
    }));
    const tx = ccc.Transaction.from({
      inputs:[{previousOutput:{txHash:h(500+height),index:0}}, ...(history.length?[{previousOutput:campaign.cell.outPoint}]:[])],
      outputs:[f.plain.cellOutput,f.campaignCell.cellOutput],
      outputsData:["0x",ccc.hexFrom(CampaignData.encode(data))],
      witnesses:["0x",witness],
    });
    const txHash = tx.hash();
    const cell = ccc.Cell.from({outPoint:{txHash,index:1},cellOutput:tx.outputs[1],outputData:tx.outputsData[1]});
    rows.unshift({txHash,blockNumber,txIndex:0n,cells:[
      ...(history.length?[{isInput:true,cellIndex:1n}]:[]),{isInput:false,cellIndex:1n},
    ]});
    history.unshift({transaction:tx,blockHash,blockNumber,status:"committed"});
    headers.set(blockNumber,{hash:blockHash,number:blockNumber,timestamp:BigInt(stamp(height))});
    campaign = {...data, cell, typeId:f.campaignId} as unknown as CampaignDisplay;
  }
  const live = jest.fn(async()=>campaign.cell);
  const search = jest.fn(async()=>({transactions:rows,lastCursor:""}));
  const transaction = jest.fn(async(hash:ccc.Hex)=>history.find(row=>row.transaction.hash()===hash));
  const header = jest.fn(async(height:bigint)=>headers.get(height));
  Object.assign(f.client,{getCellLiveNoCache:live,findTransactionsPaged:search,getTransactionNoCache:transaction,getHeaderByNumberNoCache:header});
  function review(): ReviewDataset {
    jest.mocked(getIsolatedRuntime).mockReturnValue(f.runtime);
    Object.assign(f.client, {url:f.runtime.rpcUrl});
    const campaignData = CampaignData.decode(campaign.cell.outputData);
    return {
      signer:f.signer, campaignTypeId:f.campaignId, campaignData,
      context:{...f.snapshot, campaignCell:campaign.cell, campaignData},
      submissions:new Map([11,12].map(id => [id, [{userTypeId:user, campaign_type_id:f.campaignId,
        quest_id:id, submission_timestamp:123, submission_content:"Direct response"}]])),
      userDetails:new Map(), stats:{totalSubmissions:2, pendingReview:0, approved:2},
    };
  }
  return {add, rows, history, headers, live, search, transaction, header, identity, review, read:()=>readContributorApprovalTimes(campaign,identity)};
}

test("the authorized QA review queue reads only the displayed approval and reuses it until refresh", async () => {
  const f = fixture();
  f.add([], []);
  f.add([user], [], recipe(11, [user]));
  f.add([user], [user], recipe(12, [user]));
  const data = f.review(), signal = new AbortController().signal;
  expect(data.context.lockHash).not.toEqual(user);
  expect(await readReviewApprovalTime(data, 12, user, signal)).toBe(stamp(102));
  expect(await readReviewApprovalTime(data, 12, user, signal)).toBe(stamp(102));
  expect(f.live).toHaveBeenCalledTimes(1);
  expect(f.transaction).toHaveBeenCalledTimes(2);
  expect(f.header).toHaveBeenCalledTimes(1);
  expect(await readReviewApprovalTime(data, 11, user, signal)).toBe(stamp(101));
  f.headers.get(102n)!.hash = h(999);
  expect(await readReviewApprovalTime(f.review(), 12, user, signal)).toBeUndefined();
  expect(data.signer.signOnlyTransaction).not.toHaveBeenCalled();
  expect(data.signer.client.sendTransactionNoCache).not.toHaveBeenCalled();
});

test("dates two approvals of the same quest separately across an intervening campaign update", async () => {
  const f = fixture();
  f.add([], []);
  f.add([user], [], recipe(11, [user]));
  f.add([user], [user], recipe(12, [user]));
  f.add([user], [user]);
  const prior = f.review();
  f.add([user], [user,other], recipe(12, [other]));
  const data = f.review();
  const rows = data.submissions.get(12)!;
  rows.push({...rows[0],userTypeId:other});
  const signal = new AbortController().signal;
  const stale = {...data,context:{...data.context,campaignCell:prior.context.campaignCell}};
  expect(await readReviewApprovalTime(stale, 12, user, signal)).toBeUndefined();
  expect(f.live).not.toHaveBeenCalled();
  expect(await readReviewApprovalTime(data, 12, user, signal)).toBe(stamp(102));
  expect(await readReviewApprovalTime(data, 12, other, signal)).toBe(stamp(104));
  expect(f.header.mock.calls).toEqual([[102n],[104n]]);
  expect(f.live).toHaveBeenCalledWith(data.context.campaignCell.outPoint,true);
});

test.each(["denied","unknown wallet","wrong network","wrong campaign","wrong submission","missing user","pending","production","aborted"])(
  "does not query review history for %s", async mode => {
    const f = fixture();
    f.add([], []);
    f.add([user], [], recipe(11, [user]));
    const data = f.review(), controller = new AbortController();
    if (mode === "denied") data.context.capabilities = {...data.context.capabilities, canViewSubmissions:false};
    if (mode === "unknown wallet") data.context.lockHash = h(666);
    if (mode === "wrong network") Object.assign(data.signer.client, {url:"https://other.invalid"});
    if (mode === "wrong campaign") data.campaignTypeId = h(888);
    if (mode === "wrong submission") data.submissions.get(11)![0].campaign_type_id = h(888);
    if (mode === "missing user") data.submissions.get(11)![0].userTypeId = other;
    if (mode === "production") jest.mocked(getIsolatedRuntime).mockReturnValue(null);
    if (mode === "aborted") controller.abort();
    expect(await readReviewApprovalTime(data, mode === "pending" ? 12 : 11, user, controller.signal)).toBeUndefined();
    expect(f.live).not.toHaveBeenCalled();
    expect(f.search).not.toHaveBeenCalled();
  });

test("stops a superseded review request before reading the next transaction", async () => {
  const f = fixture(), controller = new AbortController();
  f.add([], []);
  f.add([user], [], recipe(11, [user]));
  f.search.mockImplementationOnce(async () => { controller.abort(); return {transactions:f.rows, lastCursor:""}; });
  expect(await readReviewApprovalTime(f.review(), 11, user, controller.signal)).toBeUndefined();
  expect(f.transaction).not.toHaveBeenCalled();
});

test("dates the exact approvals, including a batch, before a later unrelated campaign update",async()=>{
  const f = fixture();
  f.add([],[]);
  f.add([other,user],[],recipe(11,[other,user]));
  f.add([other,user],[user],recipe(12,[user]));
  f.add([other,user],[user]);
  const expected = {11:stamp(101),12:stamp(102)};
  expect(await Promise.all([f.read(), f.read()])).toEqual([expected,expected]);
  expect(f.live).toHaveBeenCalledTimes(1);
  expect(f.search).toHaveBeenCalledTimes(1);
  expect(f.search).toHaveBeenCalledWith(expect.objectContaining({scriptSearchMode:"exact",scriptType:"type",groupByTransaction:true}),"desc",9);
  expect(f.transaction).toHaveBeenCalledTimes(4);
  expect(f.header).toHaveBeenCalledTimes(2);
});

test("reads the approval after wallet preparation moved the recipe past both input witnesses",async()=>{
  const f=fixture();
  f.add([],[]);
  f.add([user],[],recipe(11,[user]));
  const tx=f.history[0].transaction;
  const signature=ccc.hexFrom(ccc.WitnessArgs.from({lock:"0x1234"}).toBytes());
  tx.witnesses.splice(1,0,signature);
  expect(await f.read()).toEqual({11:stamp(101)});
});

test("rejects ambiguous approval witnesses",async()=>{
  const f=fixture();
  f.add([],[]);
  f.add([user],[],recipe(11,[user]));
  f.history[0].transaction.witnesses.push(recipe(11,[other]));
  expect(await f.read()).toEqual({});
});

test("skips network reads for pending quests and identities in another protocol",async()=>{
  const f = fixture();
  f.add([other],[]);
  expect(await f.read()).toEqual({});
  f.add([other,user],[],recipe(11,[user]));
  f.identity.protocolHash=h(99);
  expect(await f.read()).toEqual({});
  expect(f.live).not.toHaveBeenCalled();
  expect(f.search).not.toHaveBeenCalled();
});

test.each(["creation","edit","other user","other quest","duplicate","missing witness"])("does not attribute approval to %s",async mode=>{
  const f = fixture();
  if(mode!=="creation")f.add([],[]);
  const witness = mode==="missing witness"?"0x":recipe(mode==="other quest"?12:11,[mode==="other user"?other:user],
    mode==="edit"?"CKBoostCampaign.update_campaign":undefined);
  f.add(mode==="duplicate"?[user,user]:[user],[],witness);
  expect(await f.read()).toEqual({});
  expect(f.header).not.toHaveBeenCalled();
});

test.each(["spent","missing link","wrong input","wrong output","two inputs","uncommitted","reorg","invalid timestamp","rpc failure"])(
  "returns no guessed timestamp for %s",async mode=>{
    const f = fixture();
    f.add([],[]);
    f.add([user],[],recipe(11,[user]));
    if(mode==="spent")f.live.mockResolvedValueOnce(f.identity.userCell!);
    if(mode==="missing link")f.rows.splice(1,1);
    if(mode==="wrong input")f.rows[0].cells[0].cellIndex=0n;
    if(mode==="wrong output")f.rows[1].cells[0].cellIndex=0n;
    if(mode==="two inputs")f.rows[0].cells.push({isInput:true,cellIndex:0n});
    if(mode==="uncommitted")f.history[1].status="pending";
    if(mode==="reorg")f.headers.get(101n)!.hash=h(999);
    if(mode==="invalid timestamp")f.headers.get(101n)!.timestamp=-1n;
    if(mode==="rpc failure")f.transaction.mockRejectedValueOnce(new Error("offline"));
    expect(await f.read()).toEqual({});
  });

test("never skips an unproven transition to return a previous approval for a recreated quest",async()=>{
  const f = fixture();
  f.add([],[]);
  f.add([user],[],recipe(11,[user]));
  f.add([],[]);
  f.add([user],[]);
  expect(await f.read()).toEqual({});
  expect(f.transaction).toHaveBeenCalledTimes(2);
});

test("stops at the read limit and preserves independently proven newer approvals",async()=>{
  const f = fixture();
  f.add([],[]);
  f.add([user],[],recipe(11,[user]));
  for(let i=0;i<9;i++)f.add([user],[]);
  f.add([user],[user],recipe(12,[user]));
  expect(await f.read()).toEqual({12:stamp(111)});
  expect(f.transaction).toHaveBeenCalledTimes(9);
  expect(f.header).toHaveBeenCalledTimes(1);
});
