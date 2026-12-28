import {ccc} from "@ckb-ccc/connector-react";
import unrankedTest from "@/config/reward-workflow-unranked-test.json";
import reviewerTest from "@/config/reward-workflow-reviewer-test.json";
import mixedTest from "@/config/reward-workflow-mixed-test.json";
import pointsTest from "@/config/reward-workflow-points-test.json";
import recoveryTest from "@/config/reward-workflow-recovery-test.json";
import {CampaignData,ProtocolData} from "ssri-ckboost/types";
import {readCreationAuthorization,type CreationAuthorizationSnapshot} from "./creation-authorization";
import {verifyCampaignOwnership} from "./campaign-permissions";
import {assertRewardQaScope,REWARD_QA_PROFILE,REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import {decodeRewardWorkflow,encodeRewardWorkflow,type WorkflowState} from "./reward-workflow-codec";
import {REWARD_WORKFLOW_OWNER,type WorkflowDeploymentCell,type WorkflowDeploymentStorage} from "./reward-workflow-deployment";
import {isReviewerV2Campaign,readReviewerV2Pool,workflowCodeOutPoint,WORKFLOW_CODE,assertWorkflowBinding,readConfirmedRewardWorkflowCode,rewardWorkflowPoolScript,sameWorkflowCell,workflowCellJson,workflowCheck as check,workflowCurrent as current,workflowOperatorLock,workflowUnrankedOwner,workflowWalletDeps,workflowInitializationSeed} from "./reward-workflow-code";
import {registerPendingTransaction} from "@/lib/pending-transactions";
import {assertMixedV2Campaign,isMixedV2Campaign,mixedV2PointsScript,readMixedV2Pool} from "./reward-workflow-code";

const FEE=100_000n;
export interface WorkflowInitializationPrepared {
  schema:"ckboost-workflow-initialize-prepared/v1";
  profileHash:string;campaignTypeId:string;campaignTitle:string;ownerLockHash:string;
  transactionHash:ccc.Hex;transactionHex:ccc.Hex;stateTypeHash:ccc.Hex;
  protocol:WorkflowDeploymentCell;campaign:WorkflowDeploymentCell;seed:WorkflowDeploymentCell;
  storageShannons:string;feeShannons:string;
}
export interface WorkflowInitializationReceipt extends Omit<WorkflowInitializationPrepared,"schema"> {
  schema:"ckboost-workflow-initialize-receipt/v1";phase:"signed"|"broadcast-attempted";
}
type Review=WorkflowInitializationPrepared|WorkflowInitializationReceipt;
type Guard=()=>boolean;
const organizerCases={unranked:unrankedTest,points:pointsTest,recovery:recoveryTest,reviewer:reviewerTest,mixed:mixedTest};
type OrganizerMode=keyof typeof organizerCases;
type Mode="operator"|OrganizerMode;

function initializationLock(id:string,mode:Mode){
  check((id===mixedTest.campaignTypeId)===(mode==="mixed"),"Use the dedicated QA mixed initialization for its own campaign only.");
  if(mode==="mixed")check(typeof window==="undefined"||window.location.origin==="http://localhost:9014","The mixed acceptance test is local only.");
  check((id===reviewerTest.campaignTypeId)===(mode==="reviewer"),"Use the dedicated QA reviewer initialization for its own campaign only.");
  if(mode==="reviewer")check(typeof window==="undefined"||window.location.origin==="http://localhost:9014","The reviewer acceptance test is local only.");
  check((id===pointsTest.campaignTypeId)===(mode==="points"),"Use the dedicated QA Points initialization for its own campaign only.");
  check((id===recoveryTest.campaignTypeId)===(mode==="recovery"),"Use the dedicated QA recovery initialization for its own campaign only.");
  check((id===unrankedTest.campaignTypeId)===(mode==="unranked"),"Use the dedicated QA unranked initialization for its own campaign only.");
  if(mode==="operator")return workflowOperatorLock();
  check(typeof window==="undefined"||["localhost","127.0.0.1"].includes(window.location.hostname),"The organizer acceptance test is local only.");
  return workflowUnrankedOwner();
}

export function workflowCampaignFacts(protocol:ccc.Cell,campaign:ccc.Cell,id:string){
  const runtime=assertWorkflowBinding(),data=ProtocolData.decode(protocol.outputData),campaignData=CampaignData.decode(campaign.outputData);
  check(protocol.cellOutput.type?.eq(runtime.protocol.typeScript)&&protocol.cellOutput.lock.eq(runtime.sources.protocolManifest.protocolLockScript as ccc.ScriptLike)&&ccc.hexFrom(ProtocolData.encode(data))===protocol.outputData&&ccc.hexFrom(CampaignData.encode(campaignData))===campaign.outputData,"The reviewed QA campaign or Protocol encoding changed.");
  const codes=data.protocol_config.script_code_hashes;
  for(const [name,hash]of [["ckboostProtocolType",codes.ckb_boost_protocol_type_code_hash],["ckboostProtocolLock",codes.ckb_boost_protocol_lock_code_hash],["ckboostCampaignType",codes.ckb_boost_campaign_type_code_hash],["ckboostUserType",codes.ckb_boost_user_type_code_hash]]as const){
    check(runtime.current.testnet[name]?.typeHash.toLowerCase()===ccc.hexFrom(hash).toLowerCase(),"The reviewed QA executable identities changed.");
  }
  check(data.protocol_config.admin_lock_hash_vec.some(h=>ccc.hexFrom(h)===REWARD_WORKFLOW_OWNER)&&data.campaigns_approved.some(h=>ccc.hexFrom(h)===id),"Account 1 must remain a QA admin and the campaign must be approved.");
  const ownership=verifyCampaignOwnership({campaignTypeId:id,protocolTypeHash:REWARD_QA_PROTOCOL,campaignTypeCodeHash:ccc.hexFrom(codes.ckb_boost_campaign_type_code_hash),protocolLockCodeHash:ccc.hexFrom(codes.ckb_boost_protocol_lock_code_hash),protocolLockHashType:protocol.cellOutput.lock.hashType,cell:campaign});
  check(ownership&&campaign.cellOutput.type,"The selected campaign controlling scripts do not match this QA Protocol.");
  if(isMixedV2Campaign(campaign.cellOutput.type)){
    assertMixedV2Campaign(campaign);
    check(ccc.hexFrom(codes.ckb_boost_points_udt_type_code_hash)===mixedV2PointsScript().codeHash,
      "The QA Protocol does not authorize the reviewed mixed Points script.");
  }
  return {data,campaignData,ownership};
}
function context(protocol:ccc.Cell,campaign:ccc.Cell,id:string){
  const {data,campaignData,ownership}=workflowCampaignFacts(protocol,campaign,id),codes=data.protocol_config.script_code_hashes;
  const reviewer=isReviewerV2Campaign(campaign.cellOutput.type!);
  check(reviewer===(id===reviewerTest.campaignTypeId),"The reviewer campaign binding changed.");
  const mixed=isMixedV2Campaign(campaign.cellOutput.type!);
  check(mixed===(id===mixedTest.campaignTypeId),"The mixed campaign binding changed.");
  const assets:ccc.Hex[]=["0x"];
  if(reviewer){
    // R134 creation data with exactly both invitation flags accepted. This binds
    // both roles, the expired single quest, zero rewards and no participants.
    check(ccc.hashCkb(campaign.outputData)===reviewerTest.acceptedCampaignDataHash,
      "The reviewed zero-reward campaign with both reviewer invitations accepted is required.");
  }else if(mixed){
    check(ccc.hashCkb(campaign.outputData)===mixedTest.campaignDataHash,
      "Initialize the original QA mixed campaign before approving submissions.");
    assets.push(ccc.hexFrom(mixedV2PointsScript().toBytes()));
  }else{
    const points=ccc.Script.from({codeHash:codes.ckb_boost_points_udt_type_code_hash,hashType:"type",args:REWARD_QA_PROTOCOL});
    const tokens=[points,...codes.accepted_udt_type_scripts.map(s=>ccc.Script.from(s))].map(s=>ccc.hexFrom(s.toBytes()));
    assets.push(...new Set(tokens));
  }
  const state:WorkflowState={owner:ownership.ownerLockHash as ccc.Hex,revision:0n,concluded:false,assets,quotas:campaignData.quests.map(q=>({quest:Number(q.quest_id),balances:assets.map(()=>0n)})).sort((a,b)=>a.quest-b.quest),reviewers:[],awards:[]};
  const outputData=encodeRewardWorkflow(state),script=rewardWorkflowPoolScript(campaign.cellOutput.type!);
  const output=ccc.CellOutput.from({lock:script,type:script},outputData);
  return {data,campaignData,state,script,output,outputData};
}

export function validateWorkflowInitialization(value:Review){
  return validate(value,"operator");
}
function validate(value:Review,mode:Mode){
  check(value.profileHash===REWARD_QA_PROFILE&&/^0x[0-9a-f]{64}$/.test(value.campaignTypeId)&&typeof value.transactionHex==="string"&&value.transactionHex.length<300_000,"Invalid QA reward initialization scope or receipt size.");
  const protocol=ccc.Cell.from(value.protocol),campaign=ccc.Cell.from(value.campaign),seed=ccc.Cell.from(value.seed);
  const expected=context(protocol,campaign,value.campaignTypeId),seedPoint=workflowInitializationSeed(campaign.cellOutput.type!),tx=ccc.Transaction.fromBytes(value.transactionHex);
  const lock=initializationLock(value.campaignTypeId,mode);
  if(mode!=="operator"){
    const config=organizerCases[mode];
    check(expected.state.owner===lock.hash()&&expected.data.endorsers_whitelist.some(e=>ccc.hexFrom(e.endorser_lock_hash)===lock.hash())&&
      expected.script.hash()===config.stateTypeHash&&seed.cellOutput.capacity.toString()===config.seedCapacityShannons,
    "The dedicated organizer, current grant, pool or seed capacity changed.");
    check(tx.witnesses.length===1,"Unexpected organizer initialization witness count.");
    const witness=ccc.WitnessArgs.fromBytes(tx.witnesses[0]);
    check(witness.lock&&ccc.bytesFrom(witness.lock).length===85&&(!witness.inputType||witness.inputType==="0x")&&(!witness.outputType||witness.outputType==="0x")&&ccc.hexFrom(witness.toBytes())===tx.witnesses[0],"Unexpected organizer initialization witness.");
  }
  check(ccc.hexFrom(tx.toBytes())===value.transactionHex&&tx.hash()===value.transactionHash&&tx.version===0n&&tx.headerDeps.length===0&&tx.inputs.length===1&&tx.inputs[0].since===0n&&tx.inputs[0].previousOutput.eq(seedPoint)&&seed.outPoint.eq(seedPoint)&&!seed.cellOutput.type&&seed.cellOutput.lock.eq(lock)&&seed.outputData==="0x","Initialization may spend only the fixed plain seed cell.");
  check(value.campaignTitle===expected.campaignData.metadata.title&&value.ownerLockHash===expected.state.owner&&value.stateTypeHash===expected.script.hash(),"The reward campaign, controlling owner or pool identity changed.");
  const change=ccc.CellOutput.from({capacity:seed.cellOutput.capacity-expected.output.capacity-FEE,lock},"0x");
  check(tx.outputs.length===2&&tx.outputsData.length===2&&tx.outputs[0].eq(expected.output)&&tx.outputsData[0]===expected.outputData&&tx.outputs[1].eq(change)&&tx.outputsData[1]==="0x"&&change.capacity>=ccc.CellOutput.from({lock},"0x").capacity,"Initialization changed the empty reward state, storage or wallet change.");
  const deps:ccc.CellDepLike[]=[{outPoint:workflowCodeOutPoint(campaign.cellOutput.type!),depType:"code"},{outPoint:protocol.outPoint,depType:"code"},{outPoint:campaign.outPoint,depType:"code"},...workflowWalletDeps()];
  check(tx.cellDeps.length===deps.length&&deps.every((dep,i)=>tx.cellDeps[i].outPoint.eq(dep.outPoint)&&tx.cellDeps[i].depType===dep.depType),"Initialization changed the reviewed code or state dependencies.");
  check(value.storageShannons===expected.output.capacity.toString()&&value.feeShannons===FEE.toString()&&seed.cellOutput.capacity-tx.getOutputsCapacity()===FEE,"The exact reviewed storage cost or network fee changed.");
  return {tx,protocol,campaign,seed,...expected};
}

async function authority(signer:ccc.Signer,id:string,guard:Guard,mode:Mode){
  current(guard);assertWorkflowBinding();
  const lock=initializationLock(id,mode);
  check(signer.client.addressPrefix==="ckt"&&(await signer.getRecommendedAddressObj()).script.eq(lock),mode==="operator"?"Switch to Account 1 on Testnet to initialize this QA reward pool.":"Switch to the dedicated QA organizer on Testnet.");current(guard);
  const snapshot=await readCreationAuthorization(signer,id,guard);assertRewardQaScope(snapshot);
  if(mode!=="operator"){
    check(snapshot.signer===signer&&snapshot.client===signer.client&&snapshot.campaignTypeId===id&&snapshot.lockHash===lock.hash()&&snapshot.capabilities.roles.owner&&snapshot.capabilities.roles.organizer&&snapshot.campaignCell&&snapshot.campaignData,"Only the current authorized QA organizer owner may initialize this pool.");
  }else{
    check(snapshot.lockHash===REWARD_WORKFLOW_OWNER&&snapshot.capabilities.roles.admin&&snapshot.campaignCell&&snapshot.campaignData,"Account 1 must still be a current QA platform admin.");
  }
  current(guard);
  context(snapshot.protocolCell,snapshot.campaignCell,id);
  return snapshot as CreationAuthorizationSnapshot&{campaignCell:ccc.Cell};
}

export async function readWorkflowPool(client:ccc.Client,campaign:ccc.Cell,guard:Guard=()=>true,
  listIndex?:(codeHash:ccc.Hex)=>Promise<ccc.Cell[]|null>){
  assertWorkflowBinding();check(client.addressPrefix==="ckt"&&campaign.cellOutput.type,"A QA campaign and Testnet client are required.");
  if(isReviewerV2Campaign(campaign.cellOutput.type))return readReviewerV2Pool(client,campaign,guard);
  if(isMixedV2Campaign(campaign.cellOutput.type))return readMixedV2Pool(client,campaign,guard);
  const script=rewardWorkflowPoolScript(campaign.cellOutput.type);let pool:ccc.Cell|undefined;
  // The seed precedes the protocol and campaign hashes. A full script lookup
  // alone cannot detect another seed already used for this acceptance case.
  const verifySeed=[unrankedTest,pointsTest,recoveryTest].some(config=>campaign.cellOutput.type!.hash()===config.campaignTypeHash);
  const query=verifySeed?{codeHash:script.codeHash,hashType:script.hashType,args:"0x"}:script;
  // Only public list reads share the complete code prefix. The special v2
  // readers above and wallet operations keep their independent live scans.
  const rows=listIndex ? await listIndex(script.codeHash) : null;
  const matches=rows && !verifySeed ? rows.filter(row=>row.cellOutput.type?.eq(script)) : rows;
  let scanned=0;
  for await(const found of matches ?? client.findCells({script:query,scriptType:"type",scriptSearchMode:verifySeed?"prefix":"exact",withData:true})){
    current(guard);
    if(verifySeed){
      check(++scanned<=128,"The QA workflow scan exceeded its limit. Check the campaign manually.");
      const type=found.cellOutput.type;
      check(type&&type.codeHash===script.codeHash&&type.hashType===script.hashType,"Unexpected QA workflow index result.");
      if(type.args.length!==script.args.length||type.args.slice(66)!==script.args.slice(66))continue;
      check(type.eq(script),"This QA campaign already has a reward pool with another seed.");
    }
    check(!pool,"Multiple cells claim this QA reward pool identity.");
    const live=await client.getCellLiveNoCache(found.outPoint,true,true);current(guard);
    check(sameWorkflowCell(live,found)&&live!.cellOutput.type?.eq(script)&&live!.cellOutput.lock.eq(script),"The reward pool index is stale or its scripts changed. Check again.");
    decodeRewardWorkflow(live!.outputData);pool=live;
  }
  current(guard);return pool;
}

async function fresh(signer:ccc.Signer,value:Review,guard:Guard,mode:Mode="operator"){
  const reviewed=validate(value,mode);
  const [snapshot]=await Promise.all([authority(signer,value.campaignTypeId,guard,mode),readConfirmedRewardWorkflowCode(signer.client,guard,reviewed.campaign.cellOutput.type!)]);
  check(sameWorkflowCell(snapshot.protocolCell,reviewed.protocol)&&sameWorkflowCell(snapshot.campaignCell,reviewed.campaign),"QA permissions or campaign details changed. Refresh the initialization preview.");
  const [lives,known,pool]=await Promise.all([
    Promise.all([reviewed.protocol,reviewed.campaign,reviewed.seed].map(c=>signer.client.getCellLiveNoCache(c.outPoint,true,true))),
    signer.client.getTransactionNoCache(value.transactionHash),readWorkflowPool(signer.client,reviewed.campaign,guard),
  ]);current(guard);
  check(!known,"This initialization is already known. Check confirmation instead of signing or submitting again.");
  check(!pool,"This QA reward pool already exists. No second initialization is allowed.");
  [reviewed.protocol,reviewed.campaign,reviewed.seed].forEach((cell,i)=>check(sameWorkflowCell(lives[i],cell),"A reviewed QA dependency or reserved seed changed or was spent. Check the saved transaction before continuing."));
  return reviewed.tx;
}

export async function prepareWorkflowInitialization(signer:ccc.Signer,id:string,guard:Guard=()=>true):Promise<WorkflowInitializationPrepared>{
  return prepare(signer,id,guard,"operator");
}
async function prepare(signer:ccc.Signer,id:string,guard:Guard,mode:Mode):Promise<WorkflowInitializationPrepared>{
  const lock=initializationLock(id,mode);
  const snapshot=await authority(signer,id,guard,mode);
  await readConfirmedRewardWorkflowCode(signer.client,guard,snapshot.campaignCell.cellOutput.type!);
  const expected=context(snapshot.protocolCell,snapshot.campaignCell,id);
  check(!await readWorkflowPool(signer.client,snapshot.campaignCell,guard),"This QA reward pool already exists. No new signature is needed.");
  const seed=await signer.client.getCellLiveNoCache(workflowInitializationSeed(snapshot.campaignCell.cellOutput.type!),true,true);current(guard);
  check(seed&&!seed.cellOutput.type&&seed.outputData==="0x"&&seed.cellOutput.lock.eq(lock),"The reserved initialization seed has been spent or changed. Check the saved transaction; do not create a replacement pool.");
  const minimum=expected.output.capacity+ccc.CellOutput.from({lock},"0x").capacity+FEE;
  check(seed.cellOutput.capacity>=minimum,"The reserved seed cannot cover this pool’s storage, wallet change and fee.");
  const tx=ccc.Transaction.from({
    cellDeps:[{outPoint:workflowCodeOutPoint(snapshot.campaignCell.cellOutput.type!),depType:"code"},{outPoint:snapshot.protocolCell.outPoint,depType:"code"},{outPoint:snapshot.campaignCell.outPoint,depType:"code"},...workflowWalletDeps()],
    inputs:[{previousOutput:seed.outPoint,since:0}],
    outputs:[expected.output,{capacity:seed.cellOutput.capacity-expected.output.capacity-FEE,lock}],outputsData:[expected.outputData,"0x"],
    witnesses:[ccc.hexFrom(ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(85))}).toBytes())],
  });
  const value:WorkflowInitializationPrepared={schema:"ckboost-workflow-initialize-prepared/v1",profileHash:REWARD_QA_PROFILE,campaignTypeId:id,campaignTitle:expected.campaignData.metadata.title,ownerLockHash:expected.state.owner,stateTypeHash:expected.script.hash(),transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes()),protocol:workflowCellJson(snapshot.protocolCell),campaign:workflowCellJson(snapshot.campaignCell),seed:workflowCellJson(seed),storageShannons:expected.output.capacity.toString(),feeShannons:FEE.toString()};
  await fresh(signer,value,guard,mode);return value;
}

// Keep the public Account 1 wrappers closed over their original authority.
function organizerInitialization(mode:OrganizerMode){
  const config=organizerCases[mode];
  return {
    prepare:(signer:ccc.Signer,guard:Guard)=>prepare(signer,config.campaignTypeId,guard,mode),
    validate:(value:Review)=>validate(value,mode),
    fresh:(signer:ccc.Signer,value:Review,guard:Guard)=>fresh(signer,value,guard,mode),
  };
}
export const unrankedInitialization=organizerInitialization("unranked");
export const pointsInitialization=organizerInitialization("points");
export const recoveryInitialization=organizerInitialization("recovery");
export const reviewerInitialization=organizerInitialization("reviewer");
export const mixedInitialization=organizerInitialization("mixed");

// Shared across campaign selections: a pending signature must be recovered
// before this one fixed seed can be reviewed for any other campaign.
export const workflowInitializationReceiptKey=()=>`ckboost:reward-workflow:initialize:${REWARD_QA_PROFILE}:${WORKFLOW_CODE.transactionHash}:1`;
const memories=new WeakMap<object,WorkflowInitializationReceipt>(),busy=new WeakSet<object>();
export function readWorkflowInitializationReceipt(storage:WorkflowDeploymentStorage=localStorage):WorkflowInitializationReceipt|null{
  const memory=memories.get(storage);let raw:string|null;
  try{raw=storage.getItem(workflowInitializationReceiptKey());}catch(error){if(memory)return memory;throw error;}
  if(raw===null)return memory??null;
  check(raw.length<400_000,"The saved initialization receipt is too large.");
  const receipt=JSON.parse(raw)as WorkflowInitializationReceipt;
  check(receipt.schema==="ckboost-workflow-initialize-receipt/v1"&&["signed","broadcast-attempted"].includes(receipt.phase),"Invalid saved initialization receipt. Keep it for recovery.");validateWorkflowInitialization(receipt);
  if(memory){check(memory.transactionHex===receipt.transactionHex&&memory.transactionHash===receipt.transactionHash,"Conflicting initialization receipts require recovery.");if(memory.phase==="broadcast-attempted")return memory;}
  memories.set(storage,receipt);return receipt;
}
function save(receipt:WorkflowInitializationReceipt,storage:WorkflowDeploymentStorage){
  validateWorkflowInitialization(receipt);memories.set(storage,receipt);
  const raw=JSON.stringify(receipt);storage.setItem(workflowInitializationReceiptKey(),raw);
  check(storage.getItem(workflowInitializationReceiptKey())===raw,"The signature could not be saved durably. No broadcast is permitted.");
}
async function exclusive<T>(signer:ccc.Signer,fn:()=>Promise<T>){check(!busy.has(signer),"A reward pool action is already running.");busy.add(signer);try{return await fn();}finally{busy.delete(signer);}}
export async function signWorkflowInitialization(signer:ccc.Signer,value:WorkflowInitializationPrepared,guard:Guard=()=>true,storage:WorkflowDeploymentStorage=localStorage,onWalletRequest?:()=>void){return exclusive(signer,async()=>{
  check(ccc.Cell.from(value.seed).outPoint.eq(WORKFLOW_CODE.initializationSeed),"Use the dedicated QA refund-test page for its separately keyed initialization.");
  check(!readWorkflowInitializationReceipt(storage),"A reward pool signature is already saved. Recover that transaction first.");
  const key=workflowInitializationReceiptKey()+":probe";
  try{storage.setItem(key,"0".repeat(200_000));check(storage.getItem(key)?.length===200_000,"Durable receipt storage is unavailable.");}finally{storage.removeItem(key);}
  const tx=await fresh(signer,value,guard),prepared=await signer.prepareTransaction(tx);
  check(prepared.hash()===value.transactionHash,"Wallet preparation changed the reviewed pool. Nothing was signed.");await fresh(signer,value,guard);
  current(guard);onWalletRequest?.();
  const signed=ccc.Transaction.fromBytes((await signer.signTransaction(prepared)).toBytes());
  check(signed.hash()===value.transactionHash,"Wallet signing changed the reviewed pool body. Nothing was submitted.");
  const receipt:WorkflowInitializationReceipt={...value,schema:"ckboost-workflow-initialize-receipt/v1",transactionHex:ccc.hexFrom(signed.toBytes()),phase:"signed"};
  save(receipt,storage);current(guard);return receipt;
});}
export async function broadcastWorkflowInitialization(signer:ccc.Signer,guard:Guard=()=>true,storage:WorkflowDeploymentStorage=localStorage){return exclusive(signer,async()=>{
  const receipt=readWorkflowInitializationReceipt(storage);check(receipt?.phase==="signed","There is no unsubmitted initialization signature. Check confirmation instead.");
  check(ccc.Cell.from(receipt.seed).outPoint.eq(WORKFLOW_CODE.initializationSeed),"Use the dedicated QA refund-test receipt to submit that initialization.");
  const tx=await fresh(signer,receipt,guard);await signer.client.estimateCycles(tx);current(guard);await fresh(signer,receipt,guard);
  let attempted:WorkflowInitializationReceipt|undefined;
  const client=signer.client,proxy=new Proxy(client,{get(target,key,receiver){const fn=Reflect.get(target,key,target);
    if(key==="sendTransactionNoCache")return async(...args:Parameters<ccc.Client["sendTransactionNoCache"]>)=>{
      check(!attempted,"No automatic repeat broadcast is permitted.");await fresh(signer,receipt,guard);
      check(signer.client===client&&ccc.hexFrom(ccc.Transaction.from(args[0]).toBytes())===receipt.transactionHex,"The signed pool transaction or wallet client changed.");current(guard);
      attempted={...receipt,phase:"broadcast-attempted"};save(attempted,storage);return fn.apply(target,args);
    };
    return typeof fn==="function"?fn.bind(key==="sendTransaction"?receiver:target):fn;
  }});
  const result=await proxy.sendTransaction(tx);
  check(attempted&&result===receipt.transactionHash,"The node returned a different hash or bypassed the final submission check. Keep the receipt.");
  registerPendingTransaction(result,{actorLockHash:receipt.ownerLockHash,label:"Initialize QA campaign reward pool",context:"revamp-reward-workflow"});return attempted;
});}
export async function checkWorkflowInitialization(client:ccc.Client,receipt:WorkflowInitializationReceipt,guard:Guard=()=>true){
  const reviewed=validateWorkflowInitialization(receipt);current(guard);check(client.addressPrefix==="ckt","Use the independent QA Testnet client.");
  const result=await client.getTransactionNoCache(receipt.transactionHash);current(guard);
  if(!result||result.status!=="committed")return {status:result?.status==="rejected"?"rejected"as const:result?"pending"as const:"unknown"as const,confirmations:0};
  check(result.transaction.hash()===receipt.transactionHash&&result.blockNumber!=null&&result.blockHash,"The canonical initialization transaction is unavailable.");
  const [header,tip,live]=await Promise.all([client.getHeaderByNumberNoCache(result.blockNumber),client.getTipHeader(),client.getCellLiveNoCache({txHash:receipt.transactionHash,index:0},true,true)]);current(guard);
  if(header?.hash!==result.blockHash)return {status:"unknown"as const,confirmations:0};
  check(!live||(live.cellOutput.eq(reviewed.tx.outputs[0])&&live.outputData===reviewed.tx.outputsData[0]),"The initialized pool is no longer the exact reviewed live output. Refresh its current state before continuing.");
  const confirmations=Math.max(0,Number(tip.number-result.blockNumber+1n));
  return {status:confirmations>=6?"confirmed"as const:"pending"as const,confirmations};
}

/** Shared fresh-chain checks for the separately keyed acceptance initialization. */
export const freshWorkflowInitialization=(signer:ccc.Signer,value:Review,guard:Guard)=>fresh(signer,value,guard);
