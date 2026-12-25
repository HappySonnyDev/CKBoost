import {ccc} from "@ckb-ccc/connector-react";
import {CampaignData,ConnectedTypeID,ProtocolData,UserData} from "ssri-ckboost/types";
import {decodeClaimablePoolData,encodeClaimablePoolData} from "ckb-claimable-pool-lock";
import {encodeAdminRegistry,registryCanonical,type AdminRegistryData} from "../admin-registry-model";
import {readRewardSettlementSnapshot} from "../reward-settlement-history";
import {buildRewardSettlementPreview} from "../reward-settlement-model";
import * as claims from "../leaderboard-claims";
jest.mock("../leaderboard-claims",()=>({...jest.requireActual("../leaderboard-claims"),readPublicLeaderboardSettlement:jest.fn()}));
import {findRewardPool,rewardPeriodPools} from "../reward-period-pools";
import {readPeriodPoolResults} from "../reward-period-settlements";
import {finalLeaderboardWitness,readFinalLeaderboardEvidence} from "../leaderboard-final-evidence";
import {makeProfileReadScope} from "../profile-model";
import {adminCampaignsFixture} from "./admin-campaigns-fixtures";
import {userHash as h} from "./admin-users-fixtures";
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
const START=1800000000000,END=START+20000;

test("a registry entry freezes one ranking for three independent settlement ids and rejects gaps or conflicting evidence",async()=>{
  const token=ccc.Script.from({codeHash:h("3"),hashType:"type",args:h("1")});
  const f=fixture(token),root=f.registryData.periods[0];
  root.additionalPools=[
    {asset:{id:f.pointsType.hash(),kind:"points",symbol:"Points",decimals:0,typeScript:f.pointsType},totalAmount:"1000",tiers:root.tiers},
    {asset:{id:token.hash(),kind:"udt",symbol:"QAUDT",decimals:0,typeScript:token},totalAmount:"200",tiers:root.tiers},
  ];
  const [base,points,udt]=rewardPeriodPools(root);
  expect(findRewardPool([root],points.id)?.period).toEqual(points);
  expect(findRewardPool([{...root,id:"different"}],points.id)).toBeUndefined();
  expect(()=>encodeAdminRegistry({...f.registryData,periods:[root,points]})).toThrow();
  expect(()=>encodeAdminRegistry({...f.registryData,periods:[{...root,additionalPools:[root]}]})).toThrow();
  const registryCell=f.state(f.registryCell.cellOutput,encodeAdminRegistry(f.registryData),4n);
  const options={...f.options,registryCell,rankAllWallets:true};
  const records=new Map<string,claims.PublicLeaderboardSettlement>();
  const reader=jest.mocked(claims.readPublicLeaderboardSettlement).mockImplementation(async(_,id)=>records.get(id)??null);
  try{
    await expect(readRewardSettlementSnapshot({...options,periodId:points.id})).rejects.toThrow(/Publish CKB first/);
    for (const [i,pool] of [base,points,udt].entries()){
      const preview=buildRewardSettlementPreview(await readRewardSettlementSnapshot({...options,periodId:pool.id}));
      const {anchor,configDigest}=preview;
      const tx=ccc.Transaction.from({witnesses:[finalLeaderboardWitness(preview)]});
      const evidenceHash=ccc.hashCkb(ccc.bytesFrom(registryCanonical(preview),"utf8"));
      const finalPreview=readFinalLeaderboardEvidence(tx,evidenceHash);
      records.set(pool.id,{transactionHash:tx.hash(),finalPreview,claims:preview.payouts.map(()=>({claimed:false})),
        record:{periodId:pool.id,configHash:configDigest,anchorHash:anchor.hash,anchorHeight:BigInt(anchor.number),
          anchorTimeMs:BigInt(anchor.timestampMs),payouts:preview.payouts}} as unknown as claims.PublicLeaderboardSettlement);
      const checked=await readPeriodPoolResults(f.scope,root);
      expect(checked?.results.map(p=>!!p.settlement)).toEqual([true,i>=1,i>=2]);
    }
    const previews=Array.from(records.values(),r=>r.finalPreview!);
    expect(new Set(previews.map(p=>p.periodKey)).size).toBe(3);
    expect(previews.map(p=>p.payouts[0].amount)).toEqual(["40","400","80"]);
    await expect(readRewardSettlementSnapshot({...options,periodId:udt.id,anchor:{...previews[0].anchor,hash:h("4")}})).rejects.toThrow(/frozen/);
    previews[1].ranking[0].points="90";
    await expect(readPeriodPoolResults(f.scope,root)).rejects.toThrow(/same frozen leaderboard/);
    expect(f.client.sendTransaction).not.toHaveBeenCalled();
  }finally{reader.mockReset();}
});
function fixture(acceptedToken?:ccc.Script){
  const f=adminCampaignsFixture(),userId=h("b"),protocol=ProtocolData.decode(f.protocolCell.outputData);protocol.campaigns_approved=[f.campaignId];
  if(acceptedToken)protocol.protocol_config.script_code_hashes.accepted_udt_type_scripts.push(acceptedToken);
  const headers=new Map<bigint,ccc.ClientBlockHeader>();for(let i=0n;i<=20n;i++)headers.set(i,{number:i,hash:`0x${(i+100n).toString(16).padStart(64,"0")}`,timestamp:BigInt(i<5n?START+Number(i-5n)*1000:i<14n?START+Number(i-5n)*1000:END+1000+Number(i-14n)*1000)} as ccc.ClientBlockHeader);
  const parents=new Map<ccc.Hex,ccc.ClientTransactionResponse>(),live=new Map<string,ccc.Cell>();let seed=1000n;
  const key=(p:ccc.OutPointLike)=>{const point=ccc.OutPoint.from(p);return `${point.txHash}:${point.index}`;};
  function store(tx:ccc.Transaction,height:bigint){parents.set(tx.hash(),{transaction:tx,status:"committed",blockNumber:height,blockHash:headers.get(height)!.hash} as ccc.ClientTransactionResponse);return tx;}
  function state(output:ccc.CellOutputLike,data:ccc.Hex,height:bigint){const tx=store(ccc.Transaction.from({inputs:[{previousOutput:{txHash:`0x${(++seed).toString(16).padStart(64,"0")}`,index:0}}],outputs:[output],outputsData:[data]}),height),cell=ccc.Cell.from({outPoint:{txHash:tx.hash(),index:0},cellOutput:tx.outputs[0],outputData:data});live.set(key(cell.outPoint),cell);return cell;}
  const protocolCell=state(f.protocolCell.cellOutput,ccc.hexFrom(ProtocolData.encode(protocol)),1n),scope=makeProfileReadScope(f.client,protocolCell,f.address,"testnet");
  const userData=UserData.decode(UserData.encode({...f.data,verification_data:{telegram_personal_chat_id:123,identity_verification_data:[]},submission_records:[{campaign_type_id:f.campaignId,quest_id:1,submission_timestamp:START+1000,submission_content:"nevent-offline"}]}));
  const userCell=state({capacity:100000000000n,lock:f.targetLock,type:{codeHash:h("5"),hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:userId,connected_key:scope.protocolHash}))}},ccc.hexFrom(UserData.encode(userData)),2n);
  const campaign=CampaignData.decode(f.campaignCell.outputData);campaign.quests[0].accepted_submission_user_type_ids=[userId];const campaignCell=state(f.campaignCell.cellOutput,ccc.hexFrom(CampaignData.encode(campaign)),3n);
  const registryData:AdminRegistryData={schema:"ckboost-admin-registry/v1",protocolTypeHash:scope.protocolHash,revision:"1",tipping:{expirationSeconds:"0",thresholdsShannons:[],approverLockHashes:[]},attestations:[{userTypeId:userId,userTypeHash:userCell.cellOutput.type!.hash(),walletLockHash:f.targetLock.hash(),verified:true,verifiedAt:START-2000,verifiedByLockHash:f.lock.hash(),userOutPoint:{txHash:userCell.outPoint.txHash,index:"0x0"},userDataHash:ccc.hashCkb(userCell.outputData)}],periods:[{id:"qa",name:"Offline canonical history",startAtMs:START,endAtMs:END,timeZone:"UTC",asset:{id:"ckb",kind:"ckb",symbol:"CKB",decimals:8},totalAmount:"100",tiers:[{fromRank:1,toRank:1,shareBps:4000},{fromRank:2,toRank:2,shareBps:2500},{fromRank:3,toRank:3,shareBps:1500},{fromRank:4,toRank:10,shareBps:2000}],eligibility:{minimumPoints:"1",minimumApprovedQuests:1,verification:"manual"}}]};
  const registryScript=ccc.Script.from({codeHash:h("d"),hashType:"type",args:ccc.hexFrom(ccc.bytesConcat(h("e"),scope.protocolHash))}),registryCell=state({capacity:100000000000n,lock:registryScript,type:registryScript},encodeAdminRegistry(registryData),4n);
  const funding=store(ccc.Transaction.from({inputs:[{previousOutput:{txHash:h("f"),index:1}}],outputs:Array.from({length:4},()=>({capacity:100000000000n,lock:f.lock})),outputsData:["0x","0x","0x","0x"]}),1n);
  const pointsType=ccc.Script.from({codeHash:h("6"),hashType:"type",args:scope.protocolHash});
  let mint=store(ccc.Transaction.from({inputs:[{previousOutput:{txHash:funding.hash(),index:0}}],outputs:[{lock:f.targetLock,type:pointsType},{capacity:85000000000n,lock:f.lock}],outputsData:[ccc.hexFrom(ccc.numLeToBytes(2,16)),"0x"]}),5n);
  let indexed=[{txHash:mint.hash(),blockNumber:5n,txIndex:0n,cells:[{isInput:false,cellIndex:0n}]}];
  Object.assign(f.client,{getTipHeader:jest.fn(async()=>headers.get(20n)),getHeaderByNumberNoCache:jest.fn(async n=>headers.get(ccc.numFrom(n))),getTransactionNoCache:jest.fn(async hash=>parents.get(ccc.hexFrom(hash))),getCellLiveNoCache:jest.fn(async p=>live.get(key(p))),findTransactionsPaged:jest.fn(async()=>({transactions:indexed,lastCursor:"terminal"})),findCellsPagedNoCache:jest.fn(async search=>({cells:ccc.Script.from(search.script).codeHash===h("5")?[userCell]:[campaignCell],lastCursor:"terminal"})),requestor:{request:jest.fn(async()=>({block_number:"0x14",block_hash:headers.get(20n)!.hash}))},getTransaction:jest.fn(()=>{throw Error("Cached parent forbidden");}),getCellLive:jest.fn(()=>{throw Error("Cached live forbidden");}),findCellsPaged:jest.fn(()=>{throw Error("Cached indexer forbidden");}),sendTransaction:jest.fn(()=>{throw Error("No send");})});
  function replaceMint(tx:ccc.Transaction){parents.delete(mint.hash());mint=store(tx,5n);indexed=[{...indexed[0],txHash:mint.hash()}];}
  function addIndexed(tx:ccc.Transaction,height:bigint){store(tx,height);indexed.push({txHash:tx.hash(),blockNumber:height,txIndex:0n,cells:[{isInput:false,cellIndex:0n}]});}
  const options={scope,registryCell,periodId:"qa"};return {...f,scope,protocolCell,registryCell,registryData,userCell,userData,campaignCell,parents,headers,live,pointsType,funding,store,state,replaceMint,addIndexed,key,options,get mint(){return mint;}};
}
/** Real deployed TypeID/codec shape; the tiny binary and committed parents
 * here are explicitly synthetic unit-test evidence, never deployment data. */
function poolFixture(){
  const f=fixture(),codeType=ccc.Script.from({codeHash:"0x00000000000000000000000000000000000000000000000000545950455f4944",hashType:"type",args:"0x6953e9905a3c922da6974aafdbaf3b22965982894c558a0a125e8dc796a5b8a2"}),binary="0x7f454c46020101000000000000000000" as ccc.Hex;
  const code=f.state({lock:f.lock,type:codeType},binary,1n),claimablePool={codeHash:codeType.hash(),codeOutPoint:code.outPoint,codeDataHash:ccc.hashCkb(binary),codeBytes:ccc.bytesFrom(binary).length};
  const poolLock=ccc.Script.from({codeHash:claimablePool.codeHash,hashType:"type",args:f.lock.hash()}),data=encodeClaimablePoolData([{claimantLockHash:f.targetLock.hash(),amount:2n}]),tx=f.mint.clone();
  tx.outputs[0]=ccc.CellOutput.from({lock:poolLock,type:f.pointsType},data);tx.outputsData[0]=data;f.replaceMint(tx);
  function changePool(change:(tx:ccc.Transaction)=>void){const next=f.mint.clone();change(next);f.replaceMint(next);}
  return {...f,code,poolLock,claimablePool,changePool,options:{...f.options,claimablePool},get poolMint(){return f.mint;}};
}
test("reads complete canonical Points history and current eligibility at a6-confirmed anchor with no writes/cache",async()=>{
  const f=fixture(),s=await readRewardSettlementSnapshot(f.options),p=buildRewardSettlementPreview(s);expect(s.anchor.number).toBe("14");expect(s.participants).toEqual([expect.objectContaining({points:"2",approvedQuests:1,manual:true,telegram:true,userTypeId:h("b"),lockHash:f.targetLock.hash()})]);expect(p.payouts[0].amount).toBe("40");expect(p.unallocatedAmount).toBe("60");expect(s.coverage).toMatchObject({historyComplete:true,historicalApprovalTimeProven:false,transactionsScanned:1,mintTransactions:1});expect(f.client.findTransactionsPaged).toHaveBeenCalledWith(expect.objectContaining({script:f.pointsType,scriptType:"type",scriptSearchMode:"exact",groupByTransaction:true,filter:{blockRange:[0,15n]}}),"asc",100,undefined);expect(f.client.getTransaction).not.toHaveBeenCalled();expect(f.client.findCellsPaged).not.toHaveBeenCalled();expect(f.client.getCellLive).not.toHaveBeenCalled();expect(f.client.sendTransaction).not.toHaveBeenCalled();
});
test.each([[START,true],[START-1,false],[END,false],[END-1,true]])("uses block timestamp half-open period at %s",async(time,included)=>{const f=fixture();f.headers.set(5n,{...f.headers.get(5n)!,timestamp:BigInt(time)});const s=await readRewardSettlementSnapshot(f.options);expect(s.participants.length).toBe(included?1:0);});
test("proves out-of-period Points events without loading their unrelated input parents", async () => {
  const f = fixture();
  const oldFunding = h("c");
  const oldEvent = f.mint.clone();
  oldEvent.inputs[0].previousOutput = ccc.OutPoint.from({txHash: oldFunding, index: 0});
  f.addIndexed(oldEvent, 4n);
  jest.mocked(f.client.getTransactionNoCache).mockImplementation(async hash => {
    if (hash === oldFunding) throw new Error("Unrelated historical input parent timed out");
    return f.parents.get(ccc.hexFrom(hash));
  });

  const snapshot = await readRewardSettlementSnapshot(f.options);
  expect(snapshot.participants).toEqual([expect.objectContaining({points: "2"})]);
  expect(snapshot.coverage).toMatchObject({transactionsScanned: 2, mintTransactions: 1});
  expect(f.client.getTransactionNoCache).toHaveBeenCalledWith(oldEvent.hash());
  expect(f.client.getHeaderByNumberNoCache).toHaveBeenCalledWith(4n);
  expect(f.client.getTransactionNoCache).toHaveBeenCalledWith(f.funding.hash());
  expect(f.client.getTransactionNoCache).not.toHaveBeenCalledWith(oldFunding);

  f.parents.get(oldEvent.hash())!.blockHash = h("f");
  await expect(readRewardSettlementSnapshot(f.options)).rejects.toThrow(/canonical/i);
  expect(f.client.getTransactionNoCache).not.toHaveBeenCalledWith(oldFunding);
});
test("deduplicates grouped history transaction IDs across complete pagination",async()=>{const f=fixture();const tx={txHash:f.mint.hash(),blockNumber:5n,txIndex:0n,cells:[]};jest.mocked(f.client.findTransactionsPaged).mockImplementation(async(_k,_o,_l,after)=>({transactions:after?[]:[tx,tx],lastCursor:after?"end":"next"}));const s=await readRewardSettlementSnapshot({...f.options,limits:{pageSize:2}});expect(s.participants[0].points).toBe("2");expect(s.coverage.transactionsScanned).toBe(1);expect(f.client.findTransactionsPaged).toHaveBeenCalledTimes(2);});
test("rejects incomplete pagination and budgets instead of using a partial score",async()=>{const f=fixture();jest.mocked(f.client.findTransactionsPaged).mockImplementation(async()=>({transactions:[{txHash:f.mint.hash(),blockNumber:5n,txIndex:0n,cells:[]}],lastCursor:"same"}));await expect(readRewardSettlementSnapshot({...f.options,limits:{pageSize:1,maxPages:2}})).rejects.toThrow(/pagination/);});
test("ignores a normal transfer but rejects mixed transfer-plus-mint attribution",async()=>{for(const amount of [2,3]){const f=fixture(),tx=ccc.Transaction.from({inputs:[{previousOutput:{txHash:f.mint.hash(),index:0}}],outputs:[{lock:f.lock,type:f.pointsType}],outputsData:[ccc.hexFrom(ccc.numLeToBytes(amount,16))]});f.addIndexed(tx,6n);if(amount===2)expect((await readRewardSettlementSnapshot(f.options)).participants[0].points).toBe("2");else await expect(readRewardSettlementSnapshot(f.options)).rejects.toThrow(/existing Points inputs/);}});
test.each([false,true])("rejects positive mint with old Points even when every wallet net is nonnegative (second wallet: %s)",async secondWallet=>{
  const f=fixture(),outputs:ccc.CellOutputLike[]=[{lock:f.targetLock,type:f.pointsType}],data=[ccc.hexFrom(ccc.numLeToBytes(3n,16))];if(secondWallet){outputs.push({lock:f.lock,type:f.pointsType});data.push(ccc.hexFrom(ccc.numLeToBytes(1n,16)));}
  const tx=ccc.Transaction.from({inputs:[{previousOutput:{txHash:f.mint.hash(),index:0}}],outputs,outputsData:data});f.addIndexed(tx,6n);
  await expect(readRewardSettlementSnapshot(f.options)).rejects.toThrow(/including valid merged mint\/transfer.*standalone mint/i);expect(f.client.sendTransaction).not.toHaveBeenCalled();
});
test("excludes prior leaderboard mint only from the exact canonical ledger input type",async()=>{const f=fixture(),type=ccc.Script.from({codeHash:h("e"),hashType:"type",args:f.scope.protocolHash}),ledger=f.state({capacity:100000000000n,lock:f.lock,type},"0x",2n),tx=f.mint.clone();tx.inputs.push(ccc.CellInput.from({previousOutput:ledger.outPoint}));f.replaceMint(tx);const s=await readRewardSettlementSnapshot({...f.options,ledgerType:type});expect(s.participants).toEqual([]);expect(s.coverage.excludedSettlementTransactions).toBe(1);const other=await readRewardSettlementSnapshot({...f.options,ledgerType:{...type,args:h("f")}});expect(other.participants[0].points).toBe("2");});
test.each(["missing-parent","body-hash","header","future-user","spent-user","changed-final","reorg","indexer-lag"])("fails closed for %s evidence",async mode=>{
  const f=fixture();if(mode==="missing-parent")f.parents.delete(f.funding.hash());if(mode==="body-hash")f.parents.get(f.mint.hash())!.transaction=ccc.Transaction.from({});if(mode==="header")f.parents.get(f.mint.hash())!.blockHash=h("f");if(mode==="future-user")f.parents.get(f.userCell.outPoint.txHash)!.blockNumber=15n;if(mode==="spent-user")f.live.delete(f.key(f.userCell.outPoint));if(mode==="changed-final"){let calls=0;jest.mocked(f.client.getCellLiveNoCache).mockImplementation(async(...args)=>{if(ccc.OutPoint.from(args[0]).eq(f.userCell.outPoint)&&++calls>1)return undefined;return f.live.get(f.key(args[0]));});}if(mode==="reorg"){let calls=0;jest.mocked(f.client.getHeaderByNumberNoCache).mockImplementation(async n=>{const height=ccc.numFrom(n),header=f.headers.get(height);return height===14n&&++calls>1?{...header!,hash:h("f")}:header;});}if(mode==="indexer-lag")(f.client as unknown as {requestor:{request:jest.Mock}}).requestor.request.mockResolvedValue({block_number:"0x13",block_hash:f.headers.get(19n)!.hash});await expect(readRewardSettlementSnapshot(f.options)).rejects.toThrow();expect(f.client.sendTransaction).not.toHaveBeenCalled();
});
test("does not treat currently approved records as proof of historic approval time, or zero-score wallets as winners",async()=>{const f=fixture();f.headers.set(5n,{...f.headers.get(5n)!,timestamp:BigInt(END)});const s=await readRewardSettlementSnapshot(f.options),p=buildRewardSettlementPreview(s);expect(s.coverage.historicalApprovalTimeProven).toBe(false);expect(p.payouts).toEqual([]);expect(p.unallocatedAmount).toBe("100");});
test("cancellation and absent indexer support stop before any partial snapshot can escape",async()=>{const f=fixture(),c=new AbortController();c.abort();await expect(readRewardSettlementSnapshot({...f.options,signal:c.signal})).rejects.toThrow(/cancel/i);expect(f.client.getTipHeader).not.toHaveBeenCalled();delete (f.client as unknown as {requestor?:unknown}).requestor;await expect(readRewardSettlementSnapshot(f.options)).rejects.toThrow(/coverage/);});
test("rejects a different Registry protocol binding before reading network evidence",async()=>{
  const f=fixture(),foreign=ccc.Script.from({...f.registryCell.cellOutput.type!,args:ccc.hexFrom(ccc.bytesConcat(h("e"),h("f")))});
  f.registryCell.cellOutput.type=foreign;f.registryCell.cellOutput.lock=foreign;
  await expect(readRewardSettlementSnapshot(f.options)).rejects.toThrow(/protocol-bound/);
  expect(f.client.getTipHeader).not.toHaveBeenCalled();
});
test("ignores other protocols but refuses two current User identities for the same scored wallet",async()=>{
  const f=fixture(),foreign=f.state({...f.userCell.cellOutput,type:{...f.userCell.cellOutput.type!,args:ccc.hexFrom(ConnectedTypeID.encode({type_id:h("c"),connected_key:h("d")}))}},f.userCell.outputData,2n);
  jest.mocked(f.client.findCellsPagedNoCache).mockImplementation(async search=>({cells:ccc.Script.from(search.script).codeHash===h("5")?[foreign,f.userCell]:[f.campaignCell],lastCursor:"end"}));
  expect((await readRewardSettlementSnapshot(f.options)).coverage.userCells).toBe(1);
  const duplicate=f.state({...f.userCell.cellOutput,type:{...f.userCell.cellOutput.type!,args:ccc.hexFrom(ConnectedTypeID.encode({type_id:h("c"),connected_key:f.scope.protocolHash}))}},f.userCell.outputData,2n);
  jest.mocked(f.client.findCellsPagedNoCache).mockImplementation(async search=>({cells:ccc.Script.from(search.script).codeHash===h("5")?[f.userCell,duplicate]:[f.campaignCell],lastCursor:"end"}));
  await expect(readRewardSettlementSnapshot(f.options)).rejects.toThrow(/ambiguous current User/);
});
test("refuses malformed Points quantities and missing approved Campaign records",async()=>{
  const f=fixture(),tx=f.mint.clone();tx.outputsData[0]="0x00";f.replaceMint(tx);
  await expect(readRewardSettlementSnapshot(f.options)).rejects.toThrow(/Uint128/);
  const missing=fixture();jest.mocked(missing.client.findCellsPagedNoCache).mockImplementation(async search=>({cells:ccc.Script.from(search.script).codeHash===h("5")?[missing.userCell]:[],lastCursor:"end"}));
  await expect(readRewardSettlementSnapshot(missing.options)).rejects.toThrow(/approved Campaign/);
});
test("caps globally concurrent canonical parent requests at four",async()=>{
  const f=fixture(),tx=f.mint.clone();
  for(let i=0;i<12;i++){const extra=f.state({capacity:10000000000n,lock:f.lock},"0x",1n);tx.inputs.push(ccc.CellInput.from({previousOutput:extra.outPoint}));}
  f.replaceMint(tx);let active=0,peak=0;
  jest.mocked(f.client.getTransactionNoCache).mockImplementation(async hash=>{active++;peak=Math.max(peak,active);try{await new Promise(resolve=>setTimeout(resolve,1));return f.parents.get(ccc.hexFrom(hash));}finally{active--;}});
  expect((await readRewardSettlementSnapshot(f.options)).participants[0].points).toBe("2");expect(peak).toBe(4);
});
test("exhausted read budgets, deadlines and a changed caller scope produce no partial snapshot",async()=>{
  const f=fixture();await expect(readRewardSettlementSnapshot({...f.options,limits:{maxReads:1}})).rejects.toThrow(/budget/);
  const stalled=fixture();jest.mocked(stalled.client.getTipHeader).mockImplementation(()=>new Promise(()=>{}));await expect(readRewardSettlementSnapshot({...stalled.options,limits:{deadlineMs:5}})).rejects.toThrow(/timed out/i);
  const changed=fixture();await expect(readRewardSettlementSnapshot({...changed.options,isCurrent:()=>false})).rejects.toThrow(/changed/);expect(changed.client.getTipHeader).not.toHaveBeenCalled();
});
test("uses an immutable protocol capture rather than mixing a transient caller mutation into eligibility",async()=>{
  const f=fixture(),approved=[...f.scope.protocol.campaigns_approved];let anchorReads=0;
  jest.mocked(f.client.findTransactionsPaged).mockImplementation(async()=>{f.scope.protocol.campaigns_approved=[];return {transactions:[{txHash:f.mint.hash(),blockNumber:5n,txIndex:0n,cells:[]}],lastCursor:"end"};});
  jest.mocked(f.client.getHeaderByNumberNoCache).mockImplementation(async n=>{const height=ccc.numFrom(n);if(height===14n&&++anchorReads>1)f.scope.protocol.campaigns_approved=approved;return f.headers.get(height);});
  expect((await readRewardSettlementSnapshot(f.options)).participants[0].approvedQuests).toBe(1);
});
test("attributes a canonical pinned pool mint to its proven recipient and does not score the later claim twice",async()=>{
  const f=poolFixture();expect(f.claimablePool.codeHash).toBe("0x458cacb13a3c40e6d046468e7fe3f5c2c93f0581062e269dc9ffec4858346cb6");expect(ccc.bytesFrom(f.poolMint.outputsData[0])).toHaveLength(68);
  const priorTx=ccc.Transaction.from({inputs:[{previousOutput:{txHash:f.funding.hash(),index:2}}],outputs:[{lock:f.targetLock,type:f.pointsType}],outputsData:[ccc.hexFrom(ccc.numLeToBytes(1n,16))]});f.addIndexed(priorTx,4n);
  const empty=encodeClaimablePoolData([]),claim=ccc.Transaction.from({inputs:[{previousOutput:{txHash:f.poolMint.hash(),index:0}},{previousOutput:{txHash:priorTx.hash(),index:0}}],outputs:[f.poolMint.outputs[0],{lock:f.targetLock,type:f.pointsType}],outputsData:[empty,ccc.hexFrom(ccc.numLeToBytes(3n,16))]});
  f.addIndexed(claim,6n);const s=await readRewardSettlementSnapshot(f.options);
  expect(s.participants).toEqual([expect.objectContaining({lockHash:f.targetLock.hash(),lockScript:{codeHash:f.targetLock.codeHash,hashType:f.targetLock.hashType,args:f.targetLock.args},points:"2",approvedQuests:1})]);expect(s.coverage).toMatchObject({mintTransactions:1,poolMintTransactions:1,transactionsScanned:3});
  expect(buildRewardSettlementPreview(s).payouts[0].amount).toBe("40");
});
test("round-trips the actual public e80a review's complete 68-byte pool payload",()=>{
  const data="0x010000000000000000000000000000000100000036495d2ce662042a50ff73e1be89227fa05ea044d84b954041e119d4a11e338b01000000000000000000000000000000",decoded=decodeClaimablePoolData(data);
  expect(decoded).toEqual({remainingAmount:1n,entries:[{claimantLockHash:"0x36495d2ce662042a50ff73e1be89227fa05ea044d84b954041e119d4a11e338b",amount:1n}]});expect(encodeClaimablePoolData(decoded)).toBe(data);
});
test("requires the complete code pin and fails if its exact binary, parent or live code proof changes",async()=>{
  const noPin=poolFixture();await expect(readRewardSettlementSnapshot({...noPin.options,claimablePool:undefined})).rejects.toThrow(/verified exact ClaimablePool/);
  for(const mode of ["hash","size","point","parent","spent","changed-final"]){const f=poolFixture();if(mode==="hash")f.claimablePool.codeDataHash=h("f");if(mode==="size")f.claimablePool.codeBytes++;if(mode==="point")f.claimablePool.codeOutPoint=ccc.OutPoint.from({txHash:h("f"),index:0});if(mode==="parent")f.parents.delete(f.code.outPoint.txHash);if(mode==="spent")f.live.delete(f.key(f.code.outPoint));if(mode==="changed-final"){let calls=0;jest.mocked(f.client.getCellLiveNoCache).mockImplementation(async p=>ccc.OutPoint.from(p).eq(f.code.outPoint)&&++calls>2?undefined:f.live.get(f.key(p)));}await expect(readRewardSettlementSnapshot(f.options)).rejects.toThrow();}
});
test.each(["sum","duplicate","unknown-recipient","unknown-recycler","foreign-lock","wrong-hash-type","noncanonical"])("rejects %s ClaimablePool mint attribution",async mode=>{
  const f=poolFixture();f.changePool(tx=>{if(mode==="sum")tx.outputsData[0]=ccc.hexFrom(ccc.bytesConcat(ccc.numLeToBytes(3n,16),ccc.bytesFrom(tx.outputsData[0]).slice(16)));if(mode==="duplicate")tx.outputsData[0]=encodeClaimablePoolData([{claimantLockHash:f.targetLock.hash(),amount:1n},{claimantLockHash:f.targetLock.hash(),amount:1n}]);if(mode==="unknown-recipient")tx.outputsData[0]=encodeClaimablePoolData([{claimantLockHash:h("a"),amount:2n}]);if(mode==="unknown-recycler")tx.outputs[0].lock=ccc.Script.from({...f.poolLock,args:h("a")});if(mode==="foreign-lock")tx.outputs[0].lock=ccc.Script.from({...f.poolLock,codeHash:h("a")});if(mode==="wrong-hash-type")tx.outputs[0].lock=ccc.Script.from({...f.poolLock,hashType:"data"});if(mode==="noncanonical")tx.outputsData[0]=`${tx.outputsData[0]}00`;});
  const reasons:Record<string,RegExp>={sum:/remaining amount/,duplicate:/Duplicate or invalid ClaimablePool recipient/,"unknown-recipient":/no verified current User full lock/,"unknown-recycler":/recycler has no canonical plain funding input/,"foreign-lock":/verified exact ClaimablePool identity/,"wrong-hash-type":/Malformed exact ClaimablePool lock/};
  await expect(readRewardSettlementSnapshot(f.options)).rejects.toThrow(reasons[mode]);expect(f.client.sendTransaction).not.toHaveBeenCalled();
});
test("rejects duplicate pool recipients across outputs and pool claims mixed with new mint",async()=>{
  const duplicate=poolFixture();duplicate.changePool(tx=>{tx.outputs.push(tx.outputs[0].clone());tx.outputsData.push(tx.outputsData[0]);});await expect(readRewardSettlementSnapshot(duplicate.options)).rejects.toThrow(/Duplicate ClaimablePool/);
  const mixed=poolFixture(),claimAndMint=ccc.Transaction.from({inputs:[{previousOutput:{txHash:mixed.poolMint.hash(),index:0}}],outputs:[{lock:mixed.targetLock,type:mixed.pointsType}],outputsData:[ccc.hexFrom(ccc.numLeToBytes(3n,16))]});mixed.addIndexed(claimAndMint,6n);await expect(readRewardSettlementSnapshot(mixed.options)).rejects.toThrow(/existing Points inputs/);
});
test("must resolve every pool entry, not just the first registered recipient",async()=>{
  const f=poolFixture();f.changePool(tx=>{tx.outputsData[0]=encodeClaimablePoolData([{claimantLockHash:f.targetLock.hash(),amount:2n},{claimantLockHash:h("a"),amount:1n}]);});
  await expect(readRewardSettlementSnapshot(f.options)).rejects.toThrow(/no verified current User full lock/);
});
test("re-proves the same reviewed anchor and whole preview after a new canonical block",async()=>{
  const f=poolFixture(),before=await readRewardSettlementSnapshot(f.options);
  const next={...f.headers.get(20n)!,number:21n,hash:h("a"),timestamp:BigInt(END+8000)};f.headers.set(21n,next);jest.mocked(f.client.getTipHeader).mockResolvedValue(next);(f.client as unknown as {requestor:{request:jest.Mock}}).requestor.request.mockResolvedValue({block_number:"0x15",block_hash:next.hash});
  const after=await readRewardSettlementSnapshot({...f.options,anchor:before.anchor});
  expect(after.anchor).toEqual(before.anchor);expect(after.anchor.tipNumber).toBe("20");expect(registryCanonical(buildRewardSettlementPreview(after))).toBe(registryCanonical(buildRewardSettlementPreview(before)));
  expect(f.client.getHeaderByNumberNoCache).toHaveBeenCalledWith(14n);
});
test.each(["hash","timestamp","depth","tip-regression","future-user","spent"])("fixed anchor still rejects %s",async mode=>{
  const f=fixture(),snapshot=await readRewardSettlementSnapshot(f.options),anchor={...snapshot.anchor};
  if(mode==="hash")anchor.hash=h("f");if(mode==="timestamp")anchor.timestampMs++;if(mode==="depth")anchor.confirmationTarget=5;if(mode==="tip-regression")jest.mocked(f.client.getTipHeader).mockResolvedValue(f.headers.get(19n)!);if(mode==="future-user")f.parents.get(f.userCell.outPoint.txHash)!.blockNumber=15n;if(mode==="spent")f.live.delete(f.key(f.userCell.outPoint));
  await expect(readRewardSettlementSnapshot({...f.options,anchor})).rejects.toThrow();expect(f.client.sendTransaction).not.toHaveBeenCalled();
});
test("ignores a different full Points protocol type and excludes exact-ledger pool mints",async()=>{
  const f=poolFixture();f.changePool(tx=>{tx.outputs[0].type=ccc.Script.from({...f.pointsType,args:h("a")});tx.outputs.push(ccc.CellOutput.from({lock:f.targetLock,type:f.pointsType},ccc.numLeToBytes(1n,16)));tx.outputsData.push(ccc.hexFrom(ccc.numLeToBytes(1n,16)));});expect((await readRewardSettlementSnapshot(f.options)).participants[0].points).toBe("1");
  const own=poolFixture(),ledgerType=ccc.Script.from({codeHash:h("e"),hashType:"type",args:own.scope.protocolHash}),ledger=own.state({lock:own.lock,type:ledgerType},"0x",2n);own.changePool(tx=>{tx.inputs.push(ccc.CellInput.from({previousOutput:ledger.outPoint}));});const s=await readRewardSettlementSnapshot({...own.options,ledgerType});expect(s.participants).toEqual([]);expect(s.coverage.excludedSettlementTransactions).toBe(1);
});

function indexedMints() {
  const f = fixture(), hashes = [f.mint.hash()], wallets = [f.targetLock.hash()];
  for (let i = 1; i <= 4; i++) {
    const tx = f.mint.clone();
    tx.inputs[0].previousOutput = f.state({capacity: 100000000000n, lock: f.lock}, "0x", 1n).outPoint;
    tx.outputs[0].lock = ccc.Script.from({codeHash: f.targetLock.codeHash, hashType: f.targetLock.hashType, args: ccc.hexFrom([i, 0, 1])});
    f.addIndexed(tx, BigInt(5 + i));
    hashes.push(tx.hash());
    wallets.push(tx.outputs[0].lock.hash());
  }
  return {f, hashes, wallets};
}

test.each([
  {network: "testnet" as const, rankAllWallets: true, concurrency: 4},
  {network: "testnet" as const, rankAllWallets: false, concurrency: 1},
  {network: "mainnet" as const, rankAllWallets: true, concurrency: 1},
])("preserves indexed mint order on $network with rankAllWallets=$rankAllWallets", async ({network, rankAllWallets, concurrency}) => {
  const {f, hashes, wallets} = indexedMints();
  Object.defineProperty(f.client, "addressPrefix", {value: network === "mainnet" ? "ckb" : "ckt"});
  let active = 0, peak = 0;
  const finished: ccc.Hex[] = [];
  jest.mocked(f.client.getTransactionNoCache).mockImplementation(async hash => {
    const id = ccc.hexFrom(hash);
    if (!hashes.includes(id)) return f.parents.get(id);
    active++;
    peak = Math.max(active, peak);
    try {
      await new Promise(resolve => setTimeout(resolve, id === hashes[0] ? 15 : 1));
      finished.push(id);
      return f.parents.get(id);
    } finally { active--; }
  });
  const snapshot = await readRewardSettlementSnapshot({...f.options, scope: {...f.scope, network}, rankAllWallets});
  expect(peak).toBe(concurrency);
  expect(finished[0] === hashes[0]).toBe(concurrency === 1);
  expect(snapshot.participants.map(item => item.lockHash)).toEqual(wallets);
  expect(snapshot.coverage).toMatchObject({transactionsScanned: 5, mintTransactions: 5});
});

test("rejects a noncanonical mint in a parallel batch before fetching the next batch", async () => {
  const {f, hashes} = indexedMints();
  f.parents.get(hashes[2])!.blockHash = h("f");
  await expect(readRewardSettlementSnapshot({...f.options, rankAllWallets: true})).rejects.toThrow(/canonical/);
  expect(f.client.getTransactionNoCache).not.toHaveBeenCalledWith(hashes[4]);
});

test("cancelling a QA leaderboard batch prevents further mint proofs", async () => {
  const {f, hashes} = indexedMints(), control = new AbortController();
  jest.mocked(f.client.getTransactionNoCache).mockImplementation(async hash => {
    const id = ccc.hexFrom(hash);
    if (id === hashes[1]) control.abort();
    return f.parents.get(id);
  });
  await expect(readRewardSettlementSnapshot({...f.options, rankAllWallets: true, signal: control.signal})).rejects.toThrow(/cancel|abort/i);
  expect(f.client.getTransactionNoCache).not.toHaveBeenCalledWith(hashes[4]);
});
