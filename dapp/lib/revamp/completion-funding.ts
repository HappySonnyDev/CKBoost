import {ccc} from "@ckb-ccc/connector-react";
import {assertCampaignMutable} from "./campaign-mutation";
import {CampaignData,ProtocolData} from "ssri-ckboost/types";
import {getCreationCapabilities,readCreationAuthorization} from "./creation-authorization";
import {assertRewardQaRuntime,assertRewardQaScope,REWARD_QA_PROFILE,REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import {CREATION_CKB,CREATION_TOKEN_MAX,creationRewardUnits} from "./creation-rewards";
import {QA_UDT_TYPE_SCRIPT,QA_UDT_CODE_PIN} from "./qa-udt-setup";
import {qaCompletionTokenDependency} from "./qa-completion-token";
import {verifyReviewerCodes} from "./reviewer-access-code";
import {createWorkflowSignedAction} from "./reward-workflow-signed-action";
import {FundingBalanceError} from "./submission-review-feedback";
import {workflowCellJson,workflowWalletDeps,sameWorkflowCell} from "./reward-workflow-code";
import type {WorkflowDeploymentCell} from "./reward-workflow-deployment";

export const FEE=100_000n;
const check:(ok:unknown,message:string)=>asserts ok=(ok,message)=>{if(!ok)throw Error(message);};
const key=(p:ccc.OutPointLike)=>ccc.hexFrom(ccc.OutPoint.from(p).toBytes());
const current=(guard:()=>boolean)=>check(guard(),"The wallet or page changed. Review the deposit again.");
const token=()=>ccc.Script.from(QA_UDT_TYPE_SCRIPT);
const units=(data:ccc.Hex)=>{check(ccc.bytesFrom(data).length===16,"A QAUDT funding cell has invalid amount data.");return ccc.numFromBytes(data);};
export interface CompletionFundingPrepared {
 schema:"ckboost-completion-funding-prepared/v1";profileHash:string;campaignTypeId:string;campaignTitle:string;
 actorLockHash:ccc.Hex;actorLock:ccc.Hex;nativeShannons:string;tokenUnits:string;feeShannons:string;storageShannons:string;
 fundingBaseline:{nativeBalance:string;tokenBalance:string};
 protocol:WorkflowDeploymentCell;campaign:WorkflowDeploymentCell;funds:WorkflowDeploymentCell;tokens:WorkflowDeploymentCell[];
 transactionHash:ccc.Hex;transactionHex:ccc.Hex;
}
export interface CompletionFundingReceipt extends Omit<CompletionFundingPrepared,"schema"|"fundingBaseline"> {
 schema:"ckboost-completion-funding-receipt/v1";phase:"signed"|"broadcast-attempted";
 // Older receipts are still readable for confirmation and export.
 fundingBaseline?:CompletionFundingPrepared["fundingBaseline"];
}
type Value=CompletionFundingPrepared|CompletionFundingReceipt;
export type FundingReviewState = Pick<Awaited<ReturnType<typeof readCompletionFunding>>,
 "snapshot" | "campaignData" | "lock" | "nativeBalance" | "tokenBalance">;
type ReviewCheck = (state:FundingReviewState) => void;
// The selection only constrains a new signature. The two campaign balances
// survive a reload in the receipt, without persisting selected contributors.
const reviewChecks = new WeakMap<CompletionFundingPrepared, ReviewCheck>();
export function fundingBalanceIssue(value:Value,balances:Pick<FundingReviewState,"nativeBalance"|"tokenBalance">){
 const baseline=value.fundingBaseline;
 if(!baseline)return "The original funding balances are unavailable. Keep the saved receipt and check confirmation. Do not sign again.";
 if(baseline.nativeBalance===balances.nativeBalance.toString()&&baseline.tokenBalance===balances.tokenBalance.toString())return "";
 return value.schema==="ckboost-completion-funding-receipt/v1"
  ?"Campaign funding changed. This signature was saved but not submitted. Keep the receipt and check confirmation. Do not sign again."
  :"Campaign funding changed. Return to review submissions before adding rewards.";
}
function context(protocol:ccc.Cell,campaign:ccc.Cell,actor:ccc.Script,id:string,purpose:"deposit"|"original"="deposit"){
 const r=assertRewardQaRuntime(),data=ProtocolData.decode(protocol.outputData),campaignData=CampaignData.decode(campaign.outputData);
 check(protocol.cellOutput.type?.eq(r.protocol.typeScript)&&protocol.cellOutput.type.hash()===REWARD_QA_PROTOCOL&&protocol.cellOutput.lock.eq(r.sources.protocolManifest.protocolLockScript as ccc.ScriptLike),"The deposit Protocol is outside independent QA.");
 const hashes=data.protocol_config.script_code_hashes;
 for(const [name,value] of [["ckboostCampaignType",hashes.ckb_boost_campaign_type_code_hash],["ckboostProtocolLock",hashes.ckb_boost_protocol_lock_code_hash],["ckboostFundingLock",hashes.ckb_boost_funding_lock_code_hash]]as const)check(r.current.testnet[name]!.typeHash===ccc.hexFrom(value),"The QA funding executable identities changed.");
 const args=ccc.bytesFrom(actor.args);
 check(actor.codeHash==="0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb"&&actor.hashType==="type"&&args.length===22&&args[0]===0x12&&args[21]===0,"Use a QA Testnet EVM wallet for this deposit.");
 const access=getCreationCapabilities(actor.hash(),protocol,data,{id,cell:campaign,data:campaignData});
 if(purpose==="original"){
  check(access.canEditCampaign&&access.isApproved&&access.roles.owner&&access.status==="completed"&&ccc.numFrom(campaignData.status)<=5n,
   "Only the owner can inspect original funding after an approved campaign ends.");
 }else{
  check(access.canEditCampaign&&ccc.numFrom(campaignData.status)<5n,"Only a current admin, authorized Organizer owner or accepted Edit reviewer can add rewards to an unconcluded campaign.");
 }
 let native=false,udt=false;
 for(const quest of campaignData.quests)for(const reward of quest.rewards_on_completion){
  check(!reward.nft_assets.length,"NFT reward funding is unavailable.");native ||= ccc.numFrom(reward.ckb_amount)>0n;
  for(const asset of reward.udt_assets){if(ccc.numFrom(asset.amount)===0n)continue;check(ccc.Script.from(asset.udt_script).eq(token()),"This QA funding page supports configured tCKB and QAUDT rewards.");udt=true;}
 }
 if(udt)check(hashes.accepted_udt_type_scripts.some(s=>ccc.Script.from(s).eq(token())),"QAUDT is no longer accepted by the current Protocol.");
 const lock=ccc.Script.from({codeHash:r.current.testnet.ckboostFundingLock!.typeHash,hashType:"type",args:campaign.cellOutput.type!.hash()});
 return{r,data,campaignData,lock,native,udt};
}
function build(protocol:ccc.Cell,campaign:ccc.Cell,actor:ccc.Script,id:string,funds:ccc.Cell,tokens:ccc.Cell[],native:bigint,udt:bigint){
 const facts=context(protocol,campaign,actor,id);
 check(native>=0n&&udt>=0n&&native+udt>0n&&native<1n<<64n&&udt<=CREATION_TOKEN_MAX,"Enter a positive supported reward deposit.");
 check((native===0n||facts.native)&&(udt===0n||facts.udt),"Only reward assets configured in this campaign may be deposited.");
 check(funds.cellOutput.lock.eq(actor)&&!funds.cellOutput.type&&funds.outputData==="0x","The fee input must be this wallet's plain CKB.");
 check(tokens.length<=16&&(udt>0n?tokens.length>0:tokens.length===0),"Invalid QAUDT funding inputs.");
 const points=new Set([key(funds.outPoint)]);let balance=0n,capacity=0n;
 for(const cell of tokens){check(!points.has(key(cell.outPoint))&&cell.cellOutput.lock.eq(actor)&&cell.cellOutput.type?.eq(token()),"An unrelated or duplicate token input was selected.");points.add(key(cell.outPoint));balance+=units(cell.outputData);capacity+=cell.cellOutput.capacity;}
 check(balance>=udt,"Insufficient QAUDT in this wallet.");
 const outputs:ccc.CellOutput[]=[],outputData:ccc.Hex[]=[];
 const add=(o:ccc.CellOutputLike,d:ccc.Hex)=>{outputs.push(ccc.CellOutput.from(o,d));outputData.push(d);};
 let storage=0n;
 if(udt>0n){const data=ccc.hexFrom(ccc.numLeToBytes(udt,16)),output=ccc.CellOutput.from({lock:facts.lock,type:token()},data);storage+=output.capacity;add(output,data);}
 if(native>0n){check(native>=ccc.CellOutput.from({lock:facts.lock},"0x").capacity,"The tCKB deposit is below its funding cell's minimum capacity.");add({capacity:native,lock:facts.lock},"0x");}
 if(udt>0n)add({capacity,lock:actor,type:token()},ccc.hexFrom(ccc.numLeToBytes(balance-udt,16)));
 const change=funds.cellOutput.capacity-native-storage-FEE;
 check(change>=ccc.CellOutput.from({lock:actor},"0x").capacity,"One plain wallet cell must cover the deposit, new storage, fee and change.");
 add({capacity:change,lock:actor},"0x");
 const tx=ccc.Transaction.from({cellDeps:[{outPoint:protocol.outPoint,depType:"code"},{outPoint:campaign.outPoint,depType:"code"},...(udt>0n?[{outPoint:QA_UDT_CODE_PIN.outPoint,depType:"code"as const}]:[]),...workflowWalletDeps()],inputs:[funds,...tokens].map(c=>({previousOutput:c.outPoint})),outputs,outputsData:outputData,witnesses:[ccc.hexFrom(ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(85))}).toBytes()),...tokens.map(()=>"0x"as ccc.Hex)]});
 return{...facts,tx,storage};
}
export function validateCompletionFunding(value:Value){
 check(value.profileHash===REWARD_QA_PROFILE&&/^0x[0-9a-f]{64}$/.test(value.campaignTypeId)&&value.transactionHex.length<300_000&&/^\d{1,39}$/.test(value.nativeShannons)&&/^\d{1,39}$/.test(value.tokenUnits),"Invalid QA funding scope or amount.");
 const actor=ccc.Script.fromBytes(value.actorLock),protocol=ccc.Cell.from(value.protocol),campaign=ccc.Cell.from(value.campaign),funds=ccc.Cell.from(value.funds),tokens=value.tokens.map(c=>ccc.Cell.from(c)),expected=build(protocol,campaign,actor,value.campaignTypeId,funds,tokens,BigInt(value.nativeShannons),BigInt(value.tokenUnits)),tx=ccc.Transaction.fromBytes(value.transactionHex);
 check(value.actorLockHash===actor.hash()&&value.campaignTitle===expected.campaignData.metadata.title&&value.feeShannons===FEE.toString()&&value.storageShannons===expected.storage.toString()&&tx.hash()===value.transactionHash&&tx.hash()===expected.tx.hash()&&ccc.hexFrom(tx.toBytes())===value.transactionHex,"The deposit changed its assets, recipient, inputs, protected storage, fee or wallet change.");
 check(tx.witnesses.length===expected.tx.witnesses.length&&tx.witnesses.every((w,i)=>i===0||w===expected.tx.witnesses[i]),"Unexpected funding witness or recipe.");
 const witness=ccc.WitnessArgs.fromBytes(tx.witnesses[0]);check((!witness.inputType||witness.inputType==="0x")&&(!witness.outputType||witness.outputType==="0x")&&witness.lock&&ccc.bytesFrom(witness.lock).length===85,"Invalid QA wallet witness.");
 return{protocol,campaign,funds,tokens,actor,...expected,tx};
}
async function fresh(signer:ccc.Signer,value:Value,guard:()=>boolean){
 const checked=validateCompletionFunding(value);current(guard);const r=assertRewardQaRuntime();
 const review = value.schema==="ckboost-completion-funding-prepared/v1" && reviewChecks.get(value);
 check(signer.client.addressPrefix==="ckt"&&signer.client.url.replace(/\/$/,"")===r.rpcUrl.replace(/\/$/,""),"Use the configured independent QA Testnet client.");
 const snapshot=await readCreationAuthorization(signer,value.campaignTypeId,guard);assertRewardQaScope(snapshot);current(guard);
 await assertCampaignMutable(snapshot,guard);
 check(snapshot.lockHash===value.actorLockHash&&sameWorkflowCell(snapshot.protocolCell,checked.protocol)&&sameWorkflowCell(snapshot.campaignCell,checked.campaign),review?"The wallet, permissions or campaign changed. Return to review submissions.":"The funding wallet, permissions or campaign changed. Review the deposit again.");
 await verifyReviewerCodes(signer.client,()=>current(guard));
 for(const name of ["ckboostFundingLock","ckboostProtocolType"]as const){
  const pin=r.current.testnet[name]!,code=await signer.client.getCellLiveNoCache({txHash:pin.transactionHash as ccc.Hex,index:ccc.numFrom(pin.index)},true,true);current(guard);
  check(code?.cellOutput.type?.hash()===pin.typeHash&&ccc.hashCkb(code.outputData)===pin.dataHash&&ccc.bytesFrom(code.outputData).length===pin.contractSize,"The pinned QA funding or Protocol executable changed or is no longer live.");
 }
 if(BigInt(value.tokenUnits)>0n)await qaCompletionTokenDependency(signer.client,snapshot.protocolCell,token());
 const cells=[checked.protocol,checked.campaign,checked.funds,...checked.tokens],live=await Promise.all(cells.map(c=>signer.client.getCellLiveNoCache(c.outPoint,true,true)));current(guard);
 check(cells.every((c,i)=>sameWorkflowCell(live[i],c)),"A reviewed funding input or QA state changed or was spent.");
 check(!await signer.client.getTransactionNoCache(value.transactionHash),"The deposit is already known to the node. Check its saved confirmation.");current(guard);
 // A top-up creates new cells and need not consume any previously reviewed
 // campaign funding. Check again on the saved receipt at each broadcast gate.
 const balances=await fundingBalances(signer,checked.lock,guard);
 current(guard);
 const issue=fundingBalanceIssue(value,balances);
 check(!issue,issue);
 if(review)review({campaignData:checked.campaignData,lock:checked.lock,snapshot,...balances});
 return checked.tx;
}
async function fundingContext(signer:ccc.Signer,id:string,guard:()=>boolean,purpose:"deposit"|"original"){
 const snapshot=await readCreationAuthorization(signer,id,guard);assertRewardQaScope(snapshot);current(guard);
 check(snapshot.campaignCell&&snapshot.campaignData,"A current QA campaign is required.");const actor=(await signer.getRecommendedAddressObj()).script;current(guard);
 check(snapshot.lockHash===actor.hash()&&snapshot.campaignTypeId===id,"The wallet or campaign changed.");
 return {snapshot,actor,...context(snapshot.protocolCell,snapshot.campaignCell,actor,id,purpose)};
}
export async function readCompletionFunding(signer:ccc.Signer,id:string,guard:()=>boolean=()=>true){
 const facts=await fundingContext(signer,id,guard,"deposit");
 const {nativeBalance,tokenBalance}=await fundingBalances(signer,facts.lock,guard);
 return {...facts,nativeBalance,tokenBalance};
}
// A concluded campaign is still readable. Never use this path to prepare a deposit or a refund.
export async function readOriginalQuestFunding(signer:ccc.Signer,id:string,guard:()=>boolean=()=>true){
 const {snapshot,actor,lock,native,udt}=await fundingContext(signer,id,guard,"original");
 const balances=await fundingBalances(signer,lock,guard);
 const wallet=await signer.getRecommendedAddressObj();current(guard);
 check(wallet.script.eq(actor)&&signer.client===snapshot.client,"The wallet changed during the funding scan.");
 return {snapshot,actor,native,udt,...balances};
}
async function fundingBalances(signer:ccc.Signer,lock:ccc.Script,guard:()=>boolean){
 let nativeBalance=0n,tokenBalance=0n,tokenCapacity=0n,after:string|undefined;const seen=new Set<string>();
 for(let page=0;page<8;page++){
  const rows=await signer.client.findCellsPagedNoCache({script:lock,scriptType:"lock",scriptSearchMode:"exact",withData:true},"asc",100,after);current(guard);
  for(const cell of rows.cells){
   check(cell.cellOutput.lock.eq(lock),"The funding indexer returned a different lock.");
   check(!seen.has(key(cell.outPoint)),"The funding indexer repeated a cell.");seen.add(key(cell.outPoint));
   if(!cell.cellOutput.type&&cell.outputData==="0x")nativeBalance+=cell.cellOutput.capacity;
   else if(cell.cellOutput.type?.eq(token())){
    tokenBalance+=units(cell.outputData);
    tokenCapacity+=cell.cellOutput.capacity;
   }
  }
  if(rows.cells.length<100)return{nativeBalance,tokenBalance,tokenCapacity};
  check(rows.lastCursor&&rows.lastCursor!==after,"Funding pagination did not finish.");after=rows.lastCursor;
 }
 throw Error("The funding query exceeds the current complete-scan limit.");
}
export async function prepareCompletionFunding(signer:ccc.Signer,id:string,nativeText:string,tokenText:string,guard:()=>boolean=()=>true,review?:ReviewCheck):Promise<CompletionFundingPrepared>{
 const loaded=await readCompletionFunding(signer,id,guard),native=!nativeText||nativeText==="0"?0n:creationRewardUnits(nativeText,CREATION_CKB),udt=!tokenText||tokenText==="0"?0n:creationRewardUnits(tokenText,{id:token().hash(),symbol:"QAUDT",decimals:0,max:CREATION_TOKEN_MAX});
 await assertCampaignMutable(loaded.snapshot,guard);
 review?.(loaded);
 const tokens:ccc.Cell[]=[];let amount=0n,funds:ccc.Cell|undefined,count=0;
 const required=native+FEE+ccc.CellOutput.from({lock:loaded.actor},"0x").capacity+(udt>0n?ccc.CellOutput.from({lock:loaded.lock,type:token()},ccc.hexFrom(ccc.numLeToBytes(udt,16))).capacity:0n);
 let plainBalance=0n, coversBeforeFee=false;
 for await(const cell of signer.client.findCells({script:loaded.actor,scriptType:"lock",scriptSearchMode:"exact",withData:true})){
  current(guard);
  if(!cell.cellOutput.type && cell.outputData==="0x"){
   plainBalance+=cell.cellOutput.capacity;
   if(cell.cellOutput.capacity>=required-FEE)coversBeforeFee=true;
   if(cell.cellOutput.capacity>=required)funds??=cell;
  }
  if(udt>0n&&amount<udt&&cell.cellOutput.type?.eq(token())){tokens.push(cell);amount+=units(cell.outputData);check(tokens.length<=16,"Use at most sixteen QAUDT inputs for one deposit.");}
  if(funds&&amount>=udt)break;
  if(++count>=128)break;
 }
 // Only classify a proven shortage. A capped scan or fragmented cells cannot
 // establish that the wallet balance is low or that the fee is the only gap.
 if(count<128){
  if(amount<udt)throw new FundingBalanceError("balance","Insufficient QAUDT in this wallet.");
  if(plainBalance<native)throw new FundingBalanceError("balance","Insufficient plain CKB for this deposit.");
  if(coversBeforeFee&&plainBalance<required)throw new FundingBalanceError("fee","The deposit, storage and change are covered, but the network fee is not.");
 }
 check(funds,"No plain wallet cell covers this deposit, storage, network fee and change.");const prepared=build(loaded.snapshot.protocolCell,loaded.snapshot.campaignCell!,loaded.actor,id,funds,tokens,native,udt);
 const fundingBaseline={nativeBalance:loaded.nativeBalance.toString(),tokenBalance:loaded.tokenBalance.toString()};
 const value:CompletionFundingPrepared={schema:"ckboost-completion-funding-prepared/v1",profileHash:REWARD_QA_PROFILE,campaignTypeId:id,campaignTitle:loaded.campaignData.metadata.title,actorLockHash:loaded.actor.hash(),actorLock:ccc.hexFrom(loaded.actor.toBytes()),nativeShannons:native.toString(),tokenUnits:udt.toString(),feeShannons:FEE.toString(),storageShannons:prepared.storage.toString(),protocol:workflowCellJson(loaded.snapshot.protocolCell),campaign:workflowCellJson(loaded.snapshot.campaignCell!),funds:workflowCellJson(funds),tokens:tokens.map(workflowCellJson),fundingBaseline,transactionHash:prepared.tx.hash(),transactionHex:ccc.hexFrom(prepared.tx.toBytes())};
 await fresh(signer,value,guard);
 if(review)reviewChecks.set(value,review);
 return value;
}
export const completionFundingAction=createWorkflowSignedAction<CompletionFundingPrepared,CompletionFundingReceipt>({receiptSchema:"ckboost-completion-funding-receipt/v1",key:(id,actor)=>`ckboost:completion-funding:${REWARD_QA_PROFILE}:${id}:${actor}`,label:"Top up QA campaign rewards",validate:validateCompletionFunding,fresh,receipt:(value,transactionHex)=>({...value,schema:"ckboost-completion-funding-receipt/v1",phase:"signed",transactionHex})});
