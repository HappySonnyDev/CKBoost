import {ccc} from "@ckb-ccc/connector-react";
import binding from "@/config/reward-workflow-deployment.json";
import refundTest from "@/config/reward-workflow-refund-test.json";
import qaudtTest from "@/config/reward-workflow-qaudt-test.json";
import winnerTest from "@/config/reward-workflow-winner-test.json";
import unrankedTest from "@/config/reward-workflow-unranked-test.json";
import {ConnectedTypeID} from "ssri-ckboost/types";
import {REWARD_WORKFLOW_RELEASE as release, REWARD_WORKFLOW_OWNER, type WorkflowDeploymentCell} from "./reward-workflow-deployment";
import {assertRewardQaRuntime, REWARD_QA_PROFILE, REWARD_QA_PROTOCOL} from "./reward-qa-scope";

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

/** Verify the deployed bytes and their canonical chain location; browser storage
 * is a recovery receipt, never the authority for which code to execute. */
export async function readConfirmedRewardWorkflowCode(client:ccc.Client,guard:()=>boolean=()=>true){
  assertWorkflowBinding();workflowCurrent(guard);
  workflowCheck(client.addressPrefix==="ckt","Use the independent QA Testnet client.");
  const result=await client.getTransactionNoCache(binding.transactionHash);workflowCurrent(guard);
  workflowCheck(result?.status==="committed"&&result.blockNumber!=null&&result.blockHash&&result.transaction.hash()===binding.transactionHash,"The QA code deployment is not yet confirmed. Check again.");
  const [header,tip,live]=await Promise.all([client.getHeaderByNumberNoCache(result.blockNumber),client.getTipHeader(),client.getCellLiveNoCache(binding.codeOutPoint,true,true)]);workflowCurrent(guard);
  workflowCheck(header?.hash===result.blockHash&&tip.number>=result.blockNumber+5n,"The QA code needs six canonical confirmations.");
  const tx=result.transaction,expectedType=ccc.Script.from({codeHash:binding.codeTypeScript.codeHash,hashType:"type",args:ccc.hashCkb(ccc.bytesConcat(tx.inputs[0].toBytes(),ccc.numToBytes(0,8)))});
  workflowCheck(expectedType.eq(binding.codeTypeScript as ccc.ScriptLike)&&live?.cellOutput.eq(tx.outputs[0])&&live.outputData===tx.outputsData[0]&&live.cellOutput.type?.eq(expectedType)&&live.cellOutput.lock.eq(workflowOperatorLock())&&live.cellOutput.capacity===BigInt(binding.codeCapacityShannons)&&ccc.bytesFrom(live.outputData).length===release.code.bytes&&ccc.hashCkb(live.outputData)===release.code.dataHash,"The live QA code differs from the reviewed deployment.");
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

/** Each separate QA case has a fixed input. Spent seeds never fall back. */
export function workflowInitializationSeed(campaignType:ccc.ScriptLike){
  const runtime=assertWorkflowBinding(),type=ccc.Script.from(campaignType);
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
  const script=ccc.Script.from({codeHash:binding.codeDataHash,hashType:"data2",args:ccc.hexFrom(ccc.bytesConcat(seed,REWARD_QA_PROTOCOL,campaignHash))});
  if(campaignHash===unrankedTest.campaignTypeHash)workflowCheck(script.hash()===unrankedTest.stateTypeHash,"The pinned unranked reward pool identity changed.");
  return script;
}
