import {ccc} from "@ckb-ccc/connector-react";
import {adminTipAssets, adminTipRegistryCapability, canonicalAdminTipAsset, readAdminTipDepositDelta,validateTipSettingsDraft,readProtocolTip,readAdminTips,buildAdminTipRows,buildProtocolTipRows,assertProtocolTipSupport,isProtocolTipApprover,tipExpirationTag,makeAdminTipData} from "../admin-tipping-model";
import {ConnectedTypeID,TippingData} from "ssri-ckboost/types";
import {encodeAdminRegistry,type AdminRegistryData} from "../admin-registry-model";
import type {AdminTipCapability} from "../admin-tipping-capability";
import {adminUsersFixture,userHash as h} from "./admin-users-fixtures";
import {isPublicTip,needsTipReview} from "../tip-review-queue";
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/services/udt-registry",()=>({udtRegistry:{getTokenByScriptHash:()=>({network:"testnet",symbol:"TEST",decimals:6})}}));
function depositFixture(delta=3000000000n){const f=adminUsersFixture(),lock=ccc.Script.from({codeHash:h("4"),hashType:"type",args:f.scope.protocolHash});const parent=ccc.Transaction.from({inputs:[{previousOutput:{txHash:h("e"),index:0}}],outputs:[{capacity:50000000000n,lock:f.lock},{capacity:10000000000n,lock}],outputsData:["0x","0x"]});const tx=ccc.Transaction.from({inputs:[{previousOutput:{txHash:parent.hash(),index:0}},{previousOutput:{txHash:parent.hash(),index:1}}],outputs:[{capacity:10000000000n+delta,lock},{capacity:50000000000n-delta-100000000n,lock:f.lock}],outputsData:["0x","0x"]});f.client.getTransaction=jest.fn().mockResolvedValue({transaction:parent,status:"committed",blockNumber:10n});return{...f,lock,parent,tx};}
describe("Per-proposal validity",()=>{
  it("keeps older drafts untagged and rejects any explicit duration without verified authorization",async()=>{
    const f=adminUsersFixture(),draft={title:"Title",recipient:f.targetAddress.toString(),summary:"Summary",rewards:[{assetId:"points",amount:"1"}]};
    const data=await makeAdminTipData(f.scope,draft);
    expect(data.metadata.contribution_type_tags).toEqual([]);
    await expect(makeAdminTipData(f.scope,{...draft,expirationSeconds:"0"})).rejects.toThrow(/verified independent QA/);
  });
  it("matches the contract's inclusive duration limit and zero-policy semantics",()=>{
    for (const [seconds,limit] of [["1","1"],["604800","604800"],["31536000","0"],["0","0"]]){
      expect(tipExpirationTag(seconds,limit)).toBe(`ckboost:expiration-seconds:${seconds}`);
    }
    for (const [seconds,limit] of [["0","1"],["100","99"],["31536001","0"],["-1","0"],["","0"],["1e2","0"],["0.5","0"]]){
      expect(()=>tipExpirationTag(seconds,limit)).toThrow(/expiration/);
    }
  });
});
describe("Tipping approval policy changes",()=>{
  const f=adminUsersFixture(),amount=10000000000n;
  const rules={expirationSeconds:"0",thresholdsShannons:[amount.toString()],approverLockHashes:[h("c")]};
  function record(id:ccc.Hex,status:string,votes:ccc.Hex[],ckb=amount,grantedAt=status==="granted"?1795600020000n:0n){
    const type=ccc.Script.from({codeHash:h("7"),hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:id,connected_key:f.scope.protocolHash}))});
    const outputData=ccc.hexFrom(TippingData.encode({
      target_lock_hash:f.lock.hash(),proposer_lock_hash:f.lock.hash(),supporter_lock_hashes:votes,
      metadata:{contribution_title:"QA example",short_description:"Fixture",long_description:"",contribution_type_tags:[],creation_timestamp:1795600000000n},
      rewards:{ckb_amount:ckb,points_amount:0n,udt_assets:[],nft_assets:[]},status,granted_at:grantedAt,
    }));
    const cell=ccc.Cell.from({outPoint:{txHash:id,index:0},cellOutput:{capacity:100000000000n,lock:f.protocolCell.cellOutput.lock,type},outputData});
    return {id,data:TippingData.decode(outputData),cell};
  }
  for(const read of [buildProtocolTipRows,buildAdminTipRows]){
    it(read.name+" expires both open statuses at the exact deadline without hiding paid grants",()=>{
      const deadline=1795600060000;
      const records=[
        record(h("a"),"created",[]),
        record(h("b"),"approved",[h("c")]),
        record(h("d"),"granted",[h("c")]),
      ];
      const at=(time:number)=>read(f.scope,records,{...rules,expirationSeconds:"60"},undefined,time);
      const before=at(deadline-1),after=at(deadline);
      expect(before.map(row=>row.status)).toEqual(["pending","endorsing","granted"]);
      expect(after.map(row=>row.status)).toEqual(["expired","expired","granted"]);
      expect(before.filter(isPublicTip).map(row=>row.id)).toEqual([h("b"),h("d")]);
      expect(after.filter(isPublicTip).map(row=>row.id)).toEqual([h("d")]);
      expect(after.filter(row=>needsTipReview(row,f.lock.hash()))).toHaveLength(0);
    });
    it(read.name+" preserves paid grants and applies the new inclusive boundary to open proposals",()=>{
      const records=[
        record(h("a"),"granted",[f.lock.hash()]),
        record(h("b"),"created",[]),
        record(h("c"),"created",[],amount-1n),
        record(h("d"),"approved",[f.lock.hash()]),
        record(h("e"),"granted",[f.lock.hash(),h("c")]),
      ];
      const previous=read(f.scope,records,{...rules,thresholdsShannons:["100000000000"]});
      const current=read(f.scope,records,rules);
      expect(current[0]).toEqual(previous[0]);
      expect(current[4]).toEqual(previous[4]);
      expect(previous[1]).toMatchObject({status:"pending",requiredApprovals:1});
      expect(current[1]).toMatchObject({status:"pending",requiredApprovals:2});
      expect(current[2]).toMatchObject({status:"pending",requiredApprovals:1});
      // Lowering the vote count cannot grant an existing proposal by itself.
      expect(previous[3]).toMatchObject({status:"endorsing",requiredApprovals:2});
      expect(previous[4]).toMatchObject({status:"granted",requiredApprovals:2});
    });
  }
  it("still rejects missing, zero, duplicate or undated grant evidence",()=>{
    const read=(votes:ccc.Hex[],time?:bigint)=>buildProtocolTipRows(f.scope,[record(h("a"),"granted",votes,amount,time)],rules);
    expect(()=>read([])).toThrow(/incomplete approval/);
    expect(()=>read([h("0")])).toThrow(/nonzero/);
    expect(()=>read([h("c"),h("c")])).toThrow(/duplicate supporters/i);
    expect(()=>read([h("c")],0n)).toThrow(/incomplete approval/);
  });
});
describe("Tipping complete asset and deposit evidence",()=>{
  it("preserves only an exact current legacy validity when changing other settings",()=>{
    const previous={expirationSeconds:"600",thresholdsShannons:[],approverLockHashes:[]},draft={expirationDays:"current:600",thresholdsCkb:["100"],approverLockHashes:[h("b")]};
    expect(validateTipSettingsDraft(draft,previous)).toEqual({expirationSeconds:"600",thresholdsShannons:["10000000000"],approverLockHashes:[h("b")]});
    expect(()=>validateTipSettingsDraft(draft)).toThrow(/exact current/);
    expect(()=>validateTipSettingsDraft({...draft,expirationDays:"current:86400"},previous)).toThrow(/exact current/);
    expect(validateTipSettingsDraft({...draft,expirationDays:"3"},previous).expirationSeconds).toBe("259200");
  });
  it("reads one exact public Tip for a non-Admin without opening the Admin list or forging a role",async()=>{
    const f=adminUsersFixture(),wallet=ccc.Script.from({...f.lock,args:"0x99"}),scope={...f.scope,walletLock:wallet,lockHash:wallet.hash(),address:ccc.Address.fromScript(wallet,f.client).toString()};
    const type=ccc.Script.from({codeHash:h("7"),hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:h("b"),connected_key:scope.protocolHash}))});
    const data={target_lock_hash:f.lock.hash(),proposer_lock_hash:f.lock.hash(),supporter_lock_hashes:[],metadata:{contribution_title:"Offline public detail",short_description:"actual codec",long_description:"",contribution_type_tags:[],creation_timestamp:1795600000000n},rewards:{ckb_amount:0n,points_amount:1n,udt_assets:[],nft_assets:[]},status:"created",granted_at:0n};
    const cell=ccc.Cell.from({outPoint:{txHash:h("b"),index:0},cellOutput:{capacity:100000000000n,lock:f.protocolCell.cellOutput.lock,type},outputData:ccc.hexFrom(TippingData.encode(data))});
    f.client.findCellsPaged=jest.fn(async()=>({cells:[cell],lastCursor:"done"}));
    const rows=await readProtocolTip(scope,h("b"));expect(rows).toHaveLength(1);expect(f.client.findCellsPaged).toHaveBeenCalledWith(expect.objectContaining({scriptSearchMode:"exact",script:expect.objectContaining({args:type.args})}),"asc",100,undefined);
    await expect(readAdminTips(scope)).rejects.toThrow(/Only current platform administrators/);
    expect(buildProtocolTipRows(scope,rows,{expirationSeconds:"0",thresholdsShannons:[],approverLockHashes:[]})[0].title).toBe("Offline public detail");
  });
  it("requires actual matching Registry bytes/capability and still reserves first approval for Admin",()=>{
    const f=adminUsersFixture(),wallet=ccc.Script.from({...f.lock,args:"0x99"}),scope={...f.scope,walletLock:wallet,lockHash:wallet.hash(),address:ccc.Address.fromScript(wallet,f.client).toString()};
    const script=ccc.Script.from({codeHash:h("e"),hashType:"type",args:ccc.hexFrom(ccc.bytesConcat(h("d"),scope.protocolHash))});
    const data:AdminRegistryData={schema:"ckboost-admin-registry/v1",protocolTypeHash:scope.protocolHash,revision:"0",tipping:{expirationSeconds:"0",thresholdsShannons:[],approverLockHashes:[scope.lockHash]},attestations:[],periods:[]};
    const cell=ccc.Cell.from({outPoint:{txHash:h("d"),index:0},cellOutput:{capacity:100000000000n,lock:script,type:script},outputData:encodeAdminRegistry(data)}),snapshot={available:true,unavailableReason:null,cell,data,transactionHash:cell.outPoint.txHash};
    const capability:AdminTipCapability={available:true,unavailableReason:null,manifest:{schema:"ckboost-admin-tipping-deployment/v1",network:"testnet",releaseId:"synthetic-offline-only",protocolTypeHash:scope.protocolHash,registryTypeHash:script.hash(),scripts:{tippingType:script,fundingLock:script,protocolLock:script}}};
    expect(isProtocolTipApprover(scope,snapshot,capability)).toBe(true);
    expect(isProtocolTipApprover(scope,snapshot,{...capability,available:false})).toBe(false);
    expect(isProtocolTipApprover(scope,snapshot,{...capability,manifest:{...capability.manifest!,registryTypeHash:h("c")}})).toBe(false);
    const forged={...snapshot,data:{...data,tipping:{...data.tipping,approverLockHashes:[scope.lockHash,h("f")]}}};expect(isProtocolTipApprover(scope,forged,capability)).toBe(false);
    const tipType={codeHash:h("7"),hashType:"type" as const,args:ccc.hexFrom(ConnectedTypeID.encode({type_id:h("b"),connected_key:scope.protocolHash}))};
    const tip=TippingData.decode(TippingData.encode({target_lock_hash:f.lock.hash(),proposer_lock_hash:f.lock.hash(),supporter_lock_hashes:[],metadata:{contribution_title:"Offline first-approval fixture",short_description:"",long_description:"",contribution_type_tags:[],creation_timestamp:1795600000000n},rewards:{ckb_amount:0n,points_amount:1n,udt_assets:[],nft_assets:[]},status:"created",granted_at:0n}));
    const tipCell=ccc.Cell.from({outPoint:{txHash:h("b"),index:0},cellOutput:{capacity:100000000000n,lock:f.protocolCell.cellOutput.lock,type:tipType},outputData:ccc.hexFrom(TippingData.encode(tip))}),record={id:h("b"),cell:tipCell,data:tip};
    expect(()=>assertProtocolTipSupport(scope,record,snapshot,capability)).toThrow(/first approval.*Admin/);
    expect(()=>assertProtocolTipSupport(f.scope,record,snapshot,capability)).not.toThrow();
  });
  it("does not let a matching asset label/id substitute another script, precision or asset kind",()=>{const f=adminUsersFixture(),assets=adminTipAssets(f.scope);expect(canonicalAdminTipAsset(f.scope,assets[1])).toEqual(assets[1]);expect(()=>canonicalAdminTipAsset(f.scope,{...assets[1],kind:"udt",typeScript:{codeHash:h("a"),hashType:"type",args:h("b")}})).toThrow(/complete configured asset/);expect(()=>canonicalAdminTipAsset(f.scope,{...assets[1],decimals:0})).toThrow(/complete configured asset/);expect(()=>canonicalAdminTipAsset(f.scope,{...assets[0],typeScript:{...assets[0].typeScript!,args:h("f")}})).toThrow(/complete configured asset/);});
  it("proves the exact pool net increase and Admin native capacity spend using canonical input parents",async()=>{const f=depositFixture();await expect(readAdminTipDepositDelta(f.scope,f.tx,adminTipAssets(f.scope)[1])).resolves.toBe(3000000000n);expect(f.client.getTransaction).toHaveBeenCalledTimes(1);});
  it("does not count an unchanged recycled pool output as a new deposit",async()=>{const f=depositFixture(0n);await expect(readAdminTipDepositDelta(f.scope,f.tx,adminTipAssets(f.scope)[1])).resolves.toBe(0n);});
  it("rejects malformed parents and a transaction without this Admin's ordinary signed capacity spend",async()=>{const bad=depositFixture();bad.client.getTransaction=jest.fn().mockResolvedValue({transaction:bad.tx,status:"committed",blockNumber:10n});await expect(readAdminTipDepositDelta(bad.scope,bad.tx,adminTipAssets(bad.scope)[1])).rejects.toThrow(/input parent/);const missing=depositFixture();missing.tx.inputs=[ccc.CellInput.from({previousOutput:{txHash:missing.parent.hash(),index:1}})];await expect(readAdminTipDepositDelta(missing.scope,missing.tx,adminTipAssets(missing.scope)[1])).rejects.toThrow(/Admin's signed native/);});
  it("keeps independent settings unavailable until paired VM/code/registry evidence exists",()=>{const f=adminUsersFixture();expect(adminTipRegistryCapability(f.scope)).toMatchObject({available:false,unavailableReason:expect.stringContaining("paired, reviewed")});});
});
