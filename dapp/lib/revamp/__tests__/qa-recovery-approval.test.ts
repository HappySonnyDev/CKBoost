/**
 * @jest-environment jsdom
 * @jest-environment-options {"url":"https://ckboost-revamp-qa.netlify.app/revamp/admin/campaigns"}
 */
import {ccc} from "@ckb-ccc/connector-react";
import {CampaignData, ConnectedTypeID, ProtocolData} from "ssri-ckboost/types";
import {qaApprovalFixture} from "./qa-approval-fixtures";
import {makeAdminCampaignApprovalPlan, type PendingAdminCampaignApproval} from "../admin-campaigns-approval";
import {assertQaApprovalBody, isFailedQaAttempt, qaDecision, readDecisionCells, verifyFailedAttempt} from "../qa-approval-compat";

jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
let mockRuntime: ReturnType<typeof qaApprovalFixture>["runtime"];
const id="0x736b88cee8fb1edf3c70d32720ff1a0d78ee466a8cbd05f76d1d78c014434cdd";
const failed="0x94f863434dd5d05bef675c574d3c947e6b9368716568433a7f75970d17e86a1a";

// Reproduce both public cell data hashes offline, without wallet or RPC access.
function fixture(){
  const f=qaApprovalFixture();
  mockRuntime=f.runtime;
  const {protocolCell,actorCell,registry,campaignCell,client}=f;
  const protocol=f.approved;
  protocol.campaigns_approved.push("0x6cd8be1821a7d2467aa40b682ca7893dd141eb3bac4d79040e70a0c1f74f770b");
  protocol.protocol_config.admin_lock_hash_vec.push(
    "0x27b20519661fd3eb61287c49dddc3b0987ee2887a31a3d7b6b8a062ab243f31c",
    "0x02c93173368ec56f72ec023f63148461b80e7698eddd62cbd9dbe31a13f2b330",
    "0xd0afa7ca4728b969c349e244c78f5b6b40a403f2bcfc3cec882bab78e5602853");
  protocol.last_updated=1797909407n;
  protocolCell.outPoint.txHash="0x35a3cd7d593cf8a10ad6fbd49f90b7b07be4603d3b095cf2b2607917381af5c3";
  protocolCell.cellOutput.capacity=157200000000n;
  protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(protocol));
  registry.outPoint.txHash="0xb33a8d2a4c6fe74777b50c11ff41c949b02084464d54129308f6a983758d50c7";
  actorCell.outPoint.txHash="0xb0f3947f9b121c69b7e99e5ee5715924b4610b6597c16680ca56f6463f70c495";
  actorCell.cellOutput.capacity=9945540818n;
  const scope={...f.scope,protocolCell,protocol};
  const owner="0xfe1b4fb7a8166ec88a374f8ce32ee841251d993e294c1769b8742f2916292335";
  const linked=(type_id:ccc.Hex)=>ccc.hexFrom(ConnectedTypeID.encode({type_id,connected_key:scope.protocolHash}));
  campaignCell.outPoint.txHash="0x48c7be5fad17811b6b7f2484dca250af1e0b585ad1663a6c17c961b67f84d5ef";
  campaignCell.cellOutput.type!.args=linked(id);
  campaignCell.cellOutput.lock.args=linked(owner);
  campaignCell.cellOutput.capacity=139300000000n;
  const asset={points_amount:0,ckb_amount:0,nft_assets:[],udt_assets:[]};
  campaignCell.outputData=ccc.hexFrom(CampaignData.encode({
    endorser_lock_hash:owner,staff_lock_hash_vec:[],created_at:1798105437,starting_time:1798105380,ending_time:1798108080,
    rules:["Reserved for designated independent QA test accounts only."],status:0,participants_count:0,total_completions:0,
    metadata:{title:"CKBoost QA · Pool recovery 1224",short_description:"Internal QA only. Test reward claims and storage recovery.",
      long_description:"nevent1qqs9pwyw94dh4eldg28y7d0j8ya7uwetzqc0f4nt09ufv2fe8f29dgcu7wgy6",
      total_rewards:asset,verification_requirements:[0],last_updated:1798105437,categories:["Education"],difficulty:1,image_url:""},
    quests:[
      ["Claim both rewards","Name both rewards for this test.","nevent1qqsdy9t899lumzapegjn00yrpu2uxvne68kyynhsmrdepee9lmnck6c8krwuq"],
      ["Leave the test CKB unclaimed","Identify the reward reserved for forced recovery.","nevent1qqsqxfxjtqddket5slc5ygk7ykv46vg3rhszzcsqgul664xc4xljn4qgg39r0"],
    ].map(([title,short_description,long_description],i)=>({quest_id:i+1,
      metadata:{title,short_description,long_description,requirements:"",difficulty:1,time_estimate:0},
      rewards_on_completion:[{...asset,ckb_amount:10000000000n}],accepted_submission_user_type_ids:[],
      completion_deadline:1798108080,status:0,sub_tasks:[],points:1,completion_count:0})),
  }));
  const plan=makeAdminCampaignApprovalPlan(scope,{id,cell:campaignCell,data:CampaignData.decode(campaignCell.outputData)},1798106000000);
  const tx=ccc.Transaction.from({
    inputs:[protocolCell,actorCell].map(cell=>({previousOutput:cell.outPoint})),
    cellDeps:[{outPoint:campaignCell.outPoint,depType:"code"}],
    outputs:[{...protocolCell.cellOutput,capacity:160400000000n},{capacity:actorCell.cellOutput.capacity-3200000000n-45000n,lock:f.lock}],
    outputsData:[ccc.hexFrom(ProtocolData.encode(plan.updated)),"0x"],
  });
  const receipt:PendingAdminCampaignApproval={schema:"ckboost-admin-campaign-approval/v1",network:"testnet",
    protocolHash:scope.protocolHash,campaignId:id,actorLockHash:scope.lockHash,transactionHash:failed};
  f.live.mockImplementation(async point=>[registry,actorCell,protocolCell,campaignCell].find(c=>c.outPoint.eq(point)));
  const status=jest.fn().mockResolvedValue(undefined);
  client.getTransactionNoCache=status;
  return {scope,plan,receipt,status,tx,actorCell,campaignCell,registry:registry.outPoint};
}

it("binds the recovery approval to the Testnet head, campaign, registry and single plain Admin input",async()=>{
  const {scope,plan,tx,actorCell,campaignCell,registry}=fixture();
  expect(plan.protocolDataHash).toBe("0x4eab2f605fee28060ba5cf8743d74cdb27b97c82bcd46ec9dd7954d6bebb7acd");
  expect(plan.campaignDataHash).toBe("0x538a99b4bd3bb2082fdf96275024e5d3471f4a53176fe421c683624f0783b0fa");
  expect(qaDecision(scope,id)).toBe(true);
  expect(await readDecisionCells(scope,registry,id)).toBe(actorCell);
  const check=()=>assertQaApprovalBody(tx,scope,registry,campaignCell.outPoint,plan);
  expect(check).not.toThrow();
  tx.addCellDeps({outPoint:registry,depType:"code"});
  expect(check).toThrow();
  actorCell.cellOutput.capacity--;
  await expect(readDecisionCells(scope,registry,id)).rejects.toThrow();
});

it("allows only the diagnosed failure to be archived while the original cells are still live",async()=>{
  const {scope,plan,receipt,status,registry,campaignCell}=fixture();
  expect(isFailedQaAttempt(receipt)).toBe(true);
  const verify=()=>verifyFailedAttempt(scope,plan,receipt,registry);
  await expect(verify()).resolves.toBeUndefined();
  expect(status).toHaveBeenCalledWith(failed);
  for(const state of ["pending","proposed","committed"]){
    status.mockResolvedValueOnce({status:state});
    await expect(verify()).rejects.toThrow();
  }
  campaignCell.outputData="0x";
  await expect(verify()).rejects.toThrow();
});

it("keeps every other receipt and never enables a mainnet decision",async()=>{
  const {scope,plan,receipt,registry}=fixture();
  const mainnet={...scope,network:"mainnet" as const};
  expect(qaDecision(mainnet,id)).toBe(false);
  await expect(readDecisionCells(mainnet,registry,id)).rejects.toThrow();
  await expect(verifyFailedAttempt(mainnet,plan,receipt,registry)).rejects.toThrow();
  for(const patch of [{network:"mainnet"},{protocolHash:id},{campaignId:registry.txHash},
    {actorLockHash:id},{transactionHash:registry.txHash}] as const){
    const other={...receipt,...patch};
    expect(isFailedQaAttempt(other)).toBe(false);
    await expect(verifyFailedAttempt(scope,plan,other,registry)).rejects.toThrow();
  }
});
