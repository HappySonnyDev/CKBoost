import {readFileSync}from'node:fs';
import path from'node:path';
import {ccc}from'@ckb-ccc/connector-react';
import base from'@/config/qa/ckboost-testnet-admin-v4.json';
import release from'@/config/reviewer-access-release.json';
import {workflowOperatorLock,workflowWalletDeps,workflowCellJson}from'../reward-workflow-code';
import type {ReviewerUpgradePrepared,ReviewerUpgradeReceipt}from'../reviewer-access-upgrade';
export const upgradeNames=['ckboostProtocolLock','ckboostCampaignType']as const;
export function reviewerUpgradeFixture(){
 const runtime=JSON.parse(JSON.stringify(base)),owner=workflowOperatorLock(),bytes=Object.fromEntries(upgradeNames.map(n=>[n,new Uint8Array(readFileSync(path.join(process.cwd(),'public',release.codes[n].path)))]))as Record<typeof upgradeNames[number],Uint8Array>;
 const codes=upgradeNames.map((name,index)=>{const p=runtime.current.testnet[name],source=index?runtime.sources.codeUpgradeManifests.campaignType:runtime.sources.adminUpgradeBundle.financial.protocolLock;return{name,outPoint:{txHash:p.transactionHash as ccc.Hex,index:p.index},cellOutput:{capacity:source.capacityShannons,lock:source.lockScript,type:source.typeScript},dataHash:p.dataHash as ccc.Hex,byteLength:p.contractSize};});
 const fundParent=ccc.Transaction.from({inputs:[{previousOutput:{txHash:'0x'+'ef'.repeat(32),index:0}}],outputs:[{capacity:2_000_000_000_000n,lock:owner}],outputsData:['0x']}),fund=ccc.Cell.from({outPoint:{txHash:fundParent.hash(),index:0},cellOutput:fundParent.outputs[0],outputData:'0x'});
 const outputs=codes.map((p,i)=>ccc.CellOutput.from({lock:owner,type:p.cellOutput.type},bytes[upgradeNames[i]])),old=codes.reduce((n,p)=>n+BigInt(p.cellOutput.capacity),0n),growth=outputs.reduce((n,p)=>n+p.capacity,0n)-old;
 const tx=ccc.Transaction.from({inputs:[...codes.map(c=>({previousOutput:c.outPoint})),{previousOutput:fund.outPoint}],outputs:[...outputs,{lock:owner,capacity:fund.cellOutput.capacity-growth-1_000_000n}],outputsData:[...upgradeNames.map(n=>ccc.hexFrom(bytes[n])),'0x'],cellDeps:workflowWalletDeps(),witnesses:[ccc.hexFrom(ccc.WitnessArgs.from({lock:new Uint8Array(85)}).toBytes()),'0x','0x']});
 const prepared:ReviewerUpgradePrepared={schema:'ckboost-reviewer-upgrade-prepared/v2',profileHash:runtime.profileHash,campaignTypeId:runtime.protocol.typeHash,actorLockHash:owner.hash(),transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes()),codes,funds:workflowCellJson(fund),growthShannons:growth.toString(),feeShannons:'1000000',maxTransactionBytes:500000};
 const receipt:ReviewerUpgradeReceipt={...prepared,schema:'ckboost-reviewer-upgrade-receipt/v2',phase:'broadcast-attempted'};
 return{runtime,owner,bytes,codes,fund,fundParent,tx,prepared,receipt};
}
