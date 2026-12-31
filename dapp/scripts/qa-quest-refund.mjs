#!/usr/bin/env node
// Confirm a single QA code update by its public transaction hash. No signing,
// submission, RPC endpoint overrides or changes to shared deployment files.
import { promises as fs, constants } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ccc } from "@ckb-ccc/core";
import { validateIsolatedRuntimeConfig } from "../lib/ckb/isolated-runtime.mjs";
import { deriveFundingUpgradedRuntime } from "../lib/ckb/qa-funding-upgrade-runtime.mjs";
import { QA_FUNDING_RELEASE as release } from "../lib/ckb/qa-funding-release-pins.mjs";

const app=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const folder=path.join(app,".qa-local/reviewer-upgrade");
const selection=path.join(folder,"active-runtime.json");
const check=(value,why)=>{if(!value)throw Error(why);};
async function selected(){
  check(await fs.realpath(folder)===folder,"Expected a local independent QA directory.");
  const file=await fs.open(selection,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{
    const stat=await file.stat();
    check(stat.isFile() && stat.size<250000,"Invalid QA runtime file.");
    const r=validateIsolatedRuntimeConfig(JSON.parse(await file.readFile("utf8")));
    check(r.network==="testnet" && r.rpcUrl==="https://testnet.ckbapp.dev/" &&
      r.revisionHash===release.parentRevisionHash && !r.fundingReclaim,"The exact independent QA parent must be selected.");
    return r;
  }finally{await file.close();}
}

export async function confirmedFundingProfile(base,hash,client) {
  check(/^0x[0-9a-f]{64}$/.test(hash) && client.addressPrefix==="ckt" &&
    client.url.replace(/\/$/,"")===base.rpcUrl.replace(/\/$/,""),"Expected a QA Testnet hash and node.");
  async function canonical(txHash) {
    const record=await client.getTransactionNoCache(txHash);
    check(record?.status==="committed" && record.transaction.hash()===txHash && record.blockNumber!=null && record.blockHash,
      "The transaction is not confirmed. Check this same hash later.");
    const header=await client.getHeaderByNumberNoCache(record.blockNumber);
    check(header?.hash===record.blockHash,"Not in the canonical chain.");
    return record;
  }
  const record=await canonical(hash), tx=record.transaction;
  const old=base.current.testnet.ckboostFundingLock;
  check(tx.inputs.length===2 && tx.outputs.length===2 && tx.inputs[0].previousOutput.eq({txHash:old.transactionHash,index:old.index}),
    "Expected the dedicated QA code cell and one fee input.");
  const [code,funds]=await Promise.all(tx.inputs.map(async input=>{
    const point=input.previousOutput,parent=await canonical(point.txHash), i=Number(point.index);
    check(parent.blockNumber<=record.blockNumber && parent.transaction.outputs[i],"Unknown transaction input.");
    return ccc.Cell.from({outPoint:point,cellOutput:parent.transaction.outputs[i],outputData:parent.transaction.outputsData[i]});
  }));
  check(code.cellOutput.type?.hash()===old.typeHash && ccc.hashCkb(code.outputData)===old.dataHash &&
    BigInt(base.communityAuthorization.codes[2].capacityShannons)===code.cellOutput.capacity &&
    code.cellOutput.lock.eq(funds.cellOutput.lock) && !funds.cellOutput.type && funds.outputData==="0x",
    "The source code, fee input or account changed.");
  const script=funds.cellOutput.lock, skeleton=tx.clone();
  skeleton.outputsData=["0x","0x"];
  const bundle={
    schema:"ckboost-qa-funding-upgrade-confirmed/v1",network:"testnet",profileHash:base.profileHash,
    protocolHash:base.protocol.typeHash,parentRevisionHash:base.revisionHash,transactionHash:hash,
    blockNumber:String(record.blockNumber),transactionSkeletonHex:ccc.hexFrom(skeleton.toBytes()),
    funds:{outPoint:{txHash:funds.outPoint.txHash,index:String(funds.outPoint.index)},
      cellOutput:{capacity:String(funds.cellOutput.capacity),lock:{codeHash:script.codeHash,hashType:script.hashType,args:script.args}},outputData:"0x"},
    dataHash:release.dataHash,byteLength:release.byteLength,
  };
  const bytes=await fs.readFile(path.join(app,"public",release.path));
  check(tx.outputsData[0]===ccc.hexFrom(bytes) && tx.outputsData[1]==="0x","The live executable differs from the reviewed build.");
  const runtime=deriveFundingUpgradedRuntime(base,bundle,bytes);
  validateIsolatedRuntimeConfig(runtime);
  await Promise.all(["ckboostFundingLock","ckboostProtocolLock","ckboostTippingType","ckboostCampaignType"].map(async name=>{
    const pin=runtime.current.testnet[name];
    const live=await client.getCellLiveNoCache({txHash:pin.transactionHash,index:pin.index},true,true);
    check(live?.cellOutput.type?.hash()===pin.typeHash && ccc.hashCkb(live.outputData)===pin.dataHash &&
      ccc.bytesFrom(live.outputData).length===pin.contractSize && (name!=="ckboostFundingLock" || live.cellOutput.eq(tx.outputs[0])),
    "A reviewed QA code cell is not live.");
  }));
  const [again,tip]=await Promise.all([canonical(hash),client.getTipHeader()]);
  const confirmations=Number(tip.number-record.blockNumber+1n);
  check(again.blockHash===record.blockHash && ccc.hexFrom(again.transaction.toBytes())===ccc.hexFrom(tx.toBytes()) &&
    confirmations>=6,"Wait for six canonical confirmations of the exact signed transaction.");
  return {runtime,bundle,confirmations};
}

export async function main([mode,hash,...rest]) {
  check(["check","activate"].includes(mode) && !rest.length && /^0x[0-9a-f]{64}$/.test(hash),
    "Expected check or activate and the public QA transaction hash.");
  const base=await selected();
  const client=new ccc.ClientPublicTestnet({url:base.rpcUrl,fallbacks:[],timeout:20000});
  const {runtime,bundle,confirmations}=await confirmedFundingProfile(base,hash,client);
  if(mode==="activate"){
    const confirmed=path.join(folder,"confirmed");
    check(await fs.realpath(confirmed)===confirmed,"Expected the local confirmations directory.");
    const dir=path.join(confirmed,runtime.revisionHash.slice(2));
    await fs.mkdir(dir,{recursive:true,mode:0o700});
    check(await fs.realpath(dir)===dir,"Invalid local revision folder.");
    for(const [name,value] of [["runtime-config.json",runtime],["confirmation.json",bundle],["previous.json",base]]){
      const file=path.join(dir,name),raw=JSON.stringify(value,null,2)+"\n";
      try{await fs.writeFile(file,raw,{flag:"wx",mode:0o600,flush:true});}
      catch(e){if(e.code!=="EEXIST" || await fs.readFile(file,"utf8")!==raw)throw e;}
    }
    const tmp=path.join(folder,"quest-refund-"+process.pid+"-"+Date.now()+".json");
    await fs.writeFile(tmp,JSON.stringify(runtime,null,2)+"\n",{flag:"wx",mode:0o600,flush:true});
    check((await selected()).revisionHash===base.revisionHash,"The selected local profile changed.");
    await fs.rename(tmp,selection);
  }
  return {hash,confirmations,localSelectionChanged:mode==="activate",revisionHash:runtime.revisionHash};
}
if(process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)
  main(process.argv.slice(2)).then(console.log).catch(e=>{console.error(e.message);process.exitCode=1;});
