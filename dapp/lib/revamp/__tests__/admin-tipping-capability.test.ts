import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {readAdminTipCapability,reviewerCompatibleTipHashes,type AdminTipDeploymentManifest} from "../admin-tipping-capability";
import type {AdminTipReleasePin} from "@/lib/ckb/admin-tipping-release-pins";
import {encodeAdminRegistry} from "../admin-registry-model";
import {makeProfileReadScope} from "../profile-model";
import {reviewedQaDeploymentReaders} from "../reviewed-qa-deployment";
import {logProtocolCheck} from "../admin-protocol-diagnostics";
import {adminUsersFixture,userHash as h} from "./admin-users-fixtures";

let mockPins:AdminTipReleasePin[]=[],mockRuntime:unknown=null;
let mockCommunityRelease:typeof import("@/lib/ckb/community-release-pins.mjs").COMMUNITY_RELEASE|undefined;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{...jest.requireActual("@ckb-ccc/core"),ClientPublicTestnet:jest.fn(({url})=>({url,addressPrefix:"ckt"}))}}));
jest.mock("../admin-protocol-diagnostics",()=>({logProtocolCheck:jest.fn()}));
jest.mock("@/lib/ckb/reviewer-access-release-pins.mjs",()=>({REVIEWER_ACCESS_RELEASE:{...jest.requireActual("@/lib/ckb/reviewer-access-release-pins.mjs").REVIEWER_ACCESS_RELEASE,verified:true}}));
jest.mock("@/lib/ckb/admin-tipping-release-pins",()=>({get ADMIN_TIP_RELEASE_PINS(){return mockPins;}}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime,ISOLATED_QA_PINS:[]}));
jest.mock("@/lib/ckb/community-release-pins.mjs",()=>({get COMMUNITY_RELEASE(){return mockCommunityRelease??jest.requireActual("@/lib/ckb/community-release-pins.mjs").COMMUNITY_RELEASE;}}));
jest.mock("../reviewed-qa-deployment",()=>({reviewedQaDeploymentReaders:jest.fn()}));

/** Pure public synthetic cells. Pins only exist in this test module and are
 * never installed as a deployable release or used for any node/wallet action. */
function fixture(){
  const f=adminUsersFixture(),TYPE_ID="0x00000000000000000000000000000000000000000000000000545950455f4944";
  const scripts={tippingType:ccc.Script.from({codeHash:TYPE_ID,hashType:"type",args:h("b")}),fundingLock:ccc.Script.from({codeHash:TYPE_ID,hashType:"type",args:h("c")}),protocolLock:ccc.Script.from({codeHash:TYPE_ID,hashType:"type",args:"0x06661a546d171ae6f280f3f1363070c7d1e7ad7dc1032d566c7b16f804d57ab4"})};
  expect(scripts.protocolLock.hash()).toBe("0xe91b5a78463c293318331c21d372e031eb9ffad87b379fbe0563222fcdd28815");
  const protocol=ProtocolData.decode(f.protocolCell.outputData),codes=protocol.protocol_config.script_code_hashes;
  codes.ckb_boost_tipping_type_code_hash=scripts.tippingType.hash();codes.ckb_boost_funding_lock_code_hash=scripts.fundingLock.hash();codes.ckb_boost_protocol_lock_code_hash=scripts.protocolLock.hash();
  const cell=ccc.Cell.from({...f.protocolCell,outputData:ccc.hexFrom(ProtocolData.encode(protocol))}),wallet=ccc.Address.fromScript({...f.lock,args:"0x99"},f.client),scope=makeProfileReadScope(f.client,cell,wallet,"testnet");
  const registryType=ccc.Script.from({codeHash:h("d"),hashType:"type",args:ccc.hexFrom(ccc.bytesConcat(h("e"),scope.protocolHash))});
  const data={schema:"ckboost-admin-registry/v1" as const,protocolTypeHash:scope.protocolHash,revision:"0",tipping:{expirationSeconds:"600",thresholdsShannons:["10000000000"],approverLockHashes:[scope.lockHash]},attestations:[],periods:[]};
  const registryCell=ccc.Cell.from({outPoint:{txHash:h("d"),index:0},cellOutput:{capacity:100000000000n,lock:registryType,type:registryType},outputData:encodeAdminRegistry(data)});
  const registry={available:true,unavailableReason:null,cell:registryCell,data,transactionHash:registryCell.outPoint.txHash};
  const cells=(Object.keys(scripts) as Array<keyof typeof scripts>).map((name,index)=>ccc.Cell.from({outPoint:{txHash:h(String(index+1)),index:0},cellOutput:{capacity:100000000000n,lock:f.lock,type:scripts[name]},outputData:ccc.hexFrom([index+1,index+10])}));
  const manifest:AdminTipDeploymentManifest={schema:"ckboost-admin-tipping-deployment/v1",network:"testnet",releaseId:"synthetic-offline-capability",protocolTypeHash:scope.protocolHash,registryTypeHash:registryType.hash(),scripts};
  const dataHashes={tippingType:ccc.hashCkb(cells[0].outputData),fundingLock:ccc.hashCkb(cells[1].outputData),protocolLock:ccc.hashCkb(cells[2].outputData)};
  mockPins=[{releaseId:manifest.releaseId,protocolTypeHash:scope.protocolHash,registryTypeHash:registryType.hash(),dataHashes}];mockRuntime={protocol:{typeHash:scope.protocolHash}};
  process.env.NEXT_PUBLIC_CKBOOST_ADMIN_TIPPING=JSON.stringify(manifest);
  scope.client.findCellsPaged=jest.fn(async search=>({cells:cells.filter(value=>value.cellOutput.type?.eq(search.script)),lastCursor:"done"}));
  scope.client.getCellLive=jest.fn(async point=>cells.find(cell=>cell.outPoint.eq(point)));
  return {scope,registry,cells,manifest};
}
beforeEach(()=>{mockPins=[];mockRuntime=null;mockCommunityRelease=undefined;});
afterEach(()=>{delete process.env.NEXT_PUBLIC_CKBOOST_ADMIN_TIPPING;});
test("a non-Admin obtains capability only after all three exact current code byte hashes and Registry identity match",async()=>{
  const f=fixture();await expect(readAdminTipCapability(f.scope,f.registry)).resolves.toMatchObject({available:true,manifest:f.manifest});expect(f.scope.client.findCellsPaged).toHaveBeenCalledTimes(3);
});
test("an environment declaration without a reviewed source pin cannot admit an Approver",async()=>{
  const f=fixture();mockPins=[];await expect(readAdminTipCapability(f.scope,f.registry)).rejects.toThrow(/were not reviewed/);expect(f.scope.client.findCellsPaged).not.toHaveBeenCalled();
});
test("wrong executable bytes fail the capability proof instead of granting the Registry's listed wallet",async()=>{
  const f=fixture();f.scope.client.findCellsPaged=jest.fn(async search=>({cells:f.cells.filter(value=>value.cellOutput.type?.eq(search.script)).map(value=>ccc.Cell.from({...value,outputData:"0xbad0"})),lastCursor:"done"}));
  await expect(readAdminTipCapability(f.scope,f.registry)).rejects.toThrow(/differs from the reviewed release/);
});
test("an otherwise valid approver registry for a different full state identity cannot grant capability",async()=>{
  const f=fixture();const wrong=ccc.Cell.from({...f.registry.cell,cellOutput:{...f.registry.cell.cellOutput,type:{...f.registry.cell.cellOutput.type!,args:ccc.hexFrom(ccc.bytesConcat(h("a"),f.scope.protocolHash))}}});
  await expect(readAdminTipCapability(f.scope,{...f.registry,cell:wrong})).rejects.toThrow(/not the current exact registry/);
});

test("spent indexed code cannot stand in for the actual live reviewed executable",async()=>{
  const f=fixture();f.scope.client.getCellLive=jest.fn().mockResolvedValue(undefined);
  await expect(readAdminTipCapability(f.scope,f.registry)).rejects.toThrow(/no longer live|differs|changed|live/);
});

test.each(["https://testnet.ckbapp.dev/", "https://testnet.ckb.dev/"])("v6 pins large proofs to %s and checks exact indexed and live outputs", async url => {
  const f = fixture();
  Object.assign(f.scope.client, {url});
  const actualRelease = jest.requireActual<typeof import("@/lib/ckb/community-release-pins.mjs")>("@/lib/ckb/community-release-pins.mjs").COMMUNITY_RELEASE;
  const names = ["ckboostProtocolLock", "ckboostTippingType", "ckboostFundingLock"] as const;
  const original = [f.cells[2], f.cells[0], f.cells[1]];
  const transaction = ccc.Transaction.from({outputs: original.map(c => c.cellOutput), outputsData: original.map(c => c.outputData)});
  const transactionHash = transaction.hash();
  const profiles = names.map((name, index) => {
    const data = transaction.outputsData[index];
    const code = {path: actualRelease.codes[name].path, dataHash: ccc.hashCkb(data), byteLength: ccc.bytesFrom(data).length};
    const outPoint = {txHash: transactionHash, index};
    const cell = ccc.Cell.from({outPoint, cellOutput: transaction.outputs[index], outputData: "0x"});
    return {name, code, cell, outPoint, typeHash: cell.cellOutput.type!.hash()};
  });
  const revisionHash = h("8"), profileHash = h("7");
  mockCommunityRelease = {
    ...actualRelease, profileHash, protocolHash: f.scope.protocolHash, registryTypeHash: f.manifest.registryTypeHash, verified: true,
    codes: {...actualRelease.codes, ...Object.fromEntries(profiles.map(p => [p.name, p.code]))},
  };
  mockRuntime = {
    schema: "ckboost-isolated-testnet-runtime/v6", network: "testnet", profileHash, revisionHash,
    protocol: {typeHash: f.scope.protocolHash},
    current: {testnet: Object.fromEntries(profiles.map(p => [p.name, {
      transactionHash, index: ccc.numToHex(p.outPoint.index), typeHash: p.typeHash,
      typeScript: p.cell.cellOutput.type, dataHash: p.code.dataHash, contractSize: p.code.byteLength,
    }]))},
    communityAuthorization: {
      releaseId: actualRelease.releaseId, revisionHash, transactionHash, blockNumber: "0x10",
      codes: profiles.map(p => ({name: p.name, transactionHash, index: ccc.numToHex(p.outPoint.index), dataHash: p.code.dataHash, typeHash: p.typeHash})),
    },
  };
  const readReviewed = jest.fn(async () => ({transaction, blockNumber: 16n}));
  jest.mocked(reviewedQaDeploymentReaders).mockReturnValue(new Map([[transactionHash, readReviewed]]));
  const changeCapacity = (cell: ccc.Cell) => ccc.Cell.from({
    outPoint: cell.outPoint, cellOutput: {...cell.cellOutput, capacity: cell.cellOutput.capacity + 1n}, outputData: "0x",
  });
  let changed: "index" | "live" | null = null;
  const indexed = jest.fn(async (search: Parameters<ccc.Client["findCellsPaged"]>[0]) => ({
    cells: profiles.filter(p => p.cell.cellOutput.type?.eq(search.script)).map(p => changed === "index" ? changeCapacity(p.cell) : p.cell),
    lastCursor: "done",
  }));
  const live = jest.fn(async (outPoint: ccc.OutPointLike) => {
    const cell = profiles.find(p => p.cell.outPoint.eq(outPoint))?.cell;
    return changed === "live" && cell ? changeCapacity(cell) : cell;
  });
  f.scope.client.findCellsPaged = indexed;
  f.scope.client.getCellLiveNoCache = live;

  const {signal} = new AbortController();
  await expect(readAdminTipCapability(f.scope, f.registry, signal)).resolves.toMatchObject({available: true});
  expect(ccc.ClientPublicTestnet).toHaveBeenLastCalledWith({url, fallbacks: [], timeout: 12_000});
  const deploymentClient = jest.mocked(reviewedQaDeploymentReaders).mock.calls.at(-1)![0].client;
  expect(deploymentClient).not.toBe(f.scope.client);
  expect(deploymentClient.url).toBe(url);
  expect(reviewedQaDeploymentReaders).toHaveBeenLastCalledWith(expect.objectContaining({client:deploymentClient}), signal);
  expect(readReviewed).toHaveBeenCalled();
  expect(indexed).toHaveBeenCalledTimes(3);
  for (const {cell} of profiles) {
    expect(indexed).toHaveBeenCalledWith(expect.objectContaining({script: cell.cellOutput.type, scriptType: "type", scriptSearchMode: "exact", withData: false}), "asc", 100, undefined);
    expect(live).toHaveBeenCalledWith(cell.outPoint, false, true);
  }
  expect(f.scope.client.getCellLive).not.toHaveBeenCalled();

  const timeout = new DOMException("Aborted", "AbortError");
  readReviewed.mockRejectedValueOnce(timeout);
  await expect(readAdminTipCapability(f.scope, f.registry)).rejects.toBe(timeout);
  expect(logProtocolCheck).toHaveBeenCalledWith(expect.objectContaining({
    flow:"tipping", stage:"community-deployment", result:"unavailable", endpoint:url,
  }));
  expect(indexed).toHaveBeenCalledTimes(3);

  changed = "index";
  await expect(readAdminTipCapability(f.scope, f.registry)).rejects.toThrow();
  changed = "live";
  await expect(readAdminTipCapability(f.scope, f.registry)).rejects.toThrow();
});


test("v4 keeps every original financial hash; a validated reviewer revision replaces ProtocolLock only",()=>{
 const f=fixture(),pin=mockPins[0];expect(reviewerCompatibleTipHashes(f.scope,pin)).toEqual(pin.dataHashes);
 const release=jest.requireActual("@/config/reviewer-access-release.json"),replacement=release.codes.ckboostProtocolLock,tx=h("7"),revision=h("8");
 const scope={...f.scope,protocolHash:release.protocolTypeHash},p={...pin,registryTypeHash:release.registryTypeHash};
 const runtime={schema:"ckboost-isolated-testnet-runtime/v5",profileHash:release.profileHash,revisionHash:revision,current:{testnet:{ckboostProtocolLock:{dataHash:replacement.dataHash,contractSize:replacement.byteLength,transactionHash:tx}}},reviewerAuthorization:{revisionHash:revision,transactionHash:tx,codes:[{name:"ckboostProtocolLock",dataHash:replacement.dataHash,transactionHash:tx}]}};
 mockRuntime=runtime;
 expect(reviewerCompatibleTipHashes(scope,p)).toEqual({...pin.dataHashes,protocolLock:replacement.dataHash});
 for(const key of ["profileHash","revisionHash"] as const){const old=runtime[key];runtime[key]=h("f");expect(()=>reviewerCompatibleTipHashes(scope,p)).toThrow(/compatibility proof/);runtime[key]=old;}
 runtime.current.testnet.ckboostProtocolLock.dataHash=h("f");expect(()=>reviewerCompatibleTipHashes(scope,p)).toThrow(/compatibility proof/);
});
