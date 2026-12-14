import {ccc} from '@ckb-ccc/core';
import {COMMUNITY_RELEASE as release, COMMUNITY_POOL_MAX_TRANSACTION_BYTES, COMMUNITY_POOL_TRANSACTION_OVERHEAD} from './community-release-pins.mjs';
const OWNER={codeHash:'0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb',hashType:'type',args:'0x1270de01d042a23bfab1dc06375138b48ea03d006900'};
const TYPE_ID='0x00000000000000000000000000000000000000000000000000545950455f4944';
export const COMMUNITY_CODE_NAMES=['ckboostProtocolLock','ckboostTippingType','ckboostFundingLock'];
const check=(v,m)=>{if(!v)throw new Error(`Independent QA community upgrade: ${m}`);};
const canonical=v=>Array.isArray(v)?`[${v.map(canonical).join(',')}]`:v&&typeof v==='object'?`{${Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')}}`:JSON.stringify(v);
const same=(a,b)=>canonical(a)===canonical(b);
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
const walletDeps=[{outPoint:{txHash:'0xf8de3bb47d055cdf460d93a2a6e1b05f7432f9777c8c474abf4eec1d4aee5d37',index:0},depType:'depGroup'},{outPoint:{txHash:'0xec18bf0d857c981c3d1f4e17999b9b90c484b303378e94de1a57b0872f5d4602',index:0},depType:'code'}];
/** Offline consistency only. The confirmer must prove canonical full signed
 * bytes and all four live code outputs before selecting this local runtime. */
export function deriveCommunityUpgradedRuntime(base,bundle){
 check(release.verified&&base.schema==='ckboost-isolated-testnet-runtime/v5'&&base.profileHash===release.profileHash&&base.revisionHash===release.parentRevisionHash&&base.protocol.typeHash===release.protocolHash&&base.adminTipping.registryTypeHash===release.registryTypeHash,'wrong reviewed v5 parent');
 check(bundle?.schema==='ckboost-community-upgrade-confirmed/v1'&&bundle.network==='testnet'&&bundle.parentRevisionHash===base.revisionHash&&bundle.profileHash===base.profileHash&&bundle.protocolHash===base.protocol.typeHash&&bundle.registryTypeHash===release.registryTypeHash&&Array.isArray(bundle.codes)&&bundle.codes.length===3&&/^0x[0-9a-f]{64}$/.test(bundle.transactionHash)&&BigInt(bundle.blockNumber)>0n,'invalid confirmed bundle scope');
 const tx=ccc.Transaction.fromBytes(bundle.transactionSkeletonHex),owner=ccc.Script.from(OWNER),funds=ccc.Cell.from(bundle.funds),codes={};
 check(ccc.hexFrom(tx.toBytes())===bundle.transactionSkeletonHex&&tx.version===0n&&tx.inputs.length===4&&tx.outputs.length===5&&tx.outputsData.length===5&&tx.outputsData.every(d=>d==='0x')&&!tx.headerDeps.length&&tx.inputs.every(i=>i.since===0n)&&new Set(tx.inputs.map(i=>ccc.hexFrom(i.toBytes()))).size===4,'unexpected atomic code-only transaction shape');
 check(tx.toBytes().length+Object.values(release.codes).reduce((n,p)=>n+p.byteLength,0)+release.claimCode.byteLength+COMMUNITY_POOL_TRANSACTION_OVERHEAD<=COMMUNITY_POOL_MAX_TRANSACTION_BYTES,'atomic release exceeds the reviewed Testnet transaction pool limit');
 check(tx.cellDeps.length===walletDeps.length&&walletDeps.every((d,i)=>tx.cellDeps[i].depType===d.depType&&tx.cellDeps[i].outPoint.eq(d.outPoint))&&tx.witnesses.length===4&&tx.witnesses.slice(1).every(w=>w==='0x'),'unreviewed dependencies or witnesses');
 const witness=ccc.WitnessArgs.fromBytes(tx.witnesses[0]);check(witness.lock&&ccc.bytesFrom(witness.lock).length===85&&(!witness.inputType||witness.inputType==='0x')&&(!witness.outputType||witness.outputType==='0x'),'unexpected code-owner witness');
 let oldCapacity=0n,newCapacity=0n;
 COMMUNITY_CODE_NAMES.forEach((name,i)=>{
  const p=base.current.testnet[name],m=bundle.codes[i],pin=release.codes[name],previous=m?.previous;
  const origin=name==='ckboostProtocolLock'?base.sources.reviewerUpgradeBundle.codes.find(c=>c.name===name):base.sources.adminUpgradeBundle.financial[name==='ckboostTippingType'?'tippingType':'fundingLock'];
  check(m?.name===name&&m.transactionHash===bundle.transactionHash&&BigInt(m.index)===BigInt(i)&&m.blockNumber===bundle.blockNumber&&m.typeHash===p.typeHash&&same(m.typeScript,p.typeScript)&&same(m.lockScript,OWNER)&&ccc.Script.from(m.typeScript).hash()===p.typeHash,'code identity or owner changed');
  check(previous?.transactionHash===p.transactionHash&&BigInt(previous.index)===BigInt(p.index)&&previous.typeHash===p.typeHash&&previous.dataHash===p.dataHash&&previous.byteLength===p.contractSize&&BigInt(previous.capacityShannons)===BigInt(origin.capacityShannons)&&tx.inputs[i].previousOutput.eq({txHash:p.transactionHash,index:p.index})&&ccc.hexFrom(tx.inputs[i].toBytes())===m.consumedInput,'wrong consumed QA code lineage');
  check(m.dataHash===pin.dataHash&&m.byteLength===pin.byteLength,'unreviewed replacement executable');
  const occupied=ccc.CellOutput.from({lock:owner,type:m.typeScript},new Uint8Array(pin.byteLength)).capacity,capacity=occupied>BigInt(previous.capacityShannons)?occupied:BigInt(previous.capacityShannons);
  check(BigInt(m.capacityShannons)===capacity&&tx.outputs[i].eq(ccc.CellOutput.from({lock:owner,type:m.typeScript,capacity})),'code storage or output order changed');oldCapacity+=BigInt(previous.capacityShannons);newCapacity+=capacity;
  codes[name]={...p,transactionHash:bundle.transactionHash,index:ccc.numToHex(i),dataHash:pin.dataHash,contractSize:pin.byteLength,tag:'isolated-qa-community-v1'};
 });
 const claim=bundle.claimCode,type=ccc.Script.from({codeHash:TYPE_ID,hashType:'type',args:ccc.hashTypeId(tx.inputs[0],3)}),claimOutput=ccc.CellOutput.from({lock:owner,type},new Uint8Array(release.claimCode.byteLength));
 check(claim?.transactionHash===bundle.transactionHash&&BigInt(claim.index)===3n&&claim.blockNumber===bundle.blockNumber&&same(claim.typeScript,{codeHash:type.codeHash,hashType:type.hashType,args:type.args})&&claim.dataHash===release.claimCode.dataHash&&claim.byteLength===release.claimCode.byteLength&&tx.outputs[3].eq(claimOutput),'new claim TypeID derivation, code or storage changed');newCapacity+=claimOutput.capacity;
 check(funds.cellOutput.lock.eq(owner)&&!funds.cellOutput.type&&funds.outputData==='0x'&&tx.inputs[3].previousOutput.eq(funds.outPoint),'only plain Account 1 capacity may fund the release');
 const change=ccc.CellOutput.from({lock:owner,capacity:oldCapacity+funds.cellOutput.capacity-newCapacity-1_000_000n},'0x');check(change.capacity>=ccc.CellOutput.from({lock:owner},'0x').capacity&&tx.outputs[4].eq(change),'release fee or Account 1 change changed');
 const revisionHash=ccc.hashCkb(ccc.bytesFrom(canonical({parentRevisionHash:base.revisionHash,bundle}),'utf8'));
 return freeze({...base,schema:'ckboost-isolated-testnet-runtime/v6',revisionHash,current:{...base.current,testnet:{...base.current.testnet,...codes}},communityAuthorization:{releaseId:release.releaseId,revisionHash,transactionHash:bundle.transactionHash,blockNumber:bundle.blockNumber,codes:bundle.codes},leaderboardClaim:{profileHash:base.profileHash,protocolHash:base.protocol.typeHash,typeScript:claim.typeScript,outPoint:{txHash:bundle.transactionHash,index:'0x3'},dataHash:release.claimCode.dataHash,byteLength:release.claimCode.byteLength},sources:{...base.sources,communityUpgradeBundle:bundle}});
}
