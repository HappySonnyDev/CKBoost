import {ccc} from "@ckb-ccc/connector-react";
import {CampaignData,ConnectedTypeID,ProtocolData,type ProtocolDataLike} from "ssri-ckboost/types";
import {fetchProtocolCell} from "@/lib/ckb/protocol-cells";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {assertRewardQaRuntime,REWARD_QA_PROFILE,REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import {CREATION_CKB,CREATION_TOKEN_MAX,creationQuestRewardAssets,summarizeCreationRewards,type CreationRewardAsset,type CreationRewardQuest} from "./creation-rewards";
import type {CampaignCreationFunding} from "@/lib/services/campaign-admin-service";

const check:(ok:unknown,message:string)=>asserts ok=(ok,message)=>{if(!ok)throw Error(message);};
const key=(p:ccc.OutPointLike)=>ccc.hexFrom(ccc.OutPoint.from(p).toBytes());
const same=(a:ccc.Cell|undefined,b:ccc.Cell)=>Boolean(a&&a.outPoint.eq(b.outPoint)&&a.cellOutput.eq(b.cellOutput)&&a.outputData===b.outputData);
export function creationRewardsEnabled(){const r=getIsolatedRuntime();return Boolean(r?.network==="testnet"&&r.profileHash===REWARD_QA_PROFILE&&r.protocol.typeHash===REWARD_QA_PROTOCOL);}
export async function creationRewardCatalog(data:ProtocolDataLike):Promise<CreationRewardAsset[]>{
  assertRewardQaRuntime();
  const {QA_UDT_TYPE_SCRIPT,QA_UDT_TOKEN_TYPE_HASH,QA_UDT_METADATA}=await import("./qa-udt-setup");
  const available=data.protocol_config.script_code_hashes.accepted_udt_type_scripts.some(s=>ccc.Script.from(s).eq(QA_UDT_TYPE_SCRIPT));
  return [CREATION_CKB,...available?[{id:QA_UDT_TOKEN_TYPE_HASH,symbol:QA_UDT_METADATA.symbol,decimals:QA_UDT_METADATA.decimals,max:CREATION_TOKEN_MAX}]:[]];
}

/** Build with the existing campaign service and legacy funding lock. No new
 * pool, authorization rule or production deployment is introduced here. */
export async function prepareCreationRewardFunding(signer:ccc.Signer,protocol:ccc.Cell,quests:CreationRewardQuest[],isCurrent:()=>boolean,onSubmissionAttempt?:(hash:ccc.Hex)=>void,storage:Pick<Storage,"getItem"|"setItem"|"removeItem">=localStorage){
  const client=signer.client,runtime=assertRewardQaRuntime();
  const runtimeKey=JSON.stringify(runtime.current.testnet);
  protocol=ccc.Cell.from({outPoint:protocol.outPoint.clone(),cellOutput:protocol.cellOutput.clone(),outputData:protocol.outputData});
  const guard=()=>{const live=assertRewardQaRuntime();check(isCurrent()&&signer.client===client&&client.addressPrefix==="ckt"&&client.url.replace(/\/$/,"")===runtime.rpcUrl.replace(/\/$/,"")&&JSON.stringify(live.current.testnet)===runtimeKey,"The funding account or QA environment changed.");};guard();
  const data=ProtocolData.decode(protocol.outputData),actor=(await signer.getRecommendedAddressObj()).script.clone();guard();
  const receiptKey=`ckboost:creation-funding-attempt:${REWARD_QA_PROFILE}:${actor.hash()}`;
  const saved=storage.getItem(receiptKey);
  if(saved!==null){
    check(saved.length<500_000,"The saved Fund & Launch receipt exceeds its size limit. Keep it for recovery.");
    const receipt=JSON.parse(saved),tx=ccc.Transaction.fromBytes(receipt.transactionHex);
    check(receipt.schema==="ckboost-qa-creation-funding-attempt/v1"&&receipt.profileHash===REWARD_QA_PROFILE&&receipt.actor===actor.hash()&&tx.hash()===receipt.transactionHash&&ccc.hexFrom(tx.toBytes())===receipt.transactionHex,"The saved Fund & Launch receipt is invalid. Keep it for recovery.");
    const result=await client.getTransactionNoCache(tx.hash());guard();
    check(result?.status==="committed"&&result.blockNumber!=null&&result.blockHash&&ccc.hexFrom(result.transaction.toBytes())===receipt.transactionHex,`A Fund & Launch submission is saved: ${tx.hash()}. Check its confirmation before launching again.`);
    const [header,tip]=await Promise.all([client.getHeaderByNumberNoCache(result.blockNumber),client.getTipHeader()]);guard();
    check(header?.hash===result.blockHash&&tip.number-result.blockNumber+1n>=6n,`Wait for six canonical confirmations of ${tx.hash()} before launching another funded campaign.`);storage.removeItem(receiptKey);
  }
  check(protocol.cellOutput.type?.eq(runtime.protocol.typeScript)&&protocol.cellOutput.lock.eq(runtime.sources.protocolManifest.protocolLockScript as ccc.ScriptLike)&&ccc.hexFrom(ProtocolData.encode(data))===protocol.outputData,"The current Protocol is outside this independent QA scope.");
  const codes=data.protocol_config.script_code_hashes;
  for(const [name,value]of [["ckboostProtocolType",codes.ckb_boost_protocol_type_code_hash],["ckboostProtocolLock",codes.ckb_boost_protocol_lock_code_hash],["ckboostCampaignType",codes.ckb_boost_campaign_type_code_hash],["ckboostFundingLock",codes.ckb_boost_funding_lock_code_hash]]as const)check(runtime.current.testnet[name]?.typeHash===ccc.hexFrom(value),"A campaign funding executable differs from the reviewed QA deployment.");
  const assets=await creationRewardCatalog(data),summary=summarizeCreationRewards(quests,assets);guard();
  check(summary.valid,Object.values(summary.errors)[0]??"Complete the reward fields before publishing.");
  const {QA_UDT_TYPE_SCRIPT,QA_UDT_CODE_PIN,QA_UDT_TOKEN_TYPE_HASH}=await import("./qa-udt-setup");guard();
  const scripts=new Map<string,ccc.ScriptLike>([[QA_UDT_TOKEN_TYPE_HASH,QA_UDT_TYPE_SCRIPT]]);
  const pins=[...(["ckboostProtocolType","ckboostProtocolLock","ckboostCampaignType","ckboostFundingLock"]as const).map(name=>{const p=runtime.current.testnet[name];check(p?.dataHash&&p.typeHash&&p.contractSize,"The QA funding code pin is incomplete.");return {outPoint:{txHash:p.transactionHash as ccc.Hex,index:p.index},typeHash:p.typeHash,dataHash:p.dataHash,byteLength:p.contractSize};}),...summary.rows.some(row=>row.asset.id!=="ckb")?[QA_UDT_CODE_PIN]:[]];
  const verifyPins=async()=>{
    guard();const tip=await client.getTipHeader();guard();
    await Promise.all(pins.map(async pin=>{
      const live=await client.getCellLiveNoCache(pin.outPoint,true,true);guard();
      check(live?.cellOutput.type?.hash()===pin.typeHash&&ccc.hashCkb(live.outputData)===pin.dataHash&&ccc.bytesFrom(live.outputData).length===pin.byteLength,`A pinned QA campaign funding executable changed or was spent: ${pin.typeHash}.`);
      const parent=await client.getTransactionNoCache(pin.outPoint.txHash);guard();
      check(parent?.status==="committed"&&parent.blockNumber!=null&&parent.blockHash&&parent.transaction.hash()===pin.outPoint.txHash,"A funding executable has no committed canonical parent.");
      const header=await client.getHeaderByNumberNoCache(parent.blockNumber);guard();
      const index=Number(ccc.numFrom(pin.outPoint.index));
      check(header?.hash===parent.blockHash&&tip.number-parent.blockNumber+1n>=6n&&parent.transaction.outputs[index]?.eq(live.cellOutput)&&parent.transaction.outputsData[index]===live.outputData,"A funding executable is not six-confirmed or its parent differs.");
    }));
  };
  const fresh=async()=>{
    guard();const [current,address]=await Promise.all([fetchProtocolCell(client),signer.getRecommendedAddressObj()]);guard();
    check(address.script.eq(actor)&&same(current??undefined,protocol),"The wallet, reward allowlist or Protocol changed. Review this campaign again.");
    const hash=actor.hash();check(data.protocol_config.admin_lock_hash_vec.some(h=>ccc.hexFrom(h)===hash)||data.endorsers_whitelist.some(e=>ccc.hexFrom(e.endorser_lock_hash)===hash),"Campaign creation access is no longer available.");await verifyPins();guard();
  };
  await fresh();
  const protectedOutputs:{index:number;output:ccc.CellOutput;data:ccc.Hex}[]=[],selected:ccc.Cell[]=[];
  let campaignType:ccc.Script|undefined,campaignData:ccc.Hex|undefined,campaignOutput:ccc.CellOutput|undefined,sendStarted=false;
  const funding:CampaignCreationFunding={
    async addToTransaction(tx){
      await fresh();check(!protectedOutputs.length,"Funding is already attached to this transaction.");
      const matches=tx.outputs.flatMap((o,i)=>o.type?.codeHash===ccc.hexFrom(codes.ckb_boost_campaign_type_code_hash)?[i]:[]);check(matches.length===1,"Expected one complete QA campaign output.");
      const i=matches[0];campaignType=tx.outputs[i].type!;campaignData=tx.outputsData[i];campaignOutput=ccc.CellOutput.fromBytes(tx.outputs[i].toBytes());
      check(ConnectedTypeID.decode(campaignType.args).connected_key===REWARD_QA_PROTOCOL,"The campaign belongs to a different Protocol.");
      const encoded=CampaignData.decode(campaignData);check(encoded.quests.length===quests.length&&quests.every(q=>{const actual=encoded.quests.find(v=>Number(v.quest_id)===q.id);return actual&&ccc.hexFrom(CampaignData.encode({...encoded,quests:[actual]}))===ccc.hexFrom(CampaignData.encode({...encoded,quests:[{...actual,rewards_on_completion:creationQuestRewardAssets(q.id,summary,scripts)}]}));}),"The on-chain reward definitions differ from the reviewed reward amounts.");
      const lock=ccc.Script.from({codeHash:codes.ckb_boost_funding_lock_code_hash,hashType:protocol.cellOutput.lock.hashType,args:campaignType.hash()});
      const add=(output:ccc.CellOutput,outputData:ccc.Hex)=>{const index=tx.outputs.length;tx.addOutput(output,outputData);protectedOutputs.push({index,output:ccc.CellOutput.fromBytes(output.toBytes()),data:outputData});};
      for(const [asset,total]of summary.totals){
        if(total===0n)continue;
        if(asset==="ckb"){
          const minimum=ccc.CellOutput.from({lock},"0x").capacity;check(total>=minimum,`Upfront native funding must be at least ${minimum/100_000_000n} tCKB, or use zero upfront submissions and fund later.`);
          add(ccc.CellOutput.from({lock,capacity:total},"0x"),"0x");continue;
        }
        const script=ccc.Script.from(scripts.get(asset)!);let balance=0n,count=0;
        for await(const candidate of client.findCells({script:actor,scriptType:"lock",scriptSearchMode:"exact",filter:{script},withData:true})){
          guard();check(++count<=64,"Token input selection exceeded its bounded cell scan. Consolidate this wallet’s token cells first.");
          if(!candidate.cellOutput.type?.eq(script)||!candidate.cellOutput.lock.eq(actor)||tx.inputs.some(input=>input.previousOutput.eq(candidate.outPoint)))continue;
          check(ccc.bytesFrom(candidate.outputData).length===16,"Only canonical uint128 QA token cells may fund this campaign.");
          const live=await client.getCellLiveNoCache(candidate.outPoint,true,true);guard();check(same(live,candidate),"A selected QA token input is stale. Refresh before funding.");
          selected.push(candidate);balance+=ccc.numLeFromBytes(candidate.outputData);check(balance<=CREATION_TOKEN_MAX,"The selected QA token inputs exceed uint128.");if(balance>=total)break;
        }
        check(balance>=total,"Insufficient QAUDT in this wallet for the reviewed upfront funding.");
        for(const input of selected.filter(c=>c.cellOutput.type?.eq(script)))tx.inputs.push(ccc.CellInput.from({previousOutput:input.outPoint}));
        const amount=ccc.hexFrom(ccc.numLeToBytes(total,16));add(ccc.CellOutput.from({lock,type:script},amount),amount);
        // Return all remaining tokens, including zero; retain wallet token-cell
        // storage rather than using it as an implicit source of native rewards.
        const change=ccc.hexFrom(ccc.numLeToBytes(balance-total,16));add(ccc.CellOutput.from({lock:actor,type:script},change),change);
        tx.addCellDeps({outPoint:QA_UDT_CODE_PIN.outPoint,depType:"code"});
      }
      return protectedOutputs.map(o=>o.index);
    },
    guardSigner(base){
      const validate=async(raw:ccc.TransactionLike)=>{
        check(storage.getItem(receiptKey)===null,"A Fund & Launch submission is already saved. Check that transaction first.");
        await fresh();const tx=ccc.Transaction.from(raw);guard();
        check(campaignType&&campaignData,"Campaign rewards have not been attached.");
        const outputs=tx.outputs.flatMap((o,i)=>o.type?.eq(campaignType!)?[i]:[]);check(outputs.length===1&&tx.outputs[outputs[0]].eq(campaignOutput!)&&tx.outputsData[outputs[0]]===campaignData,"The campaign owner, storage or reward definitions changed before signing.");
        check(protectedOutputs.every(p=>tx.outputs[p.index]?.eq(p.output)&&tx.outputsData[p.index]===p.data),"Upfront reward funding or token change was altered during fee completion. Nothing may be signed or submitted.");
        const refs=new Set(tx.inputs.map(i=>key(i.previousOutput)));check(refs.size===tx.inputs.length&&selected.every(c=>refs.has(key(c.outPoint))),"QA token inputs were duplicated or removed.");
        let inputCapacity=0n;
        for(const input of tx.inputs){const cell=await client.getCellLiveNoCache(input.previousOutput,true,true);guard();check(cell&&cell.cellOutput.lock.eq(actor),"Fund & Launch may consume only this wallet’s own inputs.");inputCapacity+=cell.cellOutput.capacity;if(cell.cellOutput.type)check(selected.some(c=>same(cell,c)),"An unrelated token or application input was added to Fund & Launch.");else check(cell.outputData==="0x","A nonempty wallet cell may not fund this campaign.");}
        check(tx.outputs.every((o,i)=>i===outputs[0]||protectedOutputs.some(p=>p.index===i)||o.lock.eq(actor)&&!o.type&&tx.outputsData[i]==="0x"),"An unexpected funding recipient or asset was added.");
        const fee=inputCapacity-tx.getOutputsCapacity();check(fee>0n&&fee<=100_000_000n,"The Fund & Launch network fee exceeds its one-tCKB limit.");
      };
      let submittedHash:ccc.Hex|undefined;
      const wrappedClient=new Proxy(client,{get(target,key,receiver){
        if(key==="sendTransactionNoCache")return async(...args:Parameters<ccc.Client["sendTransactionNoCache"]>)=>{
          check(!sendStarted,"A Fund & Launch broadcast was already attempted. Check that transaction first.");await validate(args[0]);guard();
          check(storage.getItem(receiptKey)===null,"A Fund & Launch submission is already saved. Check that transaction first.");
          const tx=ccc.Transaction.from(args[0]),raw=JSON.stringify({schema:"ckboost-qa-creation-funding-attempt/v1",profileHash:REWARD_QA_PROFILE,actor:actor.hash(),transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes())});
          storage.setItem(receiptKey,raw);check(storage.getItem(receiptKey)===raw,"The signed Fund & Launch receipt could not be saved. Nothing was submitted.");
          sendStarted=true;submittedHash=tx.hash();onSubmissionAttempt?.(submittedHash);return target.sendTransactionNoCache(...args);
        };
        if(key==="sendTransaction")return (...args:Parameters<ccc.Client["sendTransaction"]>)=>target.sendTransaction.apply(receiver,args);
        const value=Reflect.get(target,key,target);return typeof value==="function"?value.bind(target):value;
      }});
      return new Proxy(base,{get(target,key,receiver){
        if(key==="client")return wrappedClient;
        if(key==="sendTransaction")return async(...args:Parameters<ccc.Signer["sendTransaction"]>)=>{await validate(args[0]);try{return await target.sendTransaction.apply(receiver,args);}catch(error){if(submittedHash)throw Error(`Fund & Launch submission was attempted: ${submittedHash}. Check this transaction before retrying. ${error instanceof Error?error.message:""}`);throw error;}};
        const value=Reflect.get(target,key,target);return typeof value==="function"?value.bind(target):value;
      }});
    },
  };
  return {assets,summary,scripts,funding,fresh};
}
