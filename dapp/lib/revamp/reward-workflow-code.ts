import {ccc} from "@ckb-ccc/connector-react";
import binding from "@/config/reward-workflow-deployment.json";
import refundTest from "@/config/reward-workflow-refund-test.json";
import qaudtTest from "@/config/reward-workflow-qaudt-test.json";
import winnerTest from "@/config/reward-workflow-winner-test.json";
import unrankedTest from "@/config/reward-workflow-unranked-test.json";
import pointsTest from "@/config/reward-workflow-points-test.json";
import recoveryTest from "@/config/reward-workflow-recovery-test.json";
import reviewerTest from "@/config/reward-workflow-reviewer-test.json";
import mixedTest from "@/config/reward-workflow-mixed-test.json";
import {CampaignData, ConnectedTypeID} from "ssri-ckboost/types";
import {TESTNET_PROTOCOL_DEPENDENCY_PINS} from "./testnet-protocol-pins";
import {REWARD_WORKFLOW_RELEASE as release, REWARD_WORKFLOW_OWNER, type WorkflowDeploymentCell} from "./reward-workflow-deployment";
import {assertRewardQaRuntime, REWARD_QA_PROFILE, REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import {decodeRewardWorkflow} from "./reward-workflow-codec";

export const WORKFLOW_CODE = binding;
export const workflowOperatorLock = () => ccc.Script.from({codeHash:"0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb",hashType:"type",args:"0x1270de01d042a23bfab1dc06375138b48ea03d006900"});
export const workflowWalletDeps = ():ccc.CellDepLike[] => [
  {outPoint:{txHash:"0xf8de3bb47d055cdf460d93a2a6e1b05f7432f9777c8c474abf4eec1d4aee5d37",index:0},depType:"depGroup"},
  {outPoint:{txHash:"0xec18bf0d857c981c3d1f4e17999b9b90c484b303378e94de1a57b0872f5d4602",index:0},depType:"code"},
];
export const workflowCheck:(ok:unknown,message:string)=>asserts ok=(ok,message)=>{if(!ok)throw Error(message);};
export const workflowCurrent = (guard:()=>boolean) => workflowCheck(guard(),"The wallet or page changed. Refresh the reward pool preview.");
export const workflowCellJson = (c:ccc.Cell):WorkflowDeploymentCell => ({outPoint:{txHash:c.outPoint.txHash,index:c.outPoint.index.toString()},cellOutput:{capacity:c.cellOutput.capacity.toString(),lock:{codeHash:c.cellOutput.lock.codeHash,hashType:c.cellOutput.lock.hashType,args:c.cellOutput.lock.args},...(c.cellOutput.type?{type:{codeHash:c.cellOutput.type.codeHash,hashType:c.cellOutput.type.hashType,args:c.cellOutput.type.args}}:{})},outputData:c.outputData});
export const sameWorkflowCell = (a:ccc.Cell|undefined,b:ccc.Cell) => Boolean(a&&a.outPoint.eq(b.outPoint)&&a.cellOutput.eq(b.cellOutput)&&a.outputData===b.outputData);

export function assertWorkflowBinding(){
  const runtime=assertRewardQaRuntime();
  workflowCheck(binding.schema==="ckboost-reward-workflow-deployment/v1"&&binding.profileHash===REWARD_QA_PROFILE&&binding.protocolTypeHash===REWARD_QA_PROTOCOL&&binding.ownerLockHash===REWARD_WORKFLOW_OWNER&&binding.codeDataHash===release.code.dataHash&&binding.codeBytes===release.code.bytes&&binding.codeOutPoint.txHash===binding.transactionHash&&ccc.numFrom(binding.codeOutPoint.index)===0n&&binding.initializationSeed.txHash===binding.transactionHash&&ccc.numFrom(binding.initializationSeed.index)===1n,"The reviewed QA code binding is unavailable.");
  return runtime;
}

// The reviewer release is an additional executable. No existing campaign can
// opt into it by editing its staff, metadata, or a browser receipt.
export function isReviewerV2Campaign(campaignType: ccc.ScriptLike): boolean {
  const type = ccc.Script.from(campaignType);
  const id = "0x8206ed74ae944757b9cef7e30929614defaebe3994bb7ba34f09413326b23970";
  const args = ccc.hexFrom(ConnectedTypeID.encode({type_id: id, connected_key: REWARD_QA_PROTOCOL}));
  // Fail closed on a different protocol/code for the reserved campaign ID.
  if (!type.args.startsWith(args.slice(0, -64)) && type.hash() !== reviewerTest.campaignTypeHash) return false;
  const runtime = assertWorkflowBinding();
  const pin = reviewerTest;
  workflowCheck(pin.schema === "ckboost-reward-workflow-reviewer-acceptance/v2" &&
    pin.protocolTypeHash === REWARD_QA_PROTOCOL && pin.profileHash === REWARD_QA_PROFILE &&
    pin.campaignTypeId === id && type.args === args && type.hashType === "type" &&
    type.codeHash === runtime.current.testnet.ckboostCampaignType?.typeHash &&
    ccc.hexFrom(type.toBytes()) === pin.campaignType && type.hash() === pin.campaignTypeHash &&
    pin.ownerLockHash === workflowUnrankedOwner().hash() &&
    pin.acceptedCampaignDataHash === "0x68eab3c585f0a2ceef70bd920922f89893644f2cdf80c88f12fcda3b34eeffd5" &&
    pin.initializationSeed.txHash === "0x5de6b0a6e3b551e875093b9eab81a0ba49370bcca706623b2e33a96a72fa7eba" &&
    pin.initializationSeed.index === 1 && pin.seedCapacityShannons === "185098853310" &&
    pin.transactionHash === "0x799560787b91aeaf58b867c4a44809033e727bdeb852a8c64accf5837dd934b5" &&
    pin.codeOutPoint.txHash === pin.transactionHash && ccc.numFrom(pin.codeOutPoint.index) === 0n &&
    pin.codeDataHash === "0x06909bd2028651548302660d2021b31aff206a37b48316f44fc4187dbdcc6cd3" &&
    pin.codeBytes === 65112 && pin.codeCapacityShannons === "6524000000000",
    "The dedicated QA reviewer campaign, seed or deployment changed.");
  return true;
}

// R142 shares executable bytes with R134, never its initialization input or permissions.
export function isMixedV2Campaign(campaignType: ccc.ScriptLike): boolean {
  const type = ccc.Script.from(campaignType);
  const id = "0xa299308e0c40311723fd5dfa797f36a66e955f8a8cd49b20fddb2a14c35ed7cb";
  const args = ccc.hexFrom(ConnectedTypeID.encode({type_id: id, connected_key: REWARD_QA_PROTOCOL}));
  if (!type.args.startsWith(args.slice(0, -64)) && type.hash() !== mixedTest.campaignTypeHash) return false;
  const runtime = assertWorkflowBinding();
  const pin = mixedTest;
  workflowCheck(pin.schema === "ckboost-reward-workflow-mixed-acceptance/v2" && pin.purpose === "mixed-awards-r142" &&
    pin.protocolTypeHash === REWARD_QA_PROTOCOL && pin.profileHash === REWARD_QA_PROFILE &&
    pin.campaignTypeId === id && type.args === args && type.hashType === "type" &&
    type.codeHash === runtime.current.testnet.ckboostCampaignType?.typeHash &&
    ccc.hexFrom(type.toBytes()) === pin.campaignType && type.hash() === pin.campaignTypeHash &&
    pin.ownerLockHash === workflowUnrankedOwner().hash() &&
    pin.campaignDataHash === "0x0450aee8f5d65687653c912168d8350290f64e11943cce37774366a985447b89" &&
    pin.initializationSeed.txHash === "0xa56ad427335d719952947c137008e4ee9fdee558568129f3026eefa0d5c19091" &&
    pin.initializationSeed.index === 1 && pin.seedCapacityShannons === "65498722750" &&
    isReviewerV2Campaign(ccc.Script.fromBytes(reviewerTest.campaignType)) &&
    pin.codeDataHash === reviewerTest.codeDataHash && ccc.OutPoint.from(pin.codeOutPoint).eq(reviewerTest.codeOutPoint),
    "The dedicated QA mixed campaign, seed or deployment changed.");
  return true;
}

export function mixedV2PointsScript() {
  const code = assertWorkflowBinding().current.testnet.ckboostPointsUdt;
  const pin = TESTNET_PROTOCOL_DEPENDENCY_PINS.find(p => p.name === "ckboostPointsUdt");
  workflowCheck(pin && code?.isTypeId === true && code.contractName === pin.name && code.typeHash === pin.codeHash &&
    code.dataHash === pin.dataHash && code.contractSize === pin.dataBytes &&
    code.transactionHash === pin.outPoint.txHash && ccc.numFrom(code.index) === BigInt(pin.outPoint.index),
    "The QA mixed pool requires the reviewed Points code.");
  return ccc.Script.from({codeHash: pin.codeHash, hashType: "type", args: REWARD_QA_PROTOCOL});
}

function isWorkflowV2(campaignType: ccc.ScriptLike) {
  return isReviewerV2Campaign(campaignType) || isMixedV2Campaign(campaignType);
}

export function workflowCodeOutPoint(campaignType: ccc.ScriptLike) {
  return isWorkflowV2(campaignType) ? reviewerTest.codeOutPoint : binding.codeOutPoint;
}

/** Verify the deployed bytes and their canonical chain location; browser storage
 * is a recovery receipt, never the authority for which code to execute. */
export async function readConfirmedRewardWorkflowCode(client:ccc.Client,guard:()=>boolean=()=>true,campaignType?:ccc.ScriptLike){
  const runtime = assertWorkflowBinding();workflowCurrent(guard);
  workflowCheck(client.addressPrefix==="ckt","Use the independent QA Testnet client.");
  const v2 = campaignType !== undefined && isWorkflowV2(campaignType);
  const pin = v2 ? reviewerTest : binding;
  if (v2) {
    workflowCheck(client.url?.replace(/\/$/, "") === runtime.rpcUrl.replace(/\/$/, ""),
      "Use the independent QA Testnet RPC for the reviewer release.");
    const genesis = await client.getHeaderByNumberNoCache(0);
    workflowCurrent(guard);
    workflowCheck(genesis?.hash === "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606",
      "The reviewer release requires the QA Testnet genesis.");
  }
  const result=await client.getTransactionNoCache(pin.transactionHash);workflowCurrent(guard);
  workflowCheck(result?.status==="committed"&&result.blockNumber!=null&&result.blockHash&&result.transaction.hash()===pin.transactionHash,"The QA code deployment is not yet confirmed. Check again.");
  const [header,tip,live]=await Promise.all([client.getHeaderByNumberNoCache(result.blockNumber),client.getTipHeader(),client.getCellLiveNoCache(pin.codeOutPoint,true,true)]);workflowCurrent(guard);
  workflowCheck(header?.hash===result.blockHash&&tip.number>=result.blockNumber+5n,"The QA code needs six canonical confirmations.");
  const tx=result.transaction,expectedType=ccc.Script.from({codeHash:pin.codeTypeScript.codeHash,hashType:"type",args:ccc.hashCkb(ccc.bytesConcat(tx.inputs[0].toBytes(),ccc.numToBytes(0,8)))});
  workflowCheck(expectedType.eq(pin.codeTypeScript as ccc.ScriptLike) && live?.cellOutput.eq(tx.outputs[0]) &&
    (!v2 || live.outPoint.eq(pin.codeOutPoint)) && live.outputData === tx.outputsData[0] &&
    live.cellOutput.type?.eq(expectedType) && live.cellOutput.lock.eq(workflowOperatorLock()) &&
    live.cellOutput.capacity === BigInt(pin.codeCapacityShannons) && ccc.bytesFrom(live.outputData).length === pin.codeBytes &&
    ccc.hashCkb(live.outputData) === pin.codeDataHash, "The live QA code differs from the reviewed deployment.");
  return {cell:live,confirmations:Number(tip.number-result.blockNumber+1n)};
}

export function workflowUnrankedOwner(){
  const owner=ccc.Script.fromBytes(unrankedTest.ownerScript);
  workflowCheck(ccc.hexFrom(owner.toBytes())===unrankedTest.ownerScript&&owner.hash()===unrankedTest.ownerLockHash&&
    owner.hash()==="0xfe1b4fb7a8166ec88a374f8ce32ee841251d993e294c1769b8742f2916292335"&&
    owner.codeHash===workflowOperatorLock().codeHash&&owner.hashType==="type"&&/^0x12[0-9a-f]{40}00$/.test(owner.args),
  "The dedicated QA organizer lock changed.");
  return owner;
}

const organizerSeedPins = [
  { config: pointsTest, label: "Points",
    id: "0x0c96d00224d5a9a0c46ae923707544a3fc6dd42a0eb37b705f45ed0a59b79ac1",
    txHash: "0xd334a8fbbfc33c98b83516c8408a0b0478c393c63aaa1e26188116e8bf6638d5", index: 1n },
  { config: recoveryTest, label: "recovery",
    id: "0x736b88cee8fb1edf3c70d32720ff1a0d78ee466a8cbd05f76d1d78c014434cdd",
    txHash: "0x48c7be5fad17811b6b7f2484dca250af1e0b585ad1663a6c17c961b67f84d5ef", index: 2n },
];

/** Each separate QA case has a fixed input. Spent seeds never fall back. */
export function workflowInitializationSeed(campaignType:ccc.ScriptLike){
  const runtime=assertWorkflowBinding(),type=ccc.Script.from(campaignType);
  if (isReviewerV2Campaign(type)) return reviewerTest.initializationSeed;
  if (isMixedV2Campaign(type)) return mixedTest.initializationSeed;
  for (const {config,id,txHash,index,label} of organizerSeedPins) {
    const args=ccc.hexFrom(ConnectedTypeID.encode({type_id:id,connected_key:REWARD_QA_PROTOCOL}));
    if(!type.args.startsWith(args.slice(0,-64))&&type.hash()!==config.campaignTypeHash)continue;
    const seed=ccc.OutPoint.from(config.initializationSeed);
    workflowCheck(config.campaignTypeId===id&&type.args===args&&type.hashType==="type"&&
      type.codeHash===runtime.current.testnet.ckboostCampaignType?.typeHash&&type.hash()===config.campaignTypeHash&&
      config.ownerLockHash===workflowUnrankedOwner().hash()&&config.profileHash===REWARD_QA_PROFILE&&
      config.protocolTypeHash===REWARD_QA_PROTOCOL&&config.codeDataHash===binding.codeDataHash&&
      seed.txHash===txHash&&seed.index===index&&
      organizerSeedPins.every(other=>other.config===config||!seed.eq(other.config.initializationSeed))&&
      [binding.initializationSeed,binding.codeOutPoint,refundTest.initializationSeed,qaudtTest.initializationSeed,
        winnerTest.initializationSeed,unrankedTest.initializationSeed,reviewerTest.initializationSeed,
        reviewerTest.codeOutPoint,mixedTest.initializationSeed,mixedTest.codeOutPoint].every(other=>!seed.eq(other)),
    `The dedicated QA ${label} campaign or seed changed.`);
    return config.initializationSeed;
  }
  const id="0xa8fc05983197b3a48a0cee3faa4dca28c22d329f161a20a798d1479faa9be39a";
  const args=ccc.hexFrom(ConnectedTypeID.encode({type_id:id,connected_key:REWARD_QA_PROTOCOL}));
  if(type.args===args||type.hash()===unrankedTest.campaignTypeHash){
    const seed=ccc.OutPoint.from(unrankedTest.initializationSeed);
    workflowCheck(unrankedTest.schema==="ckboost-reward-workflow-unranked-acceptance/v1"&&unrankedTest.purpose==="unranked-bonus-2026-12-16"&&
      unrankedTest.profileHash===REWARD_QA_PROFILE&&unrankedTest.protocolTypeHash===REWARD_QA_PROTOCOL&&unrankedTest.codeDataHash===binding.codeDataHash&&
      unrankedTest.campaignTypeId===id&&type.args===args&&type.hashType==="type"&&type.codeHash===runtime.current.testnet.ckboostCampaignType?.typeHash&&
      ccc.hexFrom(type.toBytes())===unrankedTest.campaignType&&type.hash()===unrankedTest.campaignTypeHash&&
      seed.txHash==="0xefac17db2b1e8cefcedfe8c50c94b63e8850160b131725092c5c61fdc4c44891"&&seed.index===2n&&
      [binding.initializationSeed,binding.codeOutPoint,refundTest.initializationSeed,qaudtTest.initializationSeed,winnerTest.initializationSeed].every(other=>!seed.eq(other)),
    "The dedicated QA unranked campaign or seed changed.");
    workflowUnrankedOwner();
    return unrankedTest.initializationSeed;
  }
  if(type.hash()===winnerTest.campaignTypeHash){
    const exact=ccc.Script.fromBytes(winnerTest.campaignType);
    workflowCheck(winnerTest.schema==="ckboost-reward-workflow-winner-acceptance/v1"&&winnerTest.purpose==="qaudt-winners-2026-12-10"&&winnerTest.profileHash===REWARD_QA_PROFILE&&winnerTest.protocolTypeHash===REWARD_QA_PROTOCOL&&winnerTest.codeDataHash===binding.codeDataHash&&winnerTest.ownerLockHash===REWARD_WORKFLOW_OWNER&&winnerTest.campaignTypeId==="0xff295d5a660349f418520e155912226932d7d7da7e7b8950e49815557e2c4dd4"&&exact.eq(type)&&exact.hash()===winnerTest.campaignTypeHash&&exact.hashType==="type"&&exact.codeHash===runtime.current.testnet.ckboostCampaignType?.typeHash&&exact.args===ccc.hexFrom(ConnectedTypeID.encode({type_id:winnerTest.campaignTypeId,connected_key:REWARD_QA_PROTOCOL}))&&[binding.initializationSeed,binding.codeOutPoint,refundTest.initializationSeed,qaudtTest.initializationSeed].every(seed=>!ccc.OutPoint.from(winnerTest.initializationSeed).eq(seed)),"The separately reviewed QAUDT winner-test binding changed.");
    return winnerTest.initializationSeed;
  }
  if(type.hash()===qaudtTest.campaignTypeHash){
    const exact=ccc.Script.fromBytes(qaudtTest.campaignType);
    workflowCheck(qaudtTest.schema==="ckboost-reward-workflow-qaudt-acceptance/v1"&&qaudtTest.purpose==="qaudt-unused-refund-2026-12-10"&&qaudtTest.profileHash===REWARD_QA_PROFILE&&qaudtTest.protocolTypeHash===REWARD_QA_PROTOCOL&&qaudtTest.codeDataHash===binding.codeDataHash&&qaudtTest.ownerLockHash===REWARD_WORKFLOW_OWNER&&qaudtTest.campaignTypeId==="0x5d1df7ea1503eb78ab20495301080c0813318b7a7bcb40ff04f53dff6e014c2b"&&exact.eq(type)&&exact.hash()===qaudtTest.campaignTypeHash&&exact.hashType==="type"&&exact.codeHash===runtime.current.testnet.ckboostCampaignType?.typeHash&&exact.args===ccc.hexFrom(ConnectedTypeID.encode({type_id:qaudtTest.campaignTypeId,connected_key:REWARD_QA_PROTOCOL}))&&!ccc.OutPoint.from(qaudtTest.initializationSeed).eq(binding.initializationSeed)&&!ccc.OutPoint.from(qaudtTest.initializationSeed).eq(refundTest.initializationSeed),"The separately reviewed QAUDT test binding changed.");
    return qaudtTest.initializationSeed;
  }
  if(type.hash()!==refundTest.campaignTypeHash)return binding.initializationSeed;
  const exact=ccc.Script.fromBytes(refundTest.campaignType);
  workflowCheck(refundTest.schema==="ckboost-reward-workflow-refund-acceptance/v1"&&refundTest.purpose==="native-unused-refund-2026-12-07"&&refundTest.profileHash===REWARD_QA_PROFILE&&refundTest.protocolTypeHash===REWARD_QA_PROTOCOL&&refundTest.codeDataHash===binding.codeDataHash&&refundTest.ownerLockHash===REWARD_WORKFLOW_OWNER&&refundTest.campaignTypeId==="0x13ae74f60d1590eec6c026d8ac10fd249a91e15031ff7db74dacd3143c601fea"&&exact.eq(type)&&exact.hash()===refundTest.campaignTypeHash&&exact.hashType==="type"&&exact.codeHash===runtime.current.testnet.ckboostCampaignType?.typeHash&&exact.args===ccc.hexFrom(ConnectedTypeID.encode({type_id:refundTest.campaignTypeId,connected_key:REWARD_QA_PROTOCOL}))&&!ccc.OutPoint.from(refundTest.initializationSeed).eq(binding.initializationSeed)&&!ccc.OutPoint.from(refundTest.initializationSeed).eq(binding.codeOutPoint),"The separately reviewed QA refund-test binding changed.");
  return refundTest.initializationSeed;
}
export function rewardWorkflowPoolScript(campaignType:ccc.ScriptLike){
  const input=ccc.CellInput.from({previousOutput:workflowInitializationSeed(campaignType),since:0});
  const seed=ccc.hashCkb(ccc.bytesConcat(input.toBytes(),ccc.numToBytes(0,8)));
  const campaignHash=ccc.Script.from(campaignType).hash();
  const v2 = isReviewerV2Campaign(campaignType) ? reviewerTest : isMixedV2Campaign(campaignType) ? mixedTest : undefined;
  const codeHash = v2 ? v2.codeDataHash : binding.codeDataHash;
  const script=ccc.Script.from({codeHash,hashType:"data2",args:ccc.hexFrom(ccc.bytesConcat(seed,REWARD_QA_PROTOCOL,campaignHash))});
  if (v2) workflowCheck(script.hash() === v2.stateTypeHash, "The pinned reviewer pool identity changed.");
  if(campaignHash===unrankedTest.campaignTypeHash)workflowCheck(script.hash()===unrankedTest.stateTypeHash,"The pinned unranked reward pool identity changed.");
  for(const {config,label} of organizerSeedPins){
    if(campaignHash===config.campaignTypeHash)workflowCheck(script.hash()===config.stateTypeHash,`The pinned ${label} reward pool identity changed.`);
  }
  return script;
}

// The two R142 submitters are not reviewers. A rank binds both a user type ID
// and its recipient lock. Neither a name nor the current wallet is sufficient.
const mixedWinners = [
  {user: "0xd6ea96930252bb6b8df227848fae5a243812d18fcaa2bd182e2f580effb54e17",
    lock: "0xa8f9f2571e2e5880225907b2ea1b03a2a74d062f10c3922f768d6a2c92ee6f38", points: 1n},
  {user: "0x1ebb0f39fe72115ae97077300f5d03d71b11661fcd11cf62cfc0189df0ebb3d6",
    lock: "0x3cbd9e0faea4ee297be2cf5290196ca2526fd9eeea812cd495246d757bb3cb5e", points: 0n},
];

export function isMixedApprovalPair(users: readonly string[]) {
  return users.length === mixedWinners.length && mixedWinners.every(winner => users.includes(winner.user));
}

export function assertMixedV2Campaign(campaign: ccc.Cell) {
  const {type, lock} = campaign.cellOutput;
  workflowCheck(type && isMixedV2Campaign(type) && lock.hashType === "type" &&
    lock.codeHash === assertWorkflowBinding().current.testnet.ckboostProtocolLock?.typeHash &&
    lock.args === ccc.hexFrom(ConnectedTypeID.encode({type_id: mixedTest.ownerLockHash, connected_key: REWARD_QA_PROTOCOL})),
    "The QA mixed campaign or owner changed.");
  const data = CampaignData.decode(campaign.outputData);
  workflowCheck(data.quests.length === 1 && ccc.hexFrom(CampaignData.encode(data)) === campaign.outputData,
    "The QA mixed campaign quest or encoding changed.");
  const quest = data.quests[0];
  const accepted = quest.accepted_submission_user_type_ids.map(user => ccc.hexFrom(user));
  // Mirror the campaign approveCompletion contract. All other fields,
  // including the empty reviewer list and the two deadlines, are immutable.
  const original = CampaignData.encode({...data, participants_count: 0, total_completions: 0,
    quests: [{...quest, completion_count: 0, accepted_submission_user_type_ids: []}]});
  workflowCheck(ccc.hashCkb(original) === mixedTest.campaignDataHash &&
    accepted.length === Number(data.participants_count) &&
    campaign.cellOutput.capacity === 84700000000n + BigInt(accepted.length) * 3200000000n &&
    accepted.length === Number(quest.completion_count) && accepted.length === Number(data.total_completions) &&
    accepted.length === new Set(accepted).size && accepted.every(id => mixedWinners.some(winner => winner.user === id)),
    "Only the reviewed QA mixed campaign and its two designated approvals are supported.");
  if (!accepted.length) {
    workflowCheck(campaign.outPoint.eq({txHash: mixedTest.initializationSeed.txHash, index: 0}),
      "The original QA mixed campaign cell is required.");
  }
  return accepted;
}

export function assertMixedV2Pool(pool: ccc.Cell, campaign: ccc.Cell) {
  const accepted = assertMixedV2Campaign(campaign);
  const script = rewardWorkflowPoolScript(campaign.cellOutput.type!);
  const state = decodeRewardWorkflow(pool.outputData);
  workflowCheck(pool.cellOutput.lock.eq(script) && pool.cellOutput.type?.eq(script) &&
    state.owner === mixedTest.ownerLockHash && !state.reviewers.length && state.assets.length === 2 &&
    state.assets[1] === ccc.hexFrom(mixedV2PointsScript().toBytes()) &&
    state.quotas.length === 1 && state.quotas[0].quest === 1 && (!state.revision || accepted.length === 2),
    "The dedicated mixed pool requires its original owner, no reviewers, one quest and CKB plus Points.");
  const [native, points] = state.quotas[0].balances;
  const storage = ccc.CellOutput.from({lock: script, type: script}, pool.outputData).capacity;
  workflowCheck(pool.cellOutput.capacity === storage + native, "The QA mixed pool storage or native balance changed.");
  if (!state.concluded) {
    workflowCheck(state.revision <= 2n && native === (state.revision ? 200000000n : 0n) &&
      points === (state.revision === 2n ? 1n : 0n), "Expected 2 tCKB followed by 1 Point for the QA mixed pool.");
  } else {
    const remaining = state.awards.filter(a => !a.claimed);
    workflowCheck(state.awards.length === 2 && state.revision === BigInt(5 - remaining.length) &&
      native === BigInt(remaining.length) * 100000000n && points === (remaining.some(a => a.rank === 1) ? 1n : 0n) &&
      state.awards.every(award => {
        const winner = mixedWinners[award.rank - 1];
        return winner && award.user === winner.user && ccc.Script.fromBytes(award.lock).hash() === winner.lock &&
          award.mainnetCkb === 0n && award.amounts[0] === 100000000n && award.amounts[1] === winner.points;
      }), "The mixed award recipients, placement, amounts or claim history changed.");
  }
}

export function readReviewerV2Pool(client: ccc.Client, campaign: ccc.Cell, guard: () => boolean = () => true) {
  return readV2Pool(client, campaign, guard, false);
}
export function readMixedV2Pool(client: ccc.Client, campaign: ccc.Cell, guard: () => boolean = () => true) {
  return readV2Pool(client, campaign, guard, true);
}

/** Before initialization and every later read, rule out any other seed or
 * executable for this campaign. Only a complete empty scan permits creation. */
async function readV2Pool(client: ccc.Client, campaign: ccc.Cell, guard: () => boolean, mixed: boolean): Promise<ccc.Cell | undefined> {
  workflowCurrent(guard);
  const type = campaign.cellOutput.type;
  const runtime = assertWorkflowBinding();
  workflowCheck(client.addressPrefix === "ckt" && client.url?.replace(/\/$/, "") === runtime.rpcUrl.replace(/\/$/, "") &&
    type && (mixed ? isMixedV2Campaign(type) : isReviewerV2Campaign(type)), "Use the dedicated QA reviewer campaign on Testnet.");
  if (mixed) assertMixedV2Campaign(campaign);
  const owner = workflowUnrankedOwner().hash();
  const lock = campaign.cellOutput.lock;
  workflowCheck(lock.codeHash === runtime.current.testnet.ckboostProtocolLock?.typeHash && lock.hashType === "type" &&
    lock.args === ccc.hexFrom(ConnectedTypeID.encode({type_id: owner, connected_key: REWARD_QA_PROTOCOL})),
    "The QA reviewer campaign owner changed.");
  const expected = rewardWorkflowPoolScript(type);
  const suffix = expected.args.slice(66); // Skip the 32-byte initialization seed.
  const seen = new Set<string>();
  let pool: ccc.Cell | undefined;
  for (const codeHash of [expected.codeHash, binding.codeDataHash]) {
    const query = {script: {codeHash, hashType: expected.hashType, args: "0x"},
      scriptType: "type", scriptSearchMode: "prefix", withData: true} as const;
    let cursor: string | undefined;
    for (let page = 0; ; page++) {
      workflowCheck(page < 8, "The reviewer pool scan exceeded its limit.");
      const result = await client.findCellsPagedNoCache(query, "asc", 64, cursor);
      workflowCurrent(guard);
      workflowCheck(result.cells.length <= 64, "The reviewer pool index returned an invalid page.");
      for (const row of result.cells) {
        const script = row.cellOutput.type;
        const key = ccc.hexFrom(row.outPoint.toBytes());
        workflowCheck(!seen.has(key) && script && script.codeHash === codeHash && script.hashType === expected.hashType &&
          script.args.length === expected.args.length, "Unexpected or repeated QA reviewer pool index result.");
        seen.add(key);
        if (script.args.slice(66) !== suffix) continue;
        workflowCheck(!pool && script.eq(expected) && row.cellOutput.lock.eq(expected),
          "The QA reviewer campaign has another pool, seed or code version.");
        const live = await client.getCellLiveNoCache(row.outPoint, true, true);
        workflowCurrent(guard);
        workflowCheck(live && sameWorkflowCell(live, row), "The QA reviewer pool changed or was spent.");
        if (mixed) {
          assertMixedV2Pool(live, campaign);
          pool = live;
          continue;
        }
        const state = decodeRewardWorkflow(live.outputData);
        workflowCheck(state.owner === owner && state.assets.length === 1 && state.quotas.length === 1 &&
          state.quotas[0].quest === 1 && state.quotas[0].balances[0] === 0n && !state.reviewers.length &&
          !state.awards.length && state.revision === (state.concluded ? 1n : 0n) && live.cellOutput.capacity === 34900000000n,
          "The QA reviewer pool differs from its reviewed empty state.");
        pool = live;
      }
      if (result.cells.length < 64) break;
      workflowCheck(result.lastCursor && result.lastCursor !== cursor, "The reviewer pool scan was incomplete.");
      cursor = result.lastCursor;
    }
  }
  return pool;
}
