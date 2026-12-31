import {ccc} from '@ckb-ccc/core';
import {makeCommunityUpgradedIsolatedRuntimeConfig,validateIsolatedRuntimeConfig} from './isolated-runtime.mjs';
import {COMMUNITY_RELEASE as release} from './community-release-pins.mjs';
import {COMMUNITY_CODE_NAMES as names} from './community-upgrade-runtime.mjs';
const check=(v,m)=>{if(!v)throw new Error(`QA community confirmation: ${m}`);};
const script=s=>({codeHash:s.codeHash,hashType:s.hashType,args:s.args});
export function communityUpgradeBundle(base,value,blockNumber){
 check(['ckboost-community-upgrade-prepared/v1','ckboost-community-upgrade-receipt/v1'].includes(value?.schema)&&value.profileHash===base.profileHash&&value.parentRevisionHash===base.revisionHash&&value.campaignTypeId===base.protocol.typeHash&&value.actorLockHash==='0xf3da4d6310b03c2c62f3ce5d6b1573da3432549b7e2faa78d84e4a6e7b245192'&&value.codes?.length===3&&value.transactionHex.length<1_300_000,'invalid saved release scope');
 const tx=ccc.Transaction.fromBytes(value.transactionHex),skeleton=tx.clone();check(tx.hash()===value.transactionHash&&ccc.hexFrom(tx.toBytes())===value.transactionHex,'saved transaction changed');
 [...names.map(n=>release.codes[n]),release.claimCode].forEach((pin,i)=>check(ccc.hashCkb(tx.outputsData[i])===pin.dataHash&&ccc.bytesFrom(tx.outputsData[i]).length===pin.byteLength,'unreviewed replacement executable'));
 check(tx.outputsData[4]==='0x','unexpected change data');skeleton.outputsData=tx.outputs.map(()=>'0x');
 return {schema:'ckboost-community-upgrade-confirmed/v1',network:'testnet',profileHash:base.profileHash,parentRevisionHash:base.revisionHash,protocolHash:base.protocol.typeHash,registryTypeHash:release.registryTypeHash,transactionHash:tx.hash(),transactionSkeletonHex:ccc.hexFrom(skeleton.toBytes()),blockNumber:ccc.numToHex(blockNumber),funds:value.funds,codes:names.map((name,i)=>{
  const old=value.codes[i],output=tx.outputs[i];check(old.name===name,'wrong code order');
  return{name,transactionHash:tx.hash(),index:ccc.numToHex(i),blockNumber:ccc.numToHex(blockNumber),typeHash:output.type?.hash(),typeScript:script(output.type),lockScript:script(output.lock),dataHash:release.codes[name].dataHash,byteLength:release.codes[name].byteLength,capacityShannons:output.capacity.toString(),consumedInput:ccc.hexFrom(tx.inputs[i].toBytes()),previous:{transactionHash:old.outPoint.txHash,index:old.outPoint.index,typeHash:ccc.Script.from(old.cellOutput.type).hash(),dataHash:old.dataHash,byteLength:old.byteLength,capacityShannons:ccc.numFrom(old.cellOutput.capacity).toString()}};
 }),claimCode:{transactionHash:tx.hash(),index:'0x3',blockNumber:ccc.numToHex(blockNumber),typeScript:script(tx.outputs[3].type),dataHash:release.claimCode.dataHash,byteLength:release.claimCode.byteLength}};
}
/** Read-only: proves full signed bytes, canonical input parents and all four
 * live code outputs. It never signs, sends, writes files or changes selection. */
export async function confirmCommunityUpgrade(base,receipt,client){
 base=validateIsolatedRuntimeConfig(base);check(base.schema==='ckboost-isolated-testnet-runtime/v5'&&client.addressPrefix==='ckt'&&client.url.replace(/\/$/,'')===base.rpcUrl.replace(/\/$/,''),'use the exact v5 QA parent and Testnet client');
 makeCommunityUpgradedIsolatedRuntimeConfig(base,communityUpgradeBundle(base,receipt,1n));
 const parent=await client.getTransactionNoCache(receipt.transactionHash);check(parent?.status==='committed'&&parent.blockNumber!=null&&parent.blockHash&&parent.transaction.hash()===receipt.transactionHash&&ccc.hexFrom(parent.transaction.toBytes())===receipt.transactionHex,'the exact signed release is not committed');
 const [header,tip]=await Promise.all([client.getHeaderByNumberNoCache(parent.blockNumber),client.getTipHeader()]);check(header?.hash===parent.blockHash&&tip.number-parent.blockNumber+1n>=6n,'six canonical release confirmations are required');
 await Promise.all(parent.transaction.inputs.map(async(input,i)=>{
  const p=await client.getTransactionNoCache(input.previousOutput.txHash);check(p?.status==='committed'&&p.blockNumber!=null&&p.blockHash&&p.transaction.hash()===input.previousOutput.txHash,'a code/funding parent is unavailable');
  const h=await client.getHeaderByNumberNoCache(p.blockNumber);check(h?.hash===p.blockHash,'a code/funding parent is not canonical');
  const old=i<3?receipt.codes[i]:receipt.funds,n=Number(input.previousOutput.index),output=p.transaction.outputs[n],data=p.transaction.outputsData[n];check(output?.eq(ccc.CellOutput.from(old.cellOutput))&&(i<3?ccc.hashCkb(data)===old.dataHash&&ccc.bytesFrom(data).length===old.byteLength:data==='0x'),'a consumed code/funding snapshot differs from its canonical parent');
 }));
 await Promise.all([0,1,2,3].map(async index=>{const live=await client.getCellLiveNoCache({txHash:receipt.transactionHash,index},true,true);check(live?.cellOutput.eq(parent.transaction.outputs[index])&&live.outputData===parent.transaction.outputsData[index],'all four reviewed code outputs must remain live');}));
 const bundle=communityUpgradeBundle(base,receipt,parent.blockNumber),runtime=makeCommunityUpgradedIsolatedRuntimeConfig(base,bundle);return {bundle,runtime,confirmations:Number(tip.number-parent.blockNumber+1n)};
}
