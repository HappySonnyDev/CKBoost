/** Read-only confirmer for the two dedicated QA reviewer authorization cells.
 * Never signs, sends or activates a runtime. Output requires an explicit path. */
import {ccc} from '@ckb-ccc/core';
import {makeReviewerUpgradedIsolatedRuntimeConfig,validateIsolatedRuntimeConfig} from './isolated-runtime.mjs';
import {REVIEWER_ACCESS_RELEASE as release} from './reviewer-access-release-pins.mjs';
const names=['ckboostProtocolLock','ckboostCampaignType'];
const check=(ok,message)=>{if(!ok)throw Error(`QA reviewer confirmation: ${message}`);};
const script=s=>({codeHash:s.codeHash,hashType:s.hashType,args:s.args});
export function reviewerUpgradeBundle(base,receipt,blockNumber){
 check(receipt?.schema==='ckboost-reviewer-upgrade-receipt/v2'&&['signed','broadcast-attempted'].includes(receipt.phase)&&receipt.profileHash===base.profileHash&&receipt.campaignTypeId===base.protocol.typeHash&&receipt.codes?.length===2,'wrong receipt scope');
 const tx=ccc.Transaction.fromBytes(receipt.transactionHex),skeleton=tx.clone();check(tx.hash()===receipt.transactionHash&&ccc.hexFrom(tx.toBytes())===receipt.transactionHex,'saved transaction bytes or hash changed');
 names.forEach((name,i)=>check(ccc.hashCkb(tx.outputsData[i])===release.codes[name].dataHash&&ccc.bytesFrom(tx.outputsData[i]).length===release.codes[name].byteLength,'replacement ELF differs from the reviewed release'));check(tx.outputsData[2]==='0x','unexpected change data');skeleton.outputsData=['0x','0x','0x'];
 return {schema:'ckboost-reviewer-upgrade-confirmed/v2',network:'testnet',parentProfileHash:base.profileHash,protocolTypeHash:base.protocol.typeHash,registryTypeHash:release.registryTypeHash,transactionHash:receipt.transactionHash,transactionSkeletonHex:ccc.hexFrom(skeleton.toBytes()),blockNumber:ccc.numToHex(blockNumber),funds:receipt.funds,codes:names.map((name,i)=>{
  const previous=receipt.codes[i],output=tx.outputs[i];check(previous.name===name,'wrong code order');
  return{name,transactionHash:tx.hash(),index:ccc.numToHex(i),blockNumber:ccc.numToHex(blockNumber),typeHash:output.type?.hash(),typeScript:script(output.type),lockScript:script(output.lock),dataHash:ccc.hashCkb(tx.outputsData[i]),byteLength:ccc.bytesFrom(tx.outputsData[i]).length,capacityShannons:output.capacity.toString(),consumedInput:ccc.hexFrom(tx.inputs[i].toBytes()),previous:{transactionHash:previous.outPoint.txHash,index:previous.outPoint.index,typeHash:ccc.Script.from(previous.cellOutput.type).hash(),dataHash:previous.dataHash,byteLength:previous.byteLength,capacityShannons:ccc.numFrom(previous.cellOutput.capacity).toString()}};
 })};
}
export async function confirmReviewerUpgrade(base,receipt,client){
 base=validateIsolatedRuntimeConfig(base);check(base.schema==='ckboost-isolated-testnet-runtime/v4'&&base.profileHash===release.profileHash&&client.addressPrefix==='ckt'&&client.url.replace(/\/$/,'')===base.rpcUrl.replace(/\/$/,''),'use the exact v4 QA parent and fixed Testnet client');
 // Validate the closed body before trusting any node response.
 makeReviewerUpgradedIsolatedRuntimeConfig(base,reviewerUpgradeBundle(base,receipt,1n));
 const result=await client.getTransactionNoCache(receipt.transactionHash);
 check(result?.status==='committed'&&result.blockNumber!=null&&result.blockHash&&result.transaction.hash()===receipt.transactionHash&&ccc.hexFrom(result.transaction.toBytes())===receipt.transactionHex,'the exact signed transaction is not committed');
 const tx=result.transaction,[header,tip]=await Promise.all([client.getHeaderByNumberNoCache(result.blockNumber),client.getTipHeader()]);
 check(header?.hash===result.blockHash&&tip.number-result.blockNumber+1n>=6n,'six canonical upgrade confirmations are required');
 await Promise.all(tx.inputs.map(async(input,i)=>{
  const parent=await client.getTransactionNoCache(input.previousOutput.txHash);check(parent?.status==='committed'&&parent.blockNumber!=null&&parent.blockHash&&parent.transaction.hash()===input.previousOutput.txHash,'an input parent is not committed');
  const h=await client.getHeaderByNumberNoCache(parent.blockNumber);check(h?.hash===parent.blockHash&&tip.number-parent.blockNumber+1n>=6n,'an input parent is not canonical');
  const index=Number(input.previousOutput.index),output=parent.transaction.outputs[index],data=parent.transaction.outputsData[index];
  const expected=i<2?receipt.codes[i]:receipt.funds;check(output?.eq(ccc.CellOutput.from(expected.cellOutput)),'input capacity, owner or TypeID differs from the saved review');
  check(i<2?ccc.hashCkb(data)===expected.dataHash&&ccc.bytesFrom(data).length===expected.byteLength:data==='0x','input bytes differ from the saved review');
 }));
 await Promise.all(names.map(async(_,index)=>{const live=await client.getCellLiveNoCache({txHash:receipt.transactionHash,index},true,true);check(live?.cellOutput.eq(tx.outputs[index])&&live.outputData===tx.outputsData[index],'both exact replacement code outputs must still be live');}));
 const bundle=reviewerUpgradeBundle(base,receipt,result.blockNumber),runtime=makeReviewerUpgradedIsolatedRuntimeConfig(base,bundle);
 return {bundle,runtime,confirmations:Number(tip.number-result.blockNumber+1n)};
}
