import {ccc}from"@ckb-ccc/core";
import {REVIEWER_ACCESS_RELEASE as release}from"./reviewer-access-release-pins.mjs";
const OWNER={codeHash:"0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb",hashType:"type",args:"0x1270de01d042a23bfab1dc06375138b48ea03d006900"};
const check=(ok,message)=>{if(!ok)throw Error(`Isolated QA reviewer upgrade: ${message}`);};
const canonical=v=>Array.isArray(v)?`[${v.map(canonical).join(",")}]`:v&&typeof v==="object"?`{${Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canonical(v[k])).join(",")}}`:JSON.stringify(v);
const same=(a,b)=>canonical(a)===canonical(b);
const hash=v=>{check(typeof v==="string"&&/^0x[0-9a-f]{64}$/.test(v)&&!/^0x0{64}$/.test(v),"invalid hash");return v;};
const number=v=>{check(typeof v==="string"&&/^(?:0x[0-9a-f]+|[0-9]+)$/.test(v),"invalid canonical integer");const n=BigInt(v);check(n>=0n&&n<=0xffffffffffffffffn,"integer overflow");return n;};
const freeze=v=>{if(v&&typeof v==="object"){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
/** The compact source retains the reviewed input/output skeleton and exact ELF
 * commitments. The read-only confirmer proves full signed bytes on chain; the
 * public environment never embeds a half-megabyte executable.
 * Preserve the v4 receipt namespace. A separate revision hash authenticates
 * this code revision; this offline check is not a live confirmation proof. */
export function deriveReviewerUpgradedRuntime(base,bundle){
 check(release.verified&&base.schema==="ckboost-isolated-testnet-runtime/v4"&&base.profileHash===release.profileHash&&base.protocol.typeHash===release.protocolTypeHash&&base.adminTipping.registryTypeHash===release.registryTypeHash,"wrong reviewed release or original QA lineage");
 check(bundle?.schema==="ckboost-reviewer-upgrade-confirmed/v2"&&bundle.network==="testnet"&&bundle.parentProfileHash===base.profileHash&&bundle.protocolTypeHash===base.protocol.typeHash&&bundle.registryTypeHash===release.registryTypeHash&&Array.isArray(bundle.codes)&&bundle.codes.length===2,"invalid reviewer upgrade bundle");
 const tx=hash(bundle.transactionHash),block=number(bundle.blockNumber),codes={};check(block>0n,"missing confirmed block");
 const raw=ccc.Transaction.fromBytes(bundle.transactionSkeletonHex),funds=ccc.Cell.from(bundle.funds),owner=ccc.Script.from(OWNER);
 check(ccc.hexFrom(raw.toBytes())===bundle.transactionSkeletonHex&&raw.outputsData.every(d=>d==="0x")&&raw.version===0n&&raw.inputs.length===3&&raw.outputs.length===3&&raw.outputsData.length===3&&!raw.headerDeps.length&&raw.inputs.every(i=>i.since===0n)&&raw.toBytes().length+Object.values(release.codes).reduce((n,p)=>n+p.byteLength,0)+4096<500000,"invalid atomic upgrade transaction");
 check(funds.cellOutput.lock.eq(owner)&&!funds.cellOutput.type&&funds.outputData==="0x"&&raw.inputs[2].previousOutput.eq(funds.outPoint)&&!raw.inputs.slice(0,2).some(i=>i.previousOutput.eq(funds.outPoint)),"unexpected upgrade funding input");
 const deps=[{outPoint:{txHash:"0xf8de3bb47d055cdf460d93a2a6e1b05f7432f9777c8c474abf4eec1d4aee5d37",index:0},depType:"depGroup"},{outPoint:{txHash:"0xec18bf0d857c981c3d1f4e17999b9b90c484b303378e94de1a57b0872f5d4602",index:0},depType:"code"}];
 check(raw.cellDeps.length===deps.length&&deps.every((d,i)=>raw.cellDeps[i].outPoint.eq(d.outPoint)&&raw.cellDeps[i].depType===d.depType)&&raw.witnesses.length===3&&raw.witnesses.slice(1).every(w=>w==="0x"),"unreviewed code dependencies or witnesses");
 const witness=ccc.WitnessArgs.fromBytes(raw.witnesses[0]);check(witness.lock&&ccc.bytesFrom(witness.lock).length===85&&(!witness.inputType||witness.inputType==="0x")&&(!witness.outputType||witness.outputType==="0x"),"invalid upgrade wallet witness");
 let oldCapacity=0n,newCapacity=0n;
 for(const [i,name]of ["ckboostProtocolLock","ckboostCampaignType"].entries()){
  const p=base.current.testnet[name],m=bundle.codes[i],pin=release.codes[name];
  check(m?.name===name&&m.transactionHash===tx&&number(m.index)===BigInt(i)&&number(m.blockNumber)===block&&m.typeHash===p.typeHash&&m.typeScript?.codeHash==="0x00000000000000000000000000000000000000000000000000545950455f4944"&&m.typeScript.hashType==="type"&&/^0x[0-9a-f]{64}$/.test(m.typeScript.args)&&ccc.Script.from(m.typeScript).hash()===p.typeHash&&same(m.lockScript,OWNER),"code identity, owner or atomic output order changed");
  const original=name==="ckboostProtocolLock"?base.sources.adminUpgradeBundle.financial.protocolLock:base.sources.codeUpgradeManifests.campaignType;
  const previous=m.previous;check(previous?.transactionHash===p.transactionHash&&number(previous.index)===BigInt(p.index)&&previous.typeHash===p.typeHash&&previous.dataHash===p.dataHash&&previous.byteLength===p.contractSize&&number(previous.capacityShannons)===number(original.capacityShannons)&&same(m.typeScript,original.typeScript),"wrong consumed QA code lineage");
  const input=ccc.CellInput.fromBytes(m.consumedInput);check(input.since===0n&&input.previousOutput.eq({txHash:p.transactionHash,index:p.index})&&ccc.hexFrom(raw.inputs[i].toBytes())===m.consumedInput,"wrong reviewed code input");
  check(m.dataHash===pin.dataHash&&m.byteLength===pin.byteLength&&number(previous.capacityShannons)>0n,"wrong reviewed replacement bytes");
  const capacity=number(m.capacityShannons),occupied=ccc.CellOutput.from({lock:OWNER,type:m.typeScript},new Uint8Array(pin.byteLength)).capacity,minimum=occupied>number(previous.capacityShannons)?occupied:number(previous.capacityShannons);check(capacity===minimum&&raw.outputs[i].eq(ccc.CellOutput.from({lock:OWNER,type:m.typeScript,capacity})),"code storage or replacement bytes changed");oldCapacity+=number(previous.capacityShannons);newCapacity+=capacity;
  codes[name]={...p,transactionHash:tx,index:ccc.numToHex(i),dataHash:pin.dataHash,contractSize:pin.byteLength,typeScript:m.typeScript,tag:"isolated-qa-reviewer-access-v2"};
 }
 const change=ccc.CellOutput.from({lock:owner,capacity:oldCapacity+funds.cellOutput.capacity-newCapacity-1000000n},"0x");check(change.capacity>=ccc.CellOutput.from({lock:owner},"0x").capacity&&raw.outputs[2].eq(change)&&raw.outputsData[2]==="0x","unreviewed upgrade fee or change");
 const sources={...base.sources,reviewerUpgradeBundle:bundle},revisionHash=ccc.hashCkb(ccc.bytesFrom(canonical({parentProfileHash:base.profileHash,bundle}),"utf8"));
 return freeze({...base,schema:"ckboost-isolated-testnet-runtime/v5",revisionHash,current:{...base.current,testnet:{...base.current.testnet,...codes}},reviewerAuthorization:{schema:"ckboost-reviewer-authorization/v2",releaseId:release.schema,transactionHash:tx,blockNumber:bundle.blockNumber,revisionHash,codes:bundle.codes},sources});
}
