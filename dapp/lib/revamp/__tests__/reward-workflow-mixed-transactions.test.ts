/** @jest-environment node */
import { ccc } from "@ckb-ccc/connector-react";
import { CampaignData, ProtocolData, ConnectedTypeID, UserData } from "ssri-ckboost/types";
import config from "@/config/reward-workflow-mixed-test.json";
import { CKB, h, rewardQaFixture } from "./reward-qa.fixture";
import { getCreationCapabilities, readCreationAuthorization } from "../creation-authorization";
import { encodeCampaignReviewers } from "../reviewer-access";
import { REWARD_WORKFLOW_OWNER } from "../reward-workflow-deployment";
import { readConfirmedRewardWorkflowCode, rewardWorkflowPoolScript, workflowUnrankedOwner, workflowWalletDeps } from "../reward-workflow-code";
import { QA_D05_WIN_ADDRESS, QA_FIRST_WIN_ADDRESS } from "../qa-achievements-pins";
import { encodeRewardWorkflow, decodeRewardWorkflow } from "../reward-workflow-codec";
import { workflowTokenOutPoint, workflowTokenScript } from "../reward-workflow-token";
import { describeWorkflowQaudtClaim, prepareWorkflowQaudt, readWorkflowQaudt, validateWorkflowQaudt } from "../reward-workflow-qaudt";
import { describeWorkflowQaudtResults, prepareWorkflowQaudtResults, validateWorkflowQaudtResults } from "../reward-workflow-qaudt-results";
import { prepareWorkflowClaim, readWorkflowClaims } from "../reward-workflow-claims";
import { prepareWorkflowRefund, readWorkflowRefunds } from "../reward-workflow-refunds";
import { readBonusRefund } from "../reward-reclaim-action";

let mockRuntime: unknown;
jest.mock("@ckb-ccc/connector-react", () => ({ ccc: jest.requireActual("@ckb-ccc/core") }));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({ getIsolatedRuntime: () => mockRuntime }));
jest.mock("@/lib/ckb/protocol-cells", () => ({ fetchProtocolCell: jest.fn() }));
jest.mock("@/lib/ckb/campaign-cells", () => ({ fetchCampaignByTypeId: jest.fn() }));
jest.mock("../creation-authorization", () => ({ ...jest.requireActual("../creation-authorization"), readCreationAuthorization: jest.fn() }));
jest.mock("../reward-workflow-code", () => ({ ...jest.requireActual("../reward-workflow-code"), readConfirmedRewardWorkflowCode: jest.fn() }));
jest.mock("@/lib/pending-transactions", () => ({ registerPendingTransaction: jest.fn() }));

jest.mock("../completion-claim-code", () => ({verifyOriginalClaimPins: jest.fn()}));

const fee = 100000n;
const users = [
  "0xd6ea96930252bb6b8df227848fae5a243812d18fcaa2bd182e2f580effb54e17",
  "0x1ebb0f39fe72115ae97077300f5d03d71b11661fcd11cf62cfc0189df0ebb3d6",
] as const;
const winners = users.map((user,index) => ({quest: 1, user, rank: index + 1,
  amountUnits: index ? "0" : "1", nativeShannons: String(CKB), mainnetCkbShannons: "0"}));
const units = (n: bigint) => ccc.hexFrom(ccc.numToBytes(n,16));
const active = () => true;
const id = config.campaignTypeId;
async function fixture() {
  const f = rewardQaFixture(workflowUnrankedOwner());
  mockRuntime = f.runtime;
  const { snapshot, protocolCell, campaignCell, plain, client, signer } = f;
  const protocol = snapshot.protocolData;
  protocol.campaigns_approved = [id];
  protocol.protocol_config.admin_lock_hash_vec = [REWARD_WORKFLOW_OWNER];
  protocol.endorsers_whitelist = [{ endorser_lock_hash: f.actorHash, endorser_name: "QA", endorser_description: "", verified: 1, social_links: [], website: "" }];
  protocol.protocol_config.script_code_hashes.ckb_boost_points_udt_type_code_hash=f.runtime.current.testnet.ckboostPointsUdt!.typeHash;
  const data = f.data;
  Object.assign(data, {
    created_at: 1797704270, starting_time: 1797704220, ending_time: 1797747420, rules: ["QA only"],
    status: 0, participants_count: 2, total_completions: 2,
  });
  Object.assign(data.metadata, {
    title: "QA mixed R142", short_description: "Two answers",
    long_description: "Mixed awards test.\n<!--ckboost-campaign-settings:v1:%7B%22timeZone%22%3A%22Asia%2FShanghai%22%7D-->",
    verification_requirements: [0], last_updated: 1797704270, categories: ["Education"],
  });
  data.metadata.total_rewards.points_amount = 0n;
  Object.assign(data.quests[0], {
    points: 0n, rewards_on_completion: [], accepted_submission_user_type_ids: [...users],
    completion_deadline: 1797747420, status: 0, completion_count: 2,
  });
  Object.assign(data.quests[0].metadata, {
    time_estimate: 1, title: "Quick sum", short_description: "What is 2 + 3?", long_description: "What is 2 + 3?",
  });
  campaignCell.cellOutput.type = ccc.Script.fromBytes(config.campaignType);

  campaignCell.cellOutput.capacity = 911n * CKB;
  snapshot.campaignTypeId = id;
  data.staff_lock_hash_vec = encodeCampaignReviewers([]);
  campaignCell.outputData = ccc.hexFrom(CampaignData.encode(data));
  protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(protocol));
  const deadline = 1797747420000n;
  const tip = {number: 105n, timestamp: deadline + 1n};
  let actor = f.actor;
  function wallet(lock: ccc.Script) {
    actor = lock;
    snapshot.lockHash = lock.hash();
    snapshot.capabilities = getCreationCapabilities(snapshot.lockHash,protocolCell,protocol,{id,cell:campaignCell,data});
  }
  wallet(actor);
  signer.getRecommendedAddressObj = async () => ccc.Address.fromScript(actor,client);
  jest.mocked(readCreationAuthorization).mockResolvedValue(snapshot);
  jest.mocked(readConfirmedRewardWorkflowCode).mockResolvedValue({cell: plain, confirmations: 6});

  // Keep the entire sequence offline. Each builder must consume the previous
  // transaction's real output, including the zero-Point escrow after a claim.
  const known = new Map<ccc.Hex,ccc.Transaction>();
  const live = (cell:ccc.Cell) => {f.lives.set(f.point(cell.outPoint),cell);return cell;};
  function adopt(tx:ccc.Transaction) {
    for(const input of tx.inputs) f.lives.delete(f.point(input.previousOutput));
    known.set(tx.hash(),tx);
    tx.outputs.forEach((cellOutput,index) => live(ccc.Cell.from({
      outPoint:{txHash:tx.hash(),index}, cellOutput:cellOutput.clone(), outputData:tx.outputsData[index],
    })));
  }
  Object.assign(client,{
    url:f.runtime.rpcUrl,
    getTransactionNoCache:async(hash:ccc.Hex) => known.has(hash) ?
      {status:"committed",transaction:known.get(hash),blockNumber:100n,blockHash:h(90)} : undefined,
    getHeaderByNumberNoCache:async()=>({hash:h(90)}),
    getTipHeader:async()=>tip,
    findCellsPagedNoCache:async(query:{script:{codeHash:string}})=>({
      cells:[...f.lives.values()].filter(c=>c.cellOutput.type?.codeHash===query.script.codeHash),lastCursor:"0x",
    }),
    findCells:async function*(query:{scriptType:"type"|"lock";script:ccc.ScriptLike}){
      for(const row of f.lives.values()) if(row.cellOutput[query.scriptType]?.eq(query.script)) yield row;
    },
  });
  const locks=await Promise.all([QA_FIRST_WIN_ADDRESS,QA_D05_WIN_ADDRESS].map(async address=>
    (await ccc.Address.fromString(address,client)).script));
  const profiles=users.map((user,index)=>{
    const lock=locks[index];
    live(ccc.Cell.from({outPoint:{txHash:h(500+index),index:1},cellOutput:{capacity:1000n*CKB,lock},outputData:"0x"}));
    const type={codeHash:protocol.protocol_config.script_code_hashes.ckb_boost_user_type_code_hash,hashType:"type" as const,
      args:ccc.hexFrom(ConnectedTypeID.encode({type_id:user,connected_key:f.runtime.protocol.typeHash}))};
    const outputData=ccc.hexFrom(UserData.encode({verification_data:{telegram_personal_chat_id:0,identity_verification_data:"0x"},
      total_points_earned:0,last_activity_timestamp:1,submission_records:[],profile_data:[],last_bonus_streak_at:0}));
    return live(ccc.Cell.from({outPoint:{txHash:user,index:0},cellOutput:{capacity:2000n*CKB,lock,type},outputData}));
  });
  const script=rewardWorkflowPoolScript(campaignCell.cellOutput.type);
  const token=workflowTokenScript("points");
  plain.cellOutput.capacity=650n*CKB;
  live(ccc.Cell.from({outPoint:{txHash:h(333),index:1},cellOutput:{lock:f.actor,type:token},outputData:units(5n)}));
  const dataBefore=encodeRewardWorkflow({owner:f.actorHash,revision:1n,concluded:false,reviewers:[],awards:[],
    assets:["0x",ccc.hexFrom(token.toBytes())],quotas:[{quest:1,balances:[2n*CKB,0n]}]});
  adopt(ccc.Transaction.from({inputs:[{previousOutput:{txHash:h(800),index:0}}],
    outputs:[{lock:script,type:script,capacity:454n*CKB}],outputsData:[dataBefore]}));
  const deps=(tx:ccc.Transaction,publish=false)=>{
    const expected=[config.codeOutPoint,protocolCell.outPoint,campaignCell.outPoint,workflowTokenOutPoint("points"),
      ...(publish?[profiles[1].outPoint,profiles[0].outPoint]:[]),...workflowWalletDeps().map(dep=>dep.outPoint)];
    expect(tx.cellDeps.map(dep=>f.point(dep.outPoint))).toEqual(expected.map(f.point));
    expect(tx.cellDeps.map(dep=>dep.depType)).toEqual([...expected.slice(0,-2).map(()=>"code"),"depGroup","code"]);
  };
  const publish=()=>prepareWorkflowQaudtResults(signer,id,"winners",winners,active,"points");
  const deposit=()=>prepareWorkflowQaudt(signer,id,"fund",1,"1",active,"points");
  const claim=()=>prepareWorkflowQaudt(signer,id,"claim",0,"0",active,"points");
  return {...f,script,token,adopt,deps,deposit,claim,publish,locks,wallet,tip,deadline};
}
beforeEach(()=>{
  jest.clearAllMocks();
  jest.spyOn(Date,"now").mockReturnValue(1797747420001);
});
afterEach(()=>jest.restoreAllMocks());

async function funded(){
  const f=await fixture();
  const deposit=await f.deposit();
  const {tx}=validateWorkflowQaudt(deposit);
  f.adopt(tx);
  return {...f,depositTx:tx};
}

test("R142 adds only Point escrow and winner storage, retaining 2 tCKB prize principal",async()=>{
  const f=await funded(),d=f.depositTx;
  f.deps(d);
  expect(d.outputs.map(o=>o.capacity)).toEqual([454n*CKB,218n*CKB,144n*CKB,432n*CKB-fee]);
  expect(d.outputsData.slice(1)).toEqual([units(1n),units(4n),"0x"]);
  const p=await f.publish(),v=validateWorkflowQaudtResults(p);
  f.deps(v.tx,true);
  expect(v.tx.inputs.map(i=>f.point(i.previousOutput))).toEqual([0,1,3].map(index=>f.point({txHash:d.hash(),index})));
  expect(v.added).toBe(312n*CKB);
  expect(v.tx.outputs.map(o=>o.capacity)).toEqual([766n*CKB,218n*CKB,120n*CKB-2n*fee]);
  expect(v.tx.outputs[1].eq(d.outputs[1])).toBe(true);
  expect(v.tx.outputsData[1]).toBe(units(1n));
  expect(v.tx.outputs[2].lock.eq(f.actor)).toBe(true);
  expect(describeWorkflowQaudtResults(p)).toEqual([expect.objectContaining(winners[1]),expect.objectContaining(winners[0])]);
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

async function published() {
  const f=await funded(),review=await f.publish();
  const {tx}=validateWorkflowQaudtResults(review);
  f.adopt(tx);
  return {...f,review};
}

test.each([[0,1],[1,0]])("winner %i then %i receives exactly their assets and preserves the escrow",async(first,second)=>{
  const f=await published();
  let points=1n,native=2n*CKB,source=f.review.transactionHash;
  for(const index of [first,second]){
    const recipient=f.locks[index],isRank1=index===0;
    f.wallet(recipient);
    // The second winner still needs V2 after the first winner drains the Points escrow.
    expect((await readWorkflowClaims(f.signer,id,active)).canClaim).toBe(false);
    await expect(prepareWorkflowClaim(f.signer,id,active)).rejects.toThrow(/preserve the Points escrow/);
    expect((await readWorkflowRefunds(f.signer,id,active)).canRefund).toBe(false);
    await expect(prepareWorkflowRefund(f.signer,id,active)).rejects.toThrow(/preserve the Points escrow/);
    const loading=await readWorkflowQaudt(f.signer,id,active,"points");
    expect(loading).toMatchObject({mixed:true,canClaim:true,nativeClaimable:CKB,claimable:isRank1?1n:0n,
      canConclude:false,canDeposit:false,canReclaim:false});
    const p=await f.claim(),v=validateWorkflowQaudt(p),t=v.tx;
    f.deps(t);
    expect(t.inputs.slice(0,2).map(i=>f.point(i.previousOutput))).toEqual([0,1].map(n=>f.point({txHash:source,index:n})));
    expect(t.inputs).toHaveLength(3);
    expect(t.witnesses.slice(0,2)).toEqual(["0x","0x"]);
    expect(v.storage).toBe(isRank1?144n*CKB:0n);
    expect(p.nativeClaimShannons).toBe(String(CKB));
    expect(p.amountUnits).toBe(isRank1?"1":"0");
    expect(describeWorkflowQaudtClaim(p)).toEqual({
      address:isRank1?QA_FIRST_WIN_ADDRESS:QA_D05_WIN_ADDRESS,
      awards:[{quest:1,rank:index+1,user:users[index],amountUnits:p.amountUnits,nativeShannons:String(CKB)}],
    });
    if(isRank1)points=0n;
    native-=CKB;
    expect(t.outputs[0].capacity).toBe(764n*CKB+native);
    expect(v.after.quotas[0].balances).toEqual([native,points]);
    expect(v.after.awards.find(a=>a.rank===index+1)?.claimed).toBe(true);
    expect(t.outputs[1].eq(v.escrow!.cellOutput)).toBe(true);
    expect(t.outputs[1].capacity).toBe(218n*CKB);
    expect(t.outputsData[1]).toBe(units(points));
    expect(t.outputs).toHaveLength(isRank1?4:3);
    if(isRank1){
      expect(t.outputs[2].lock.eq(recipient)).toBe(true);
      expect(t.outputs[2].type?.eq(f.token)).toBe(true);
      expect(t.outputs[2].capacity).toBe(144n*CKB);
      expect(t.outputsData[2]).toBe(units(1n));
    }
    const change=t.outputs[t.outputs.length-1];
    expect(change.type).toBeUndefined();
    expect(change.lock.eq(recipient)).toBe(true);
    expect(change.capacity).toBe(v.funds.cellOutput.capacity+CKB-fee-v.storage);
    expect(t.outputsData.at(-1)).toBe("0x");
    expect(t.outputs.slice(2).reduce((n,c)=>n+c.capacity,0n)-v.funds.cellOutput.capacity).toBe(CKB-fee);
    f.adopt(t);
    source=t.hash();
    const loaded=await readWorkflowQaudt(f.signer,id,active,"points");
    expect(loaded).toMatchObject({canClaim:false,nativeClaimable:0n,claimable:0n,canReclaim:false});
    await expect(f.claim()).rejects.toThrow();
  }
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

function modified<T extends {transactionHex:ccc.Hex}>(review:T,modify:(tx:ccc.Transaction)=>void){
  const tx=ccc.Transaction.fromBytes(review.transactionHex);
  modify(tx);
  return {...review,transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes())};
}

test("publication cannot drop a winner, substitute a declaration, change ranks or consume prize storage",async()=>{
  const f=await funded(),p=await f.publish();
  const change=(fields:Partial<typeof p>)=>expect(()=>validateWorkflowQaudtResults({...p,...fields})).toThrow();
  change({winners:[p.winners[0]]});
  change({winners:p.winners.map(w=>({...w,rank:3-w.rank}))});
  change({winners:p.winners.map(w=>({...w,nativeShannons:"0",mainnetCkbShannons:String(CKB)}))});
  change({winners:p.winners.map(w=>({...w,amountUnits:w.rank===1?"0":"1"}))});
  change({tokenKind:undefined});
  change({escrow:null});
  change({mode:"no-winners",winners:[]});
  change({addedStorageShannons:String(310n*CKB)});
  const mutations:((tx:ccc.Transaction)=>void)[]=[
    t=>{t.outputs[0].capacity-=CKB;t.outputs[2].capacity+=CKB;},
    t=>{t.outputs[1].capacity--;t.outputs[2].capacity++;},
    t=>{t.outputsData[1]=units(0n);},
    t=>{t.outputs[2].lock=f.locks[1];},
    t=>{t.cellDeps[0].outPoint.txHash=h(9);},
    t=>{t.cellDeps.splice(3,1);},
    t=>{t.cellDeps.splice(4,1);},
    t=>{t.witnesses[1]="0xff";},
  ];
  for(const mutation of mutations)change(modified(p,mutation));
  f.tip.timestamp=f.deadline-1n;
  await expect(f.publish()).rejects.toThrow(/finish/);
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});
test.each([0,1])("winner %i cannot change a claim amount, recipient, dependency, fee or protected storage",async index=>{
  const f=await published();
  f.wallet(f.locks[index]);
  const p=await f.claim();
  const change=(fields:Partial<typeof p>)=>expect(()=>validateWorkflowQaudt({...p,...fields})).toThrow();
  change({nativeClaimShannons:"0"});
  change({amountUnits:index===0?"0":"1"});
  change({tokenKind:undefined});
  change({newStorageShannons:"1"});
  change({escrow:null});
  change({feeShannons:"0"});
  change({operation:"reclaim"});
  change({actorLock:ccc.hexFrom(f.actor.toBytes()),actorLockHash:f.actorHash});
  const mutations:((tx:ccc.Transaction)=>void)[]=[
    t=>{t.outputs[0].capacity--;t.outputs[2].capacity++;},
    t=>{t.outputs[1].capacity--;t.outputs[2].capacity++;},
    t=>{t.outputsData[1]=units(index===0?1n:0n);},
    t=>{t.outputs[2].lock=f.locks[1-index];},
    t=>{t.cellDeps[0].outPoint.txHash=h(9);},
    t=>{t.cellDeps.splice(3,1);},
    t=>{t.witnesses[1]="0xff";},
    t=>{const state=decodeRewardWorkflow(t.outputsData[0]);state.revision++;t.outputsData[0]=encodeRewardWorkflow(state);},
    t=>{t.inputs.pop();},
    t=>{t.outputs[t.outputs.length-1].capacity--;},
  ];
  for(const mutation of mutations)change(modified(p,mutation));
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

test("campaign and profile claims agree for both places, even with no Points left in escrow", async () => {
  const savedFlag=process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  const savedStorage=Object.getOwnPropertyDescriptor(globalThis,"localStorage");
  process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA="1";
  try {
    const f=await published();
    const {makeProfileReadScope}=await import("../profile-model");
    const {readProfileMixedWinner}=await import("../profile-task-rewards");
    const {readProfileWinnerBonuses}=await import("../profile-winner-bonuses");
    const {readCampaignResults}=await import("../campaign-results");
    Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{getItem:()=>null}});
    const campaign={...f.data,typeId:id,cell:f.campaignCell} as unknown as Parameters<typeof readCampaignResults>[2];
    for (const [i,lock] of f.locks.entries()) {
      f.wallet(lock);
      // Profile reads are isolated from the wallet's RPC client in the app.
      const discovery={addressPrefix:"ckt"} as ccc.Client;
      const scope=makeProfileReadScope(discovery,f.protocolCell,ccc.Address.fromScript(lock,f.client),"testnet");
      expect(scope.client).not.toBe(f.signer.client);
      const results=await readCampaignResults(f.client,f.protocolCell,campaign,active);
      const rows=results!.groups[0].winners;
      expect(rows[i]).toMatchObject({rank:i+1,awards:i===0?["1 tCKB","1 Point"]:["1 tCKB"],
        pointsClaim:{campaignId:id,lockHash:lock.hash(),mixed:true}});
      expect(rows[i].payoutClaim).toBeUndefined();
      if(i) {
        expect(rows[0].pointsClaim).toBeUndefined();
        const escrow=[...f.lives.values()].find(c=>c.cellOutput.lock.eq(f.script) && c.cellOutput.type?.eq(f.token))!;
        f.lives.delete(f.point(escrow.outPoint));
        const unavailable=await readCampaignResults(f.client,f.protocolCell,campaign,active);
        const winner=unavailable!.groups[0].winners[i];
        expect(winner.pointsClaim).toBeUndefined();
        expect(winner.payoutClaim).toBeUndefined();
        f.lives.set(f.point(escrow.outPoint),escrow);
      }
      const read=()=>readProfileMixedWinner(f.signer,scope,users[i],active);
      const bonuses=()=>readProfileWinnerBonuses(f.signer,scope,users[i],[id],active);
      expect(await bonuses()).toMatchObject({incomplete:false,bonuses:[{id,rank:i+1,native:CKB,
        points:i===0?1n:0n,qaudt:0n,pending:false,href:"/revamp/rewards/qa/"+id+"/token-claims?asset=points"}]});
      expect(await read()).toMatchObject({id,rank:i+1,native:CKB,points:i===0?1n:0n,pending:false});
      expect(await readProfileMixedWinner(f.signer,scope,users[1-i],active)).toBeNull();
      const otherNetwork={...scope,client:{addressPrefix:"ckb"} as ccc.Client};
      expect(await readProfileMixedWinner(f.signer,otherNetwork,users[i],active)).toBeNull();
      const otherWallet=makeProfileReadScope(discovery,f.protocolCell,ccc.Address.fromScript(f.locks[1-i],f.client),"testnet");
      expect(await readProfileMixedWinner(f.signer,otherWallet,users[i],active)).toBeNull();
      f.adopt(validateWorkflowQaudt(await f.claim()).tx);
      expect(await read()).toBeNull();
      expect(await bonuses()).toEqual({bonuses:[],incomplete:false});
    }
    expect(f.signOnly).not.toHaveBeenCalled();
    expect(f.rawSend).not.toHaveBeenCalled();
  } finally {
    if(savedStorage) Object.defineProperty(globalThis,"localStorage",savedStorage);
    else Reflect.deleteProperty(globalThis,"localStorage");
    if(savedFlag===undefined) delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
    else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA=savedFlag;
  }
});

test.each([0,1])("place index %i history excludes fees, change and Points storage",async i=>{
  const f=await published();
  const {makeProfileReadScope}=await import("../profile-model");
  const {readWinnerClaimHistory}=await import("../profile-winner-history");
  const lock=f.locks[i];
  f.wallet(lock);
  const scope=makeProfileReadScope(f.client,f.protocolCell,ccc.Address.fromScript(lock,f.client),"testnet");
  const {tx,inputCells}=validateWorkflowQaudt(await f.claim());
  // Give the offline reader real parent transactions for every consumed cell.
  const cells=[...inputCells,f.protocolCell,f.campaignCell];
  const parent=ccc.Transaction.from({outputs:cells.map(c=>c.cellOutput),outputsData:cells.map(c=>c.outputData)});
  const point=(index:number)=>ccc.OutPoint.from({txHash:parent.hash(),index});
  tx.inputs.forEach((v,n)=>{v.previousOutput=point(n);});
  tx.cellDeps[1].outPoint=point(3);
  tx.cellDeps[2].outPoint=point(4);
  Object.assign(f.client,{
    findTransactionsPaged:async (q:{scriptType:string;script:ccc.ScriptLike;scriptSearchMode:string})=>{
      const wallet=q.scriptType==="lock";
      if(!wallet && !(q.scriptSearchMode==="exact" && f.script.eq(q.script))) return {transactions:[]};
      return {transactions:[{txHash:tx.hash(),blockNumber:100n,cells:[
        {isInput:true,cellIndex:wallet?2n:0n},{isInput:false,cellIndex:wallet?2n:0n},
        ...(wallet && i===0 ? [{isInput:false,cellIndex:3n}] : []),
      ]}]};
    },
    getTransactionNoCache:async(hash:ccc.Hex)=>({transaction:hash===tx.hash()?tx:parent,
      blockNumber:hash===tx.hash()?100n:80n,blockHash:h(90),status:"committed"}),
    getHeaderByNumberNoCache:async()=>({hash:h(90),number:100n,timestamp:f.deadline+1n}),
  });
  expect(await readWinnerClaimHistory(scope)).toEqual([expect.objectContaining({
    transactionHash:tx.hash(),campaignId:id,amountLabel:i===0?"1 tCKB + 1 Point":"1 tCKB",
  })]);
  tx.outputs[tx.outputs.length-1].capacity++;
  expect(await readWinnerClaimHistory(scope)).toEqual([]);
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

test.each([[0, 1], [1, 0]])("R142 owner sees no refundable prize before, between or after claims %i then %i", async (first, second) => {
  const f = await published();
  const read = () => readBonusRefund({ id, actor: f.actor.hash(), signer: f.signer, cell: f.campaignCell }, active);
  await expect(read()).resolves.toBeNull();
  let latest = f.review.transactionHash;
  for (const index of [first, second]) {
    f.wallet(f.locks[index]);
    await expect(read()).rejects.toThrow("Refresh campaign access");
    const { tx } = validateWorkflowQaudt(await f.claim());
    f.adopt(tx);
    latest = tx.hash();
    f.wallet(f.actor);
    await expect(read()).resolves.toBeNull();
  }
  // The zero-Point cell still holds protected storage and must remain live.
  f.lives.delete(f.point({ txHash: latest, index: 1 }));
  await expect(read()).rejects.toThrow("Points escrow changed");
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

test("R142 cannot suppress an invalid escrow on the organizer's completed campaign", async () => {
  const f = await published();
  const read = () => readBonusRefund({ id, actor: f.actor.hash(), signer: f.signer, cell: f.campaignCell }, active);
  const escrow = f.lives.get(f.point({ txHash: f.review.transactionHash, index: 1 }))!;
  escrow.outputData = units(0n);
  await expect(read()).rejects.toThrow("Escrow amount differs");
  escrow.outputData = units(1n);
  escrow.cellOutput.capacity++;
  await expect(read()).rejects.toThrow("Points escrow changed");
});
