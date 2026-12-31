import {readFileSync} from "node:fs";
import path from "node:path";
import {ccc} from "@ckb-ccc/connector-react";
import {COMMUNITY_RELEASE} from "../../ckb/community-release-pins.mjs";
import {communityUpgradeBundle} from "../../ckb/community-upgrade-confirmation.mjs";
import {QA_FUNDING_RELEASE as release} from "../../ckb/qa-funding-release-pins.mjs";
import {deriveFundingUpgradedRuntime, reviewedCommunityRevision} from "../../ckb/qa-funding-upgrade-runtime.mjs";
import {getIsolatedRuntime, isolatedRuntimeEnvironment, makeCommunityUpgradedIsolatedRuntimeConfig,
  validateIsolatedRuntimeConfig, type IsolatedRuntimeConfig} from "../../ckb/isolated-runtime.mjs";
import {ADMIN_TIP_RELEASE_PINS} from "../../ckb/admin-tipping-release-pins";
import {communityDeploymentError, readAdminTipCapability, reviewerCompatibleTipHashes} from "../admin-tipping-capability";
import {reviewedQaDeploymentReaders} from "../reviewed-qa-deployment";
import {workflowCellJson, workflowOperatorLock, workflowWalletDeps} from "../reward-workflow-code";
import type {ProfileReadScope} from "../profile-model";
import v5 from "./fixtures/community-base-v5.json";

jest.mock("@ckb-ccc/connector-react",()=>({ccc:{...jest.requireActual("@ckb-ccc/core"),ClientPublicTestnet:jest.fn()}}));
jest.mock("../../ckb/isolated-runtime.mjs",()=>({...jest.requireActual("../../ckb/isolated-runtime.mjs"),getIsolatedRuntime:jest.fn()}));
// Pin only the synthetic parent produced below. All executable bytes and all
// ancestors, including the complete V5 fixture, pass the real validators.
jest.mock("../../ckb/qa-funding-release-pins.mjs",()=>({
  QA_FUNDING_RELEASE:{...jest.requireActual("../../ckb/qa-funding-release-pins.mjs").QA_FUNDING_RELEASE},
}));
const {verifyFundingUpgradeProof}=jest.requireActual("../../ckb/qa-funding-upgrade-proof.mjs");
const actualRuntime=jest.requireActual<typeof import("../../ckb/isolated-runtime.mjs")>("../../ckb/isolated-runtime.mjs");
const actualPin=jest.requireActual<typeof import("../../ckb/qa-funding-release-pins.mjs")>("../../ckb/qa-funding-release-pins.mjs").QA_FUNDING_RELEASE;
const hash=(n:string)=>("0x"+n.repeat(64)) as ccc.Hex;
const asset=(url:string)=>new Uint8Array(readFileSync(path.join(process.cwd(),"public",url)));
const owner=workflowOperatorLock();
const funds=(txHash:ccc.Hex)=>ccc.Cell.from({outPoint:{txHash,index:0},cellOutput:{capacity:100_000n*100_000_000n,lock:owner},outputData:"0x"});
const witness=ccc.hexFrom(ccc.WitnessArgs.from({lock:new Uint8Array(85).fill(1)}).toBytes());
const clone=<T,>(v:T):T=>JSON.parse(JSON.stringify(v));
const bytes=asset(release.path);

function communityFixture(){
  const names=["ckboostProtocolLock","ckboostTippingType","ckboostFundingLock"] as const;
  const prior=[v5.sources.reviewerUpgradeBundle.codes[0],v5.sources.adminUpgradeBundle.financial.tippingType,v5.sources.adminUpgradeBundle.financial.fundingLock];
  const codes=names.map((name,i)=>{
    const p=v5.current.testnet[name];
    return {name,outPoint:{txHash:p.transactionHash as ccc.Hex,index:p.index},cellOutput:{capacity:prior[i].capacityShannons,
      lock:owner,type:p.typeScript},dataHash:p.dataHash,byteLength:p.contractSize};
  });
  const data=[...names.map(n=>COMMUNITY_RELEASE.codes[n]),COMMUNITY_RELEASE.claimCode].map(pin=>ccc.hexFrom(asset(pin.path)));
  const inputs=codes.map(c=>ccc.CellInput.from({previousOutput:c.outPoint}));
  const outputs=codes.map((c,i)=>{
    const out=ccc.CellOutput.from({lock:owner,type:c.cellOutput.type as ccc.ScriptLike},data[i]);
    const old=BigInt(c.cellOutput.capacity);
    if(out.capacity<old)out.capacity=old;
    return out;
  });
  const type={...outputs[0].type!,args:ccc.hashTypeId(inputs[0],3)};
  outputs.push(ccc.CellOutput.from({lock:owner,type},data[3]));
  const fund=funds(hash("d"));
  const extra=outputs.reduce((n,o)=>n+o.capacity,0n)-prior.reduce((n,c)=>n+BigInt(c.capacityShannons),0n);
  const tx=ccc.Transaction.from({inputs:[...inputs,{previousOutput:fund.outPoint}],cellDeps:workflowWalletDeps(),
    outputs:[...outputs,{lock:owner,capacity:fund.cellOutput.capacity-extra-1_000_000n}],
    outputsData:[...data,"0x"],witnesses:[witness,"0x","0x","0x"]});
  const base=validateIsolatedRuntimeConfig(v5);
  const bundle=communityUpgradeBundle(base,{schema:"ckboost-community-upgrade-prepared/v1",profileHash:base.profileHash,
    parentRevisionHash:base.revisionHash,campaignTypeId:base.protocol.typeHash,actorLockHash:owner.hash(),transactionHash:tx.hash(),
    transactionHex:ccc.hexFrom(tx.toBytes()),codes,funds:workflowCellJson(fund)},24000000n);
  return makeCommunityUpgradedIsolatedRuntimeConfig(base,bundle);
}
function fundingFixture(base:IsolatedRuntimeConfig){
  const old=base.current.testnet.ckboostFundingLock!;
  const prior=BigInt(String(base.communityAuthorization!.codes[2].capacityShannons));
  const output=ccc.CellOutput.from({lock:owner,type:old.typeScript!},bytes);
  const fund=funds(hash("e"));
  const tx=ccc.Transaction.from({inputs:[{previousOutput:{txHash:old.transactionHash,index:old.index}},{previousOutput:fund.outPoint}],
    cellDeps:workflowWalletDeps(),outputs:[output,{lock:owner,capacity:fund.cellOutput.capacity+prior-output.capacity-1_000_000n}],
    outputsData:[ccc.hexFrom(bytes),"0x"],witnesses:[witness,"0x"]});
  const skeleton=tx.clone();
  skeleton.outputsData=["0x","0x"];
  const bundle={schema:"ckboost-qa-funding-upgrade-confirmed/v1",network:"testnet",profileHash:base.profileHash,
    parentRevisionHash:base.revisionHash,protocolHash:base.protocol.typeHash,transactionHash:tx.hash(),blockNumber:"24000010",
    transactionSkeletonHex:ccc.hexFrom(skeleton.toBytes()),funds:workflowCellJson(fund),dataHash:release.dataHash,byteLength:release.byteLength};
  return {tx,skeleton,bundle};
}
let parent:IsolatedRuntimeConfig, fixture:ReturnType<typeof fundingFixture>, child:ReturnType<typeof deriveFundingUpgradedRuntime>;
beforeAll(()=>{
  parent=communityFixture();
  Object.assign(release,{parentRevisionHash:parent.revisionHash});
  fixture=fundingFixture(parent);
  child=deriveFundingUpgradedRuntime(parent,fixture.bundle,bytes);
},60000);
afterAll(()=>Object.assign(release,actualPin));
beforeEach(()=>{jest.mocked(getIsolatedRuntime).mockReturnValue(child);});

test("v6 remains valid, and a reviewed replacement moves FundingLock only",()=>{
  expect(actualPin.parentRevisionHash).toBe("0x0673ed0f54bb51f7f2a0d711e30206707d2d657eabb549d23618972fa00963f7");
  expect(actualPin.verified).toBe(true);
  expect(ccc.hashCkb(bytes)).toBe(actualPin.dataHash);
  expect(bytes.length).toBe(actualPin.byteLength);
  expect(reviewedCommunityRevision(parent)).toBe(parent.revisionHash);
  expect(reviewedCommunityRevision(child)).toBe(parent.revisionHash);
  expect(child.revisionHash).not.toBe(parent.revisionHash);
  expect(child.schema).toBe(parent.schema);
  expect(child.profileHash).toBe(parent.profileHash);
  expect(child.communityAuthorization).toEqual(parent.communityAuthorization);
  expect(child.adminTipping).toEqual(parent.adminTipping);
  expect(child.leaderboardClaim).toEqual(parent.leaderboardClaim);
  expect(child.current.mainnet).toEqual(parent.current.mainnet);
  for(const name of Object.keys(parent.current.testnet)){
    if(name!=="ckboostFundingLock")expect(child.current.testnet[name]).toEqual(parent.current.testnet[name]);
  }
  expect(child.current.testnet.ckboostFundingLock).toMatchObject({typeHash:parent.current.testnet.ckboostFundingLock!.typeHash,
    transactionHash:fixture.tx.hash(),index:"0x0",dataHash:release.dataHash,contractSize:bytes.length});
  expect(Object.isFrozen(child.sources.fundingUpgradeBundle)).toBe(true);
  const env=isolatedRuntimeEnvironment(child);
  expect(env.NEXT_PUBLIC_CKBOOST_ISOLATED_RUNTIME_PROFILE.length).toBeLessThan(200000);
  expect(actualRuntime.getIsolatedRuntime(env)).toEqual(child);
  expect(actualRuntime.getIsolatedRuntime(isolatedRuntimeEnvironment(parent))).toEqual(parent);
  expect(actualRuntime.getIsolatedRuntime({})).toBeNull();
  expect(()=>actualRuntime.getIsolatedRuntime({...env,NEXT_PUBLIC_CKB_NETWORK:"mainnet"})).toThrow();
  expect(()=>actualRuntime.getIsolatedRuntime({...env,NEXT_PUBLIC_CKBOOST_CURRENT_DEPLOYMENTS:JSON.stringify(parent.current)})).toThrow();
},60000);

test("copied parent hash, duplicate upgrades, forged metadata and mixed branches fail closed",()=>{
  const fake=clone(parent);
  fake.current.testnet.ckboostFundingLock!.transactionHash=hash("f");
  expect(()=>deriveFundingUpgradedRuntime(fake,fixture.bundle)).toThrow();
  expect(()=>deriveFundingUpgradedRuntime(child,fixture.bundle)).toThrow();
  expect(()=>deriveFundingUpgradedRuntime(v5,fixture.bundle)).toThrow();
  const tampered=clone(child);
  tampered.fundingReclaim.parentRevisionHash=hash("f");
  expect(reviewedCommunityRevision(tampered)).toBeUndefined();
  expect(()=>validateIsolatedRuntimeConfig({...child,revisionHash:parent.revisionHash})).toThrow();
  expect(()=>validateIsolatedRuntimeConfig({...child,current:parent.current})).toThrow();
  expect(()=>validateIsolatedRuntimeConfig({...child,sources:parent.sources})).toThrow();
  expect(()=>validateIsolatedRuntimeConfig({...parent,sources:child.sources})).toThrow();
},60000);

test("an unreviewed deployment or mismatched release cannot be selected",()=>{
  for(const wrong of [{verified:false},{parentRevisionHash:actualPin.parentRevisionHash},{dataHash:hash("c")}]) {
    const saved={...release};
    try {
      Object.assign(release,wrong);
      expect(()=>verifyFundingUpgradeProof(parent,fixture.bundle,bytes)).toThrow();
    } finally {Object.assign(release,saved);}
  }
  for(const wrong of [{network:"mainnet"},{protocolHash:hash("f")},{profileHash:hash("f")},{parentRevisionHash:hash("a")},
    {blockNumber:"24000000"},{transactionHash:hash("f")},{byteLength:bytes.length-1},{dataHash:hash("f")},{unrelated:true}])
    expect(()=>verifyFundingUpgradeProof(parent,{...fixture.bundle,...wrong},bytes)).toThrow();
  const altered=bytes.slice();altered[50]^=1;
  expect(()=>verifyFundingUpgradeProof(parent,fixture.bundle,altered)).toThrow();
  expect(()=>verifyFundingUpgradeProof(parent,fixture.bundle,bytes.slice(1))).toThrow();
});
const mutations:[string,(tx:ccc.Transaction)=>void][]=[
  ["changed TypeID", tx=>{tx.outputs[0].type!.args=hash("1");}],
  ["changed code lock", tx=>{tx.outputs[0].lock.args=hash("1");}],
  ["changed change lock", tx=>{tx.outputs[1].lock.args=hash("1");}],
  ["changed fee", tx=>{tx.outputs[1].capacity-=1n;}],
  ["storage shifted to change", tx=>{tx.outputs[0].capacity-=1n;tx.outputs[1].capacity+=1n;}],
  ["extra output", tx=>{tx.outputs.push(tx.outputs[1]);tx.outputsData.push("0x");}],
  ["data on change", tx=>{tx.outputsData[1]="0xff";}],
  ["executable in skeleton", tx=>{tx.outputsData[0]="0xffff";}],
  ["extra type", tx=>{tx.outputs[1].type=tx.outputs[0].type;}],
  ["reversed inputs", tx=>{tx.inputs.reverse();}],
  ["code from another index", tx=>{tx.inputs[0].previousOutput.index=1n;}],
  ["unknown dep", tx=>{tx.cellDeps[0].outPoint.txHash=hash("f");}],
  ["timelock", tx=>{tx.inputs[0].since=1n;}],
  ["malformed signature field", tx=>{tx.witnesses[0]="0x";}],
  ["extra witness", tx=>{tx.witnesses[1]="0xff";}],
];
test.each(mutations)("reject %s even with a recomputed skeleton",(_,mutate)=>{
  const tx=fixture.skeleton.clone();mutate(tx);
  expect(()=>verifyFundingUpgradeProof(parent,{...fixture.bundle,transactionSkeletonHex:ccc.hexFrom(tx.toBytes())})).toThrow();
});
test("reject non-owner or token-bearing funding cells",()=>{
  const funds=fixture.bundle.funds;
  for(const changed of [{...funds,outputData:"0xff"},{...funds,cellOutput:{...funds.cellOutput,type:funds.cellOutput.lock}},
    {...funds,cellOutput:{...funds.cellOutput,lock:{...funds.cellOutput.lock,args:hash("0")}}},
    {...funds,cellOutput:{...funds.cellOutput,capacity:(BigInt(funds.cellOutput.capacity)-1n).toString()}}])
    expect(()=>verifyFundingUpgradeProof(parent,{...fixture.bundle,funds:changed})).toThrow();
});

function mockScope(){
  const codes=child.current.testnet;
  return {network:"testnet",protocolHash:child.protocol.typeHash,client:{addressPrefix:"ckt",url:child.rpcUrl},
    protocolCell:{outPoint:ccc.OutPoint.from(child.adminActivation!.protocolOutPoint)},
    protocol:{protocol_config:{script_code_hashes:{
      ckb_boost_funding_lock_code_hash:codes.ckboostFundingLock!.typeHash,
      ckb_boost_protocol_lock_code_hash:codes.ckboostProtocolLock!.typeHash,
      ckb_boost_tipping_type_code_hash:codes.ckboostTippingType!.typeHash,
    }}},
  } as unknown as ProfileReadScope;
}
test("community proposals preserve the original authorization and reject a mixed financial proof",()=>{
  const scope=mockScope(),pin=ADMIN_TIP_RELEASE_PINS[0];
  expect(communityDeploymentError(scope)).toBeNull();
  const upgraded=reviewerCompatibleTipHashes(scope,pin);
  expect(upgraded.fundingLock).toBe(release.dataHash);
  jest.mocked(getIsolatedRuntime).mockReturnValue(parent);
  expect(communityDeploymentError(scope)).toBeNull();
  const before=reviewerCompatibleTipHashes(scope,pin);
  expect(before.fundingLock).toBe(COMMUNITY_RELEASE.codes.ckboostFundingLock.dataHash);
  expect({...before,fundingLock:release.dataHash}).toEqual(upgraded);
  jest.mocked(getIsolatedRuntime).mockReturnValue({...child,current:parent.current});
  expect(communityDeploymentError(scope)).toBeTruthy();
  expect(()=>reviewerCompatibleTipHashes(scope,pin)).toThrow();
});

test("admin capability authenticates the two deployments and checks the new output in the index and live set",async()=>{
  const scope=mockScope(), newCode=child.current.testnet.ckboostFundingLock!;
  const registryType=ccc.Script.from(v5.adminRegistry.typeScript as ccc.ScriptLike);
  const registry={available:true,cell:ccc.Cell.from({outPoint:{txHash:hash("c"),index:0},
    cellOutput:{capacity:100000000000n,lock:registryType,type:registryType},outputData:"0x"}),data:{protocolTypeHash:scope.protocolHash}
  } as unknown as Parameters<typeof readAdminTipCapability>[1];
  const proof=child.communityAuthorization!, newProof=child.fundingReclaim;
  const older=ccc.Transaction.fromBytes(String(child.sources.communityUpgradeBundle!.transactionSkeletonHex));
  const all=[...older.outputs.slice(0,2).map((output,index)=>ccc.Cell.from({outPoint:{txHash:proof.transactionHash,index},
    cellOutput:output,outputData:"0x"})),ccc.Cell.from({outPoint:{txHash:newCode.transactionHash,index:newCode.index},
    cellOutput:fixture.tx.outputs[0],outputData:"0x"})];
  const indexed=jest.fn(async (search:Parameters<ccc.Client["findCellsPaged"]>[0])=>({
    cells:all.filter(cell=>cell.cellOutput.type?.eq(search.script)),lastCursor:"done"}));
  const live=jest.fn(async (point:ccc.OutPointLike)=>all.find(c=>c.outPoint.eq(point)));
  const headers=new Map([[BigInt(proof.blockNumber),hash("a")],[BigInt(newProof.blockNumber),hash("f")]]);
  const header=jest.fn(async (number:bigint)=>headers.has(number)?{number,hash:headers.get(number)}:undefined);
  Object.assign(scope.client,{findCellsPaged:indexed,getCellLiveNoCache:live,getHeaderByNumberNoCache:header});
  // The deployment proof uses its own longer-timeout client on the same node.
  // Keep the actual proof and pin checks while serving both header reads offline.
  jest.mocked(ccc.ClientPublicTestnet).mockImplementation(config=>({
    url:config?.url,addressPrefix:"ckt",getHeaderByNumberNoCache:header,
  } as unknown as ccc.ClientPublicTestnet));
  let corrupted=false;
  const original=global.fetch;
  const env=process.env.NEXT_PUBLIC_CKBOOST_ADMIN_TIPPING;
  process.env.NEXT_PUBLIC_CKBOOST_ADMIN_TIPPING=JSON.stringify(child.adminTipping);
  global.fetch=Object.assign(jest.fn(async (url:RequestInfo|URL,options?:RequestInit)=>{
    if(url===child.rpcUrl){
      const {method,params:[id]}=JSON.parse(String(options?.body));
      if(method!=="get_transaction")throw Error("unexpected deployment RPC");
      const deployment=[proof,newProof].find(c=>c.transactionHash===id);
      if(!deployment)throw Error("unexpected deployment");
      const blockHash=headers.get(BigInt(deployment.blockNumber));
      return {ok:true,json:async()=>({id:1,result:{tx_status:{status:"committed",block_number:deployment.blockNumber,block_hash:blockHash}}})} as Response;
    }
    const data=asset(String(url));
    if(corrupted&&url===release.path)data[25]^=1;
    return {ok:true,arrayBuffer:async()=>data.buffer} as Response;
  }),{preconnect:jest.fn()});
  try{
    await expect(readAdminTipCapability(scope,registry)).resolves.toMatchObject({available:true});
    expect(ccc.ClientPublicTestnet).toHaveBeenCalledWith({url:child.rpcUrl,fallbacks:[],timeout:12_000});
    expect(header).toHaveBeenCalledWith(BigInt(proof.blockNumber));
    expect(header).toHaveBeenCalledWith(BigInt(newProof.blockNumber));
    expect(indexed).toHaveBeenCalledTimes(3);
    expect(live).toHaveBeenCalledWith(all[2].outPoint,false,true);
    const readers=reviewedQaDeploymentReaders(scope);
    expect(readers.size).toBe(3);
    const read=readers.get(fixture.tx.hash())!;
    expect((await read()).transaction.hash()).toBe(fixture.tx.hash());
    corrupted=true;
    await expect(readAdminTipCapability(scope,registry)).rejects.toThrow(/executable changed/);
    corrupted=false;
    const funding=all[2];
    live.mockImplementation(async point=>funding.outPoint.eq(point)?undefined:all.find(c=>c.outPoint.eq(point)));
    await expect(readAdminTipCapability(scope,registry)).rejects.toThrow(/no longer live/);
  }finally{
    global.fetch=original;
    if(env===undefined)delete process.env.NEXT_PUBLIC_CKBOOST_ADMIN_TIPPING;
    else process.env.NEXT_PUBLIC_CKBOOST_ADMIN_TIPPING=env;
  }
},30000);
