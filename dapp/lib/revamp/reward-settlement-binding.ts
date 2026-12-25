import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import configured from "@/config/reward-settlement.json";
import type {ProfileReadScope} from "./profile-model";

const TYPE_ID="0x00000000000000000000000000000000000000000000000000545950455f4944";
export const REWARD_SETTLEMENT_BINDING_UNAVAILABLE="No reviewed Settlement Ledger deployment is configured for this exact isolated QA profile. Settlement is unavailable; no shared or historical deployment fallback is allowed.";
export interface RewardSettlementCodePin {outPoint:ccc.OutPoint;typeScript:ccc.Script;typeHash:ccc.Hex;dataHash:ccc.Hex;byteLength:number;creationInput:ccc.Hex;genesisOutPoint?:ccc.OutPoint}
/** Both creation seeds are public metadata. Code creationInput proves the
 * executable's TypeID; seed is a different plain input reserved for the state. */
export interface RewardSettlementBinding {
  profileHash:ccc.Hex; network:"testnet"; protocolHash:ccc.Hex;
  registryTypeScript:ccc.Script;
  code:RewardSettlementCodePin;
  seed:{outPoint:ccc.OutPoint;cellInputSince:"0";stateOutputIndex:0;expectedTypeId:ccc.Hex};
  ledgerTypeScript:ccc.Script;
  assetCodes?:readonly {assetScript:ccc.Script;code:RewardSettlementCodePin}[];
}
export interface RewardSettlementBindingSnapshot {available:boolean;binding:RewardSettlementBinding|null;unavailableReason:string|null}
function object(value:unknown,label:string):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))throw new Error(`Invalid ${label}.`);return value as Record<string,unknown>;}
function hash(value:unknown,label:string):ccc.Hex{if(typeof value!=="string"||!/^0x[0-9a-f]{64}$/i.test(value)||/^0x0{64}$/i.test(value))throw new Error(`Invalid complete ${label}.`);return value.toLowerCase() as ccc.Hex;}
function script(value:unknown,label:string):ccc.Script{
  try{const raw=object(value,label);if(typeof raw.codeHash!=="string"||typeof raw.args!=="string"||typeof raw.hashType!=="string")throw new Error();const result=ccc.Script.fromBytes(ccc.Script.from(raw as unknown as ccc.ScriptLike).toBytes());if(!["data","type","data1","data2"].includes(result.hashType))throw new Error();return result;}
  catch{throw new Error(`Invalid canonical ${label} Script.`);}
}
function point(value:unknown,label:string):ccc.OutPoint{
  const raw=object(value,label),txHash=hash(raw.txHash,`${label} transaction hash`);
  if(typeof raw.index!=="string"||!/^0x(?:0|[1-9a-f][0-9a-f]*)$/.test(raw.index)||BigInt(raw.index)>0xffffffffn)throw new Error(`Invalid ${label} output index.`);
  return ccc.OutPoint.from({txHash,index:raw.index});
}
function inputBytes(value:unknown):ccc.Hex{if(typeof value!=="string"||!/^0x[0-9a-f]{88}$/i.test(value))throw new Error("The code creation input must contain exact 44-byte Molecule CellInput bytes.");const bytes=ccc.CellInput.fromBytes(value);if(ccc.hexFrom(bytes.toBytes())!==value.toLowerCase())throw new Error("The code creation input is noncanonical.");return value.toLowerCase() as ccc.Hex;}
function codePin(value:unknown,asset=false):RewardSettlementCodePin{
  const raw=object(value,"settlement executable pin"),outPoint=point(raw.outPoint,"code"),typeScript=script(raw.typeScript,"settlement executable type"),typeHash=hash(raw.typeHash,"settlement code type hash"),dataHash=hash(raw.dataHash,"settlement executable data hash"),creationInput=inputBytes(raw.creationInput);
  // Only an asset may pin a direct update of its original TypeID output.
  const genesisOutPoint=raw.genesisOutPoint===undefined?undefined:point(raw.genesisOutPoint,"asset code genesis");
  if(genesisOutPoint&&(!asset||genesisOutPoint.txHash===outPoint.txHash))throw new Error("Only a separate asset code update can reference a genesis output.");
  if(typeScript.codeHash!==TYPE_ID||typeScript.hashType!=="type"||ccc.bytesFrom(typeScript.args).length!==32||typeScript.hash()!==typeHash||ccc.hashTypeId(ccc.CellInput.fromBytes(creationInput),(genesisOutPoint??outPoint).index)!==typeScript.args)throw new Error("The executable's canonical TypeID creation proof does not match its exact code type.");
  if(!Number.isSafeInteger(raw.byteLength)||Number(raw.byteLength)<64||Number(raw.byteLength)>2_097_152)throw new Error("Invalid settlement executable byte length.");
  return{outPoint,typeScript,typeHash,dataHash,byteLength:Number(raw.byteLength),creationInput,...(genesisOutPoint?{genesisOutPoint}:{})};
}
function freezeCode(code:RewardSettlementCodePin){Object.freeze(code.outPoint);if(code.genesisOutPoint)Object.freeze(code.genesisOutPoint);Object.freeze(code.typeScript);Object.freeze(code);}
function freeze(binding:RewardSettlementBinding):RewardSettlementBinding{
  Object.freeze(binding.registryTypeScript);Object.freeze(binding.ledgerTypeScript);freezeCode(binding.code);Object.freeze(binding.seed.outPoint);Object.freeze(binding.seed);for(const item of binding.assetCodes??[]){Object.freeze(item.assetScript);freezeCode(item.code);Object.freeze(item);}if(binding.assetCodes)Object.freeze(binding.assetCodes);return Object.freeze(binding);
}
function scopeRuntime(scope:ProfileReadScope){
  const runtime=getIsolatedRuntime();
  if(!runtime||runtime.network!=="testnet"||scope.network!=="testnet")throw new Error("Settlement Ledger capability is limited to an explicit isolated Testnet QA profile.");
  const profileHash=hash(runtime.profileHash,"QA profile hash"),protocolHash=hash(runtime.protocol.typeHash,"QA protocol hash"),protocol=script(runtime.protocol.typeScript,"QA protocol type");
  if(protocol.hash()!==protocolHash||scope.protocolHash!==protocolHash||!scope.protocolCell.cellOutput.type?.eq(protocol)||ccc.hexFrom(ProtocolData.encode(scope.protocol))!==scope.protocolCell.outputData)throw new Error("The Settlement Ledger scope does not match this complete canonical QA protocol.");
  const registry=object(runtime.adminRegistry,"QA Admin Registry manifest");
  if(registry.schema!=="ckboost-admin-registry-deployment/v1"||registry.network!=="testnet"||hash(registry.protocolTypeHash,"Registry protocol hash")!==protocolHash)throw new Error("The Settlement Ledger requires this QA protocol's exact Admin Registry.");
  const registryTypeScript=script(registry.typeScript,"QA Registry type"),registryCode=script(registry.codeTypeScript,"QA Registry code type");
  if(registryTypeScript.hashType!=="type"||registryCode.hashType!=="type"||registryCode.codeHash!==TYPE_ID||ccc.bytesFrom(registryCode.args).length!==32||registryTypeScript.codeHash!==registryCode.hash()||ccc.bytesFrom(registryTypeScript.args).length!==64||ccc.hexFrom(ccc.bytesFrom(registryTypeScript.args).slice(32))!==protocolHash)throw new Error("The configured Registry identity is not bound to the QA protocol.");
  return{profileHash,protocolHash,registryTypeScript};
}
/** Only checked-in public bindings can declare a capability. Caller metadata,
 * environment URLs, old profiles and generic code hashes never select one. */
export function getRewardSettlementBinding(scope:ProfileReadScope):RewardSettlementBinding|null{
  const raw=object(configured,"Settlement Ledger binding catalogue");
  if(raw.schema!=="ckboost-reward-settlement-bindings/v1"||!Array.isArray(raw.bindings)||raw.bindings.length>32)throw new Error("Invalid Settlement Ledger binding catalogue.");
  // An absent capability remains explicit and performs no chain I/O.
  if(raw.bindings.length===0)return null;
  const context=scopeRuntime(scope),matches=raw.bindings.filter(value=>object(value,"Settlement Ledger binding").profileHash===context.profileHash);
  if(matches.length===0)return null;
  if(matches.length!==1)throw new Error("Multiple Settlement Ledger bindings identify this QA profile.");
  const entry=object(matches[0],"Settlement Ledger binding");
  if(entry.network!=="testnet"||hash(entry.profileHash,"binding profile hash")!==context.profileHash||hash(entry.protocolHash,"binding protocol hash")!==context.protocolHash)throw new Error("The Settlement Ledger binding belongs to another profile, protocol or network.");
  const registryTypeScript=script(entry.registryTypeScript,"binding Registry type");
  if(!registryTypeScript.eq(context.registryTypeScript))throw new Error("The Settlement Ledger binding has a different full Registry identity.");
  const code=codePin(entry.code);
  const rawSeed=object(entry.seed,"Ledger state seed"),seedPoint=point(rawSeed.outPoint,"Ledger seed"),expectedTypeId=hash(rawSeed.expectedTypeId,"Ledger expected TypeID");
  if(rawSeed.cellInputSince!=="0"||rawSeed.stateOutputIndex!==0||seedPoint.eq(code.outPoint)||seedPoint.eq(ccc.CellInput.fromBytes(code.creationInput).previousOutput))throw new Error("The Ledger requires a separate plain seed, zero since and state output index zero.");
  if(ccc.hashTypeId(ccc.CellInput.from({previousOutput:seedPoint,since:0}),0)!==expectedTypeId)throw new Error("The reserved Ledger seed does not derive its pinned expected TypeID.");
  const ledgerTypeScript=script(entry.ledgerTypeScript,"Ledger state type"),expected=ccc.Script.from({codeHash:code.typeHash,hashType:"type",args:ccc.hexFrom(ccc.bytesConcat(expectedTypeId,context.protocolHash,registryTypeScript.hash()))});
  if(!ledgerTypeScript.eq(expected))throw new Error("The complete Ledger Script does not match its code, pinned seed, protocol and Registry.");
  if(entry.assetCodes!==undefined&&(!Array.isArray(entry.assetCodes)||entry.assetCodes.length>32))throw new Error("Invalid settlement asset executable catalogue.");
  const seen=new Set<string>(),assetCodes=(entry.assetCodes as unknown[]|undefined??[]).map(value=>{const item=object(value,"settlement asset code binding"),assetScript=script(item.assetScript,"settlement asset"),code=codePin(item.code,true),key=ccc.hexFrom(assetScript.toBytes());if(assetScript.hashType!=="type"||assetScript.codeHash!==code.typeHash||seen.has(key))throw new Error("Settlement asset executable bindings must be unique full type Scripts matching their pinned code.");seen.add(key);return{assetScript,code};});
  return freeze({profileHash:context.profileHash,network:"testnet",protocolHash:context.protocolHash,registryTypeScript,code,seed:{outPoint:seedPoint,cellInputSince:"0",stateOutputIndex:0,expectedTypeId},ledgerTypeScript,assetCodes});
}
export function readRewardSettlementBinding(scope:ProfileReadScope):RewardSettlementBindingSnapshot{
  const binding=getRewardSettlementBinding(scope);return{available:binding!==null,binding,unavailableReason:binding?null:REWARD_SETTLEMENT_BINDING_UNAVAILABLE};
}
export function assertRewardSettlementBinding(scope:ProfileReadScope):RewardSettlementBinding{const binding=getRewardSettlementBinding(scope);if(!binding)throw new Error(REWARD_SETTLEMENT_BINDING_UNAVAILABLE);return binding;}
function codeKey(code:RewardSettlementCodePin):string{return[code.outPoint.txHash,code.outPoint.index.toString(),ccc.hexFrom(code.typeScript.toBytes()),code.typeHash,code.dataHash,code.byteLength,code.creationInput,code.genesisOutPoint?.txHash,code.genesisOutPoint?.index].join(":");}
function bindingKey(binding:RewardSettlementBinding):string{return[binding.profileHash,binding.network,binding.protocolHash,ccc.hexFrom(binding.registryTypeScript.toBytes()),codeKey(binding.code),binding.seed.outPoint.txHash,binding.seed.outPoint.index.toString(),binding.seed.cellInputSince,binding.seed.stateOutputIndex,binding.seed.expectedTypeId,ccc.hexFrom(binding.ledgerTypeScript.toBytes()),...(binding.assetCodes??[]).map(item=>ccc.hexFrom(item.assetScript.toBytes())+":"+codeKey(item.code))].join(":");}
function abort(signal?:AbortSignal){if(signal?.aborted)throw new Error("Settlement Ledger code verification was cancelled.");}
function current(scope:ProfileReadScope,binding:RewardSettlementBinding){if(bindingKey(assertRewardSettlementBinding(scope))!==bindingKey(binding))throw new Error("The Settlement Ledger profile or binding changed during verification.");}
/** A pinned asset update must spend the original TypeID cell directly.
 * The current transaction's first input is not the creation seed. */
async function proveAssetUpdate(client:ccc.Client,code:RewardSettlementCodePin,update:ccc.ClientTransactionResponse,transaction:ccc.Transaction){
  const genesis=code.genesisOutPoint!;
  if(transaction.inputs.filter(input=>input.previousOutput.eq(genesis)).length!==1||!update.blockHash||update.blockNumber==null)throw new Error("The asset update does not spend the pinned genesis output.");
  const [parent,header,tip]=await Promise.all([client.getTransactionNoCache(genesis.txHash),client.getHeaderByNumberNoCache(update.blockNumber),client.getTipHeader()]);
  if(header?.hash!==update.blockHash||tip.number-update.blockNumber+1n<6n)throw new Error("The asset code update needs six canonical confirmations.");
  if(parent?.status!=="committed"||!parent.blockHash||parent.blockNumber==null||parent.blockNumber>update.blockNumber||(await client.getHeaderByNumberNoCache(parent.blockNumber))?.hash!==parent.blockHash)throw new Error("The asset code genesis is not independently committed.");
  const body=ccc.Transaction.fromBytes(parent.transaction.toBytes());
  if(body.hash()!==genesis.txHash||!body.outputs[Number(genesis.index)]?.type?.eq(code.typeScript)||body.outputs.filter(output=>output.type?.eq(code.typeScript)).length!==1)throw new Error("The pinned asset genesis output does not match the live TypeID.");
  return body;
}

/** Re-prove the pinned executable on every call. Never read cached cells,
 * indexer prefixes or a caller-supplied transaction as deployment evidence. */
async function verifyCode(scope:ProfileReadScope,binding:RewardSettlementBinding,code:RewardSettlementCodePin,signal?:AbortSignal):Promise<ccc.Cell>{
  abort(signal);current(scope,binding);const client=scope.client;
  if(typeof client.getCellLiveNoCache!=="function"||typeof client.getTransactionNoCache!=="function")throw new Error("Uncached code-cell and canonical-parent proof APIs are unavailable.");
  let timer:ReturnType<typeof setTimeout>|undefined,listener:(()=>void)|undefined;
  try{
    const proofs=Promise.all([client.getCellLiveNoCache(code.outPoint,true,false),client.getTransactionNoCache(code.outPoint.txHash)]);
    const stopped=new Promise<never>((_resolve,reject)=>{timer=setTimeout(()=>reject(new Error("Settlement Ledger code verification timed out.")),12_000);listener=()=>reject(new Error("Settlement Ledger code verification was cancelled."));signal?.addEventListener("abort",listener,{once:true});});
    const[live,response]=await Promise.race([proofs,stopped]);abort(signal);current(scope,binding);if(scope.client!==client)throw new Error("The Settlement Ledger read client changed during code verification.");
    if(!live||!live.outPoint.eq(code.outPoint)||!live.cellOutput.type?.eq(code.typeScript)||ccc.bytesFrom(live.outputData).length!==code.byteLength||ccc.hashCkb(live.outputData)!==code.dataHash)throw new Error("The pinned settlement executable is not the exact reviewed live code cell.");
    if(!response||response.status!=="committed"||response.blockNumber==null)throw new Error("The Settlement Ledger code deployment is not independently committed.");
    const transaction=ccc.Transaction.fromBytes(response.transaction.toBytes());
    if(transaction.hash()!==code.outPoint.txHash)throw new Error("The deployment transaction hash differs from the code pin.");
    const creation=code.genesisOutPoint?await Promise.race([proveAssetUpdate(client,code,response,transaction),stopped]):transaction;
    if(scope.client!==client)throw new Error("The settlement read client changed during the TypeID proof.");
    if(!creation.inputs.length||ccc.hexFrom(creation.inputs[0].toBytes())!==code.creationInput||ccc.hashTypeId(creation.inputs[0],(code.genesisOutPoint??code.outPoint).index)!==code.typeScript.args)throw new Error("The actual code deployment body does not prove the pinned TypeID genesis.");
    const index=Number(code.outPoint.index),output=transaction.outputs[index],data=transaction.outputsData[index];
    if(!output||!output.eq(live.cellOutput)||data!==live.outputData||transaction.outputs.filter(value=>value.type?.eq(code.typeScript)).length!==1)throw new Error("The live executable does not match the unique pinned output of its canonical parent.");
    abort(signal);current(scope,binding);return ccc.Cell.from({outPoint:ccc.OutPoint.fromBytes(live.outPoint.toBytes()),cellOutput:ccc.CellOutput.fromBytes(live.cellOutput.toBytes()),outputData:live.outputData});
  }finally{if(timer!==undefined)clearTimeout(timer);if(listener)signal?.removeEventListener("abort",listener);}
}
export async function verifyRewardSettlementCode(scope:ProfileReadScope,binding=assertRewardSettlementBinding(scope),signal?:AbortSignal):Promise<ccc.Cell>{return verifyCode(scope,binding,binding.code,signal);}
/** Additional accepted UDT executables require their own checked-in full
 * script/code pin. This proof does not itself grant protocol asset acceptance. */
export async function verifyRewardSettlementAssetCode(scope:ProfileReadScope,binding:RewardSettlementBinding,assetScript:ccc.ScriptLike,signal?:AbortSignal):Promise<ccc.Cell>{
  abort(signal);current(scope,binding);const full=script(assetScript,"requested reward asset"),entry=binding.assetCodes?.find(value=>value.assetScript.eq(full));
  if(!entry)throw new Error("No reviewed executable binding exists for this complete reward asset Script.");
  return verifyCode(scope,binding,entry.code,signal);
}
