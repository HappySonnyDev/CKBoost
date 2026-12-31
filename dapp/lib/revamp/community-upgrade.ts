import {ccc} from '@ckb-ccc/connector-react';
import {COMMUNITY_RELEASE as release, COMMUNITY_POOL_MAX_TRANSACTION_BYTES, COMMUNITY_POOL_TRANSACTION_OVERHEAD} from '@/lib/ckb/community-release-pins.mjs';
import {communityUpgradeBundle,confirmCommunityUpgrade} from '@/lib/ckb/community-upgrade-confirmation.mjs';
import {makeCommunityUpgradedIsolatedRuntimeConfig} from '@/lib/ckb/isolated-runtime.mjs';
import {assertRewardQaRuntime,REWARD_QA_PROTOCOL,REWARD_QA_PROFILE} from './reward-qa-scope';
import {createWorkflowSignedAction} from './reward-workflow-signed-action';
import {openCommunityReceiptStorage} from './community-receipt-storage';
import {workflowOperatorLock,workflowWalletDeps,workflowCellJson} from './reward-workflow-code';
import {withProfileDeadline} from './profile-model';
import type {WorkflowDeploymentCell,WorkflowDeploymentStorage} from './reward-workflow-deployment';
const NAMES=['ckboostProtocolLock','ckboostTippingType','ckboostFundingLock'] as const,FEE=1_000_000n;
type Name=typeof NAMES[number];
type Code={name:Name;outPoint:{txHash:ccc.Hex;index:string};cellOutput:WorkflowDeploymentCell['cellOutput'];dataHash:ccc.Hex;byteLength:number};
export interface CommunityUpgradePrepared{schema:'ckboost-community-upgrade-prepared/v1';profileHash:string;parentRevisionHash:string;campaignTypeId:string;actorLockHash:ccc.Hex;transactionHash:ccc.Hex;transactionHex:ccc.Hex;codes:Code[];funds:WorkflowDeploymentCell;growthShannons:string;feeShannons:string;maxTransactionBytes:number}
export interface CommunityUpgradeReceipt extends Omit<CommunityUpgradePrepared,'schema'>{schema:'ckboost-community-upgrade-receipt/v1';phase:'signed'|'broadcast-attempted'}
const check:(v:unknown,m:string)=>asserts v=(v,m)=>{if(!v)throw new Error(m);};
function runtime(){const r=assertRewardQaRuntime();check(r.schema==='ckboost-isolated-testnet-runtime/v5'&&r.revisionHash===release.parentRevisionHash&&release.verified,'This release requires the exact reviewed independent QA v5 parent.');return r;}
export function validateCommunityUpgrade(value:CommunityUpgradePrepared|CommunityUpgradeReceipt){
 const r=runtime(),tx=ccc.Transaction.fromBytes(value.transactionHex),bundle=communityUpgradeBundle(r,value,1n);makeCommunityUpgradedIsolatedRuntimeConfig(r,bundle);
 check(value.feeShannons===FEE.toString()&&Number.isSafeInteger(value.maxTransactionBytes)&&value.maxTransactionBytes>0&&value.maxTransactionBytes<=COMMUNITY_POOL_MAX_TRANSACTION_BYTES&&tx.toBytes().length+COMMUNITY_POOL_TRANSACTION_OVERHEAD<=value.maxTransactionBytes,'The reviewed fee or Testnet size budget changed.');
 const growth=tx.outputs.slice(0,4).reduce((n,c)=>n+c.capacity,0n)-value.codes.reduce((n,c)=>n+ccc.CellOutput.from(c.cellOutput).capacity,0n);check(growth.toString()===value.growthShannons,'The reviewed code storage changed.');return {tx,funds:ccc.Cell.from(value.funds)};
}
async function networkLimit(client:ccc.Client){
 const r=runtime();check(client.addressPrefix==='ckt'&&client.url.replace(/\/$/,'')===r.rpcUrl.replace(/\/$/,''),'Use only the fixed independent QA Testnet client.');
 const response=await fetch(r.rpcUrl,{method:'POST',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'get_consensus',params:[]}),signal:AbortSignal.timeout(12000)});check(response.ok,'The Testnet size limit could not be read.');const data=await response.json();check(data.id===1&&!data.error&&/^0x[0-9a-f]+$/i.test(data.result?.max_block_bytes),'Invalid Testnet consensus size limit.');return Math.min(Number(BigInt(data.result.max_block_bytes)),COMMUNITY_POOL_MAX_TRANSACTION_BYTES);
}
async function fresh(signer:ccc.Signer,value:CommunityUpgradePrepared|CommunityUpgradeReceipt,guard:()=>boolean){
 check(guard(),'The operation changed.');const {tx,funds}=validateCommunityUpgrade(value),owner=workflowOperatorLock(),client=signer.client;check((await signer.getRecommendedAddressObj()).script.eq(owner)&&await networkLimit(client)===value.maxTransactionBytes,'Connect Account 1 with the reviewed Testnet client.');
 const parents=new Map<string,ReturnType<ccc.Client['getTransactionNoCache']>>(),tipPromise=withProfileDeadline(()=>client.getTipHeader(),undefined,20000);
 const parentFor=(hash:ccc.Hex)=>{let pending=parents.get(hash);if(!pending){pending=withProfileDeadline(()=>client.getTransactionNoCache(hash),undefined,20000);parents.set(hash,pending);}return pending;};
 await Promise.all(tx.inputs.map(async(point,i)=>{
  check(guard(),'The wallet or operation changed.');const old=i<3?value.codes[i]:{cellOutput:workflowCellJson(funds).cellOutput,dataHash:ccc.hashCkb('0x'),byteLength:0};
  const [live,parent]=await Promise.all([withProfileDeadline(()=>client.getCellLiveNoCache(point.previousOutput,true,true),undefined,20000),parentFor(point.previousOutput.txHash)]);const n=Number(point.previousOutput.index);
  check(live?.cellOutput.eq(ccc.CellOutput.from(old.cellOutput))&&ccc.hashCkb(live.outputData)===old.dataHash&&ccc.bytesFrom(live.outputData).length===old.byteLength&&parent?.status==='committed'&&parent.blockNumber!=null&&parent.transaction.hash()===point.previousOutput.txHash&&parent.transaction.outputs[n]?.eq(live.cellOutput)&&parent.transaction.outputsData[n]===live.outputData,'A reviewed QA code or funding input changed.');
  const [header,tip]=await Promise.all([withProfileDeadline(()=>client.getHeaderByNumberNoCache(parent.blockNumber!),undefined,20000),tipPromise]);check(header?.hash===parent.blockHash&&tip.number-parent.blockNumber+1n>=6n,'Wait for six canonical input confirmations.');
 }));
 check(guard()&&(await signer.getRecommendedAddressObj()).script.eq(owner)&&signer.client===client,'The signing wallet changed.');return tx;
}
async function proveFundingSpent(signer:ccc.Signer,receipt:CommunityUpgradeReceipt,guard:()=>boolean){
 const {tx,funds}=validateCommunityUpgrade(receipt),client=signer.client,owner=workflowOperatorLock();
 const read=<T>(fn:()=>Promise<T>)=>withProfileDeadline(fn,undefined,20000);
 check((await signer.getRecommendedAddressObj()).script.eq(owner)&&
  client.addressPrefix==='ckt'&&client.url.replace(/\/$/,'')===runtime().rpcUrl.replace(/\/$/,''),'Connect Account 1 on the independent QA Testnet.');
 const [existing,parent,tip,live]=await Promise.all([
  read(()=>client.getTransactionNoCache(receipt.transactionHash)),
  read(()=>client.getTransactionNoCache(funds.outPoint.txHash)),
  read(()=>client.getTipHeader()),
  read(()=>client.getCellLiveNoCache(funds.outPoint,true,false)),
 ]);
 check(!existing||existing.status==='rejected','The saved deployment is already on the node. Check confirmation instead.');
 check(!live,'The saved funding input is still live. Use the saved signature.');
 const index=Number(funds.outPoint.index);
 check(parent?.status==='committed'&&parent.blockNumber!=null&&parent.transaction.hash()===funds.outPoint.txHash&&
  parent.transaction.outputs[index]?.eq(funds.cellOutput)&&parent.transaction.outputsData[index]==='0x','The saved funding input cannot be verified.');
 let cursor:string|undefined;
 for(let page=0;page<4;page++){
  check(guard(),'The wallet or operation changed.');
  const history=await read(()=>client.findTransactionsPaged({
   script:owner,scriptType:'lock',scriptSearchMode:'exact',groupByTransaction:true,
   filter:{blockRange:[parent.blockNumber!,tip.number+1n]},
  },'desc',32,cursor));
  const entries=history.transactions.filter(item=>item.txHash!==receipt.transactionHash&&item.cells.some(cell=>cell.isInput));
  for(let start=0;start<entries.length;start+=4){
   const spends=await Promise.all(entries.slice(start,start+4).map(item=>read(()=>client.getTransactionNoCache(item.txHash))));
   const spender=spends.find(result=>result?.status==='committed'&&result.blockNumber!=null&&result.transaction.inputs.some(input=>input.previousOutput.eq(funds.outPoint)));
   if(!spender)continue;
   const [header,saved,...codeCells]=await Promise.all([
    read(()=>client.getHeaderByNumberNoCache(spender.blockNumber!)),
    read(()=>client.getTransactionNoCache(receipt.transactionHash)),
    ...tx.inputs.slice(0,3).map(input=>read(()=>client.getCellLiveNoCache(input.previousOutput,true,false))),
   ]);
   check(guard()&&signer.client===client&&(await signer.getRecommendedAddressObj()).script.eq(owner),'The signing wallet changed.');
   check(header?.hash===spender.blockHash&&tip.number-spender.blockNumber!+1n>=6n&&(!saved||saved.status==='rejected')&&
    codeCells.every((cell,i)=>cell?.cellOutput.eq(ccc.CellOutput.from(receipt.codes[i].cellOutput))&&ccc.hashCkb(cell.outputData)===receipt.codes[i].dataHash),
    'Wait for canonical funding-spend confirmation and verify the three original QA code cells.');
   return;
  }
  if(history.transactions.length<32||history.lastCursor===cursor)break;
  cursor=history.lastCursor;
 }
 throw new Error('A different confirmed transaction spending the saved funding input could not be verified. Keep the saved receipt.');
}
export const communityUpgradeKey=()=>`ckboost:community-upgrade:v2:${REWARD_QA_PROFILE}:${release.parentRevisionHash}`;
export const communityUpgradeAction=createWorkflowSignedAction<CommunityUpgradePrepared,CommunityUpgradeReceipt>({
 receiptSchema:'ckboost-community-upgrade-receipt/v1',key:communityUpgradeKey,label:'Independent QA community contracts',
 maxReceiptChars:1_500_000,storageProbeChars:1_300_000,validate:validateCommunityUpgrade,fresh,proveInvalidated:proveFundingSpent,
 receipt:(v,hex)=>({...v,schema:'ckboost-community-upgrade-receipt/v1',phase:'signed',transactionHex:hex}),
});
export function loadCommunityUpgradeStorage(){
 return openCommunityReceiptStorage(communityUpgradeKey(),raw=>{
  communityUpgradeAction.read(REWARD_QA_PROTOCOL,workflowOperatorLock().hash(),{getItem:()=>raw});
 });
}
export async function prepareCommunityUpgrade(signer:ccc.Signer,bytes:Record<Name|'leaderboardClaim',Uint8Array>,guard:()=>boolean=()=>true,storage:WorkflowDeploymentStorage=localStorage):Promise<CommunityUpgradePrepared>{
 const r=runtime(),owner=workflowOperatorLock();check((await signer.getRecommendedAddressObj()).script.eq(owner),'Connect Account 1 to review this independent QA release.');check(!communityUpgradeAction.read(REWARD_QA_PROTOCOL,owner.hash(),storage),'A release signature is saved. Check it before preparing another transaction.');
 const maxTransactionBytes=await networkLimit(signer.client),cells=await Promise.all(NAMES.map(async name=>{const pin=r.current.testnet[name]!,cell=await withProfileDeadline(()=>signer.client.getCellLiveNoCache({txHash:pin.transactionHash as ccc.Hex,index:pin.index},true,true),undefined,20000);check(cell,'A QA code input is spent; recover the saved release first.');return cell;}));
 const first=ccc.CellInput.from({previousOutput:cells[0].outPoint}),claimType=ccc.Script.from({codeHash:'0x00000000000000000000000000000000000000000000000000545950455f4944',hashType:'type',args:ccc.hashTypeId(first,3)});
 const outputs=cells.map((c,i)=>{const out=ccc.CellOutput.from({lock:owner,type:c.cellOutput.type},bytes[NAMES[i]]);out.capacity=out.capacity>c.cellOutput.capacity?out.capacity:c.cellOutput.capacity;return out;});outputs.push(ccc.CellOutput.from({lock:owner,type:claimType},bytes.leaderboardClaim));
 const growth=outputs.reduce((n,c)=>n+c.capacity,0n)-cells.reduce((n,c)=>n+c.cellOutput.capacity,0n),minimum=ccc.CellOutput.from({lock:owner},'0x').capacity;let funds:ccc.Cell|undefined,count=0;
 const capacity=await withProfileDeadline(()=>signer.client.findCellsPaged({script:owner,scriptType:'lock',scriptSearchMode:'exact',withData:true,filter:{scriptLenRange:[0,1],outputDataLenRange:[0,1]}},'desc',100),undefined,20000);
 for(const c of capacity.cells){check(guard(),'The operation changed.');if(++count>100)break;if(c.cellOutput.lock.eq(owner)&&!c.cellOutput.type&&c.outputData==='0x'&&c.cellOutput.capacity>=growth+FEE+minimum){funds=c;break;}}
 check(funds,`Account 1 needs one plain input covering ${ccc.fixedPointToString(growth+FEE+minimum)} tCKB.`);
 const tx=ccc.Transaction.from({inputs:[...cells.map(c=>({previousOutput:c.outPoint})),{previousOutput:funds.outPoint}],outputs:[...outputs,{lock:owner,capacity:funds.cellOutput.capacity-growth-FEE}],outputsData:[...NAMES.map(n=>ccc.hexFrom(bytes[n])),ccc.hexFrom(bytes.leaderboardClaim),'0x'],cellDeps:workflowWalletDeps(),witnesses:[ccc.hexFrom(ccc.WitnessArgs.from({lock:new Uint8Array(85)}).toBytes()),'0x','0x','0x']});
 const value:CommunityUpgradePrepared={schema:'ckboost-community-upgrade-prepared/v1',profileHash:r.profileHash,parentRevisionHash:r.revisionHash!,campaignTypeId:REWARD_QA_PROTOCOL,actorLockHash:owner.hash(),transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes()),codes:cells.map((c,i)=>({name:NAMES[i],outPoint:{txHash:c.outPoint.txHash,index:ccc.numToHex(c.outPoint.index)},cellOutput:workflowCellJson(c).cellOutput,dataHash:ccc.hashCkb(c.outputData),byteLength:ccc.bytesFrom(c.outputData).length})),funds:workflowCellJson(funds),growthShannons:growth.toString(),feeShannons:FEE.toString(),maxTransactionBytes};await fresh(signer,value,guard);return value;
}
export async function checkCommunityUpgrade(signer:ccc.Signer,receipt:CommunityUpgradeReceipt){return confirmCommunityUpgrade(runtime(),receipt,signer.client);}
