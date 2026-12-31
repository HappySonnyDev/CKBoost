import {ccc}from"@ckb-ccc/connector-react";
import {CampaignData,ConnectedTypeID,ProtocolData}from"ssri-ckboost/types";
import {rewardQaFixture,h}from"./reward-qa.fixture";
import {readCreationAuthorization,getCreationCapabilities}from"../creation-authorization";
import {reviewerCodePins,verifyReviewerCodes}from"../reviewer-access-code";
import {prepareCampaignReviewers,validateCampaignReviewer,campaignReviewerAction}from"../campaign-reviewer-actions";
import {acceptCampaignReviewer,changeCampaignReviewers,encodeCampaignReviewers}from"../reviewer-access";
let mockRuntime:ReturnType<typeof rewardQaFixture>["runtime"];
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells",()=>({fetchProtocolCell:jest.fn()}));jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("../creation-authorization",()=>({...jest.requireActual("../creation-authorization"),readCreationAuthorization:jest.fn()}));
jest.mock("../reviewer-access-code",()=>({reviewerCodePins:jest.fn(),verifyReviewerCodes:jest.fn()}));
jest.mock("@/lib/pending-transactions",()=>({registerPendingTransaction:jest.fn()}));
function fixture(f=rewardQaFixture()){
 mockRuntime=f.runtime;const parents=new Map<ccc.Hex,ccc.ClientTransactionResponse>();let seq=800;
 for(const c of [f.protocolCell,f.campaignCell,f.plain]){f.lives.delete(f.point(c.outPoint));const tx=ccc.Transaction.from({inputs:[{previousOutput:{txHash:h(seq++),index:0}}],outputs:[c.cellOutput],outputsData:[c.outputData]});c.outPoint.txHash=tx.hash();parents.set(tx.hash(),{transaction:tx,status:"committed",blockNumber:100n,blockHash:h(90)}as ccc.ClientTransactionResponse);f.lives.set(f.point(c.outPoint),c);}
 Object.assign(f.client,{url:f.runtime.rpcUrl,getTipHeader:jest.fn(async()=>({number:110n})),getHeaderByNumberNoCache:jest.fn(async()=>({hash:h(90)})),getTransactionNoCache:jest.fn(async(hash:ccc.Hex)=>parents.get(hash)),findCells:jest.fn(async function*(){yield f.plain;}),estimateCycles:jest.fn(async()=>1_000_000n)});
 jest.mocked(readCreationAuthorization).mockImplementation(async()=>{f.snapshot.campaignData=CampaignData.decode(f.campaignCell.outputData);f.snapshot.capabilities=getCreationCapabilities(f.snapshot.lockHash,f.protocolCell,f.snapshot.protocolData,{id:f.campaignId,cell:f.campaignCell,data:f.snapshot.campaignData});return f.snapshot;});
 jest.mocked(reviewerCodePins).mockImplementation(()=>(["ckboostProtocolLock","ckboostCampaignType"]as const).map(name=>({name,outPoint:{txHash:f.runtime.current.testnet[name]!.transactionHash as ccc.Hex,index:f.runtime.current.testnet[name]!.index},typeHash:f.runtime.current.testnet[name]!.typeHash,dataHash:h(77),byteLength:3})));
 jest.mocked(verifyReviewerCodes).mockResolvedValue();
 const next=()=>encodeCampaignReviewers([{lock:h(44),permission:"view",accepted:false}]);
 const preview=()=>prepareCampaignReviewers(f.signer,f.campaignId,next(),"manage",()=>true,f.storage);
 return{...f,parents,preview};
}
function pendingInvitation(permission:"view"|"edit"="view",invitee?:ccc.Hex){
 const f=rewardQaFixture({codeHash:h(100),hashType:"type",args:`0x${"23".repeat(22)}`});
 const manager=h(42),reviewer={lock:invitee??f.actorHash,permission,accepted:false};
 const other={lock:h(43),permission:"edit" as const,accepted:false};
 // Set up the actual pending campaign and a non-manager before hashing the
 // mock parent transactions. The ordinary manager fixture defaults to both roles.
 const protocol=f.snapshot.protocolData;
 protocol.protocol_config.admin_lock_hash_vec=[manager];
 protocol.endorsers_whitelist=[];
 protocol.campaigns_approved=[];
 f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(protocol));
 f.campaignCell.cellOutput.lock.args=ccc.hexFrom(ConnectedTypeID.encode({type_id:manager,connected_key:f.runtime.protocol.typeHash}));
 // An upgrade revokes the previously accepted View until the same reviewer accepts Edit.
 const before=permission==="edit"
  ? changeCampaignReviewers(encodeCampaignReviewers([{...reviewer,permission:"view",accepted:true},other]),[reviewer,other])
  : encodeCampaignReviewers([reviewer,other]);
 f.data.endorser_lock_hash=manager;
 f.data.status=0;
 f.data.staff_lock_hash_vec=before as ccc.Hex[];
 f.campaignCell.outputData=ccc.hexFrom(CampaignData.encode(f.data));
 const base=fixture(f),next=acceptCampaignReviewer(before,reviewer.lock);
 const accept=(words=next)=>prepareCampaignReviewers(f.signer,f.campaignId,words,"accept",()=>true,f.storage);
 return {...base,reviewer,other,accept};
}
beforeEach(()=>jest.clearAllMocks());
describe("Reviewer invitation acceptance on an unapproved QA campaign",()=>{
 test.each(["view","edit"] as const)("%s changes only the invitee's acceptance bit, with exact inputs, fee and change",async permission=>{
  const f=pendingInvitation(permission),p=await f.accept(),{tx,caps}=validateCampaignReviewer(p);
  expect(caps).toMatchObject({isApproved:false,roles:{reviewerPending:true,admin:false,owner:false},
   canManageStaff:false,canViewSubmissions:false,canExportSubmissions:false,canEditCampaign:false,canReviewSubmissions:false});
  const expected=encodeCampaignReviewers([{...f.reviewer,accepted:true},f.other]);
  expect(p).toMatchObject({operation:"accept",actorLockHash:f.actorHash,nextWords:expected,feeShannons:"100000",addedStorageShannons:"0"});
  expect(tx.inputs.map(i=>i.previousOutput)).toEqual([f.campaignCell.outPoint,f.plain.outPoint]);
  expect(tx.outputs).toHaveLength(2);
  expect(tx.outputs[0].eq(f.campaignCell.cellOutput)).toBe(true);
  expect(tx.outputsData).toEqual([ccc.hexFrom(CampaignData.encode({...f.data,staff_lock_hash_vec:expected as ccc.Hex[]})),"0x"]);
  expect(tx.outputs[1].lock.eq(f.actor)).toBe(true);
  expect(tx.outputs[1].type).toBeUndefined();
  expect(tx.outputs[1].capacity).toBe(f.plain.cellOutput.capacity-100_000n);
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
 });
 test.each(["view","edit"] as const)("%s access requires the exact signed preview and six confirmations",async permission=>{
  const f=pendingInvitation(permission),p=await f.accept(),preview=ccc.Transaction.fromBytes(p.transactionHex);
  // Distinguish the saved witness from the preview placeholder without a real signature.
  const dummy=ccc.hexFrom(ccc.WitnessArgs.from({lock:new Uint8Array(85).fill(0x55)}).toBytes());
  f.signOnly.mockImplementationOnce(async input=>{
   const copy=input.clone();copy.witnesses[1]=dummy;return copy;
  });
  const signed=await campaignReviewerAction.sign(f.signer,p,()=>true,f.storage);
  expect(f.signOnly).toHaveBeenCalledTimes(1);
  expect(ccc.hexFrom(f.signOnly.mock.calls[0][0].toBytes())).toBe(p.transactionHex);
  const tx=ccc.Transaction.fromBytes(signed.transactionHex);
  expect(tx.hash()).toBe(p.transactionHash);
  expect(tx.witnesses).toEqual([preview.witnesses[0],dummy]);
  expect(f.rawSend).not.toHaveBeenCalled();
  const receipt=await campaignReviewerAction.broadcast(f.signer,f.campaignId,f.actorHash,()=>true,f.storage);
  expect(f.rawSend).toHaveBeenCalledTimes(1);
  expect(ccc.hexFrom(ccc.Transaction.from(f.rawSend.mock.calls[0][0]).toBytes())).toBe(signed.transactionHex);
  const committed={transaction:preview,status:"committed",blockNumber:106n,blockHash:h(90)} as ccc.ClientTransactionResponse;
  f.parents.set(tx.hash(),committed);
  await expect(campaignReviewerAction.confirmation(f.client,receipt)).rejects.toThrow(/exact signed bytes/);
  committed.transaction=tx;
  const cell=ccc.Cell.from({outPoint:{txHash:tx.hash(),index:0},cellOutput:tx.outputs[0],outputData:tx.outputsData[0]});
  f.lives.set(f.point(cell.outPoint),cell);
  await expect(campaignReviewerAction.confirmation(f.client,receipt)).resolves.toEqual({status:"pending",confirmations:5});
  await expect(campaignReviewerAction.archiveConfirmed(f.client,receipt,()=>true,f.storage)).rejects.toThrow(/six canonical/);
  Object.assign(f.client,{getTipHeader:jest.fn(async()=>({number:111n}))});
  await expect(campaignReviewerAction.confirmation(f.client,receipt)).resolves.toEqual({status:"confirmed",confirmations:6});
  await campaignReviewerAction.archiveConfirmed(f.client,receipt,()=>true,f.storage);
  expect(campaignReviewerAction.read(f.campaignId,f.actorHash,f.storage)).toBeNull();
  const after=getCreationCapabilities(f.actorHash,f.protocolCell,f.snapshot.protocolData,{id:f.campaignId,cell,data:CampaignData.decode(cell.outputData)});
  const edit=permission==="edit";
  expect(after).toMatchObject({isApproved:false,roles:{reviewerPending:false,reviewerView:true,reviewerEdit:edit},
   canViewSubmissions:true,canExportSubmissions:true,canReviewSubmissions:edit,canEditCampaign:edit,canManageStaff:false});
 });
 test("an unrelated actor cannot accept a pending invitation or sign the invitee's preview",async()=>{
  const uninvited=pendingInvitation("view",h(99));
  await expect(uninvited.accept()).rejects.toThrow(/no pending invitation/);
  expect(uninvited.signOnly).not.toHaveBeenCalled();
  const f=pendingInvitation(),p=await f.accept(),stranger=rewardQaFixture();
  expect(stranger.actorHash).not.toBe(f.actorHash);
  // Keep the RPC client and cached authorization the same to isolate the signer check.
  Object.assign(stranger.signer,{client:f.client});
  await expect(campaignReviewerAction.sign(stranger.signer,p,()=>true,f.storage)).rejects.toThrow(/signing wallet changed/);
  expect(stranger.signOnly).not.toHaveBeenCalled();
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
 });
 test("a View invitee cannot grant Edit or accept a second invitation",async()=>{
  const f=pendingInvitation(),accepted={...f.reviewer,accepted:true};
  for(const rows of [[{...accepted,permission:"edit" as const},f.other],[accepted,{...f.other,accepted:true}]]){
   await expect(f.accept(encodeCampaignReviewers(rows))).rejects.toThrow(/own unchanged pending invitation/);
  }
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
 });
 test("rejects a plain input one shannon short of the fee plus minimum change",async()=>{
  const f=pendingInvitation();
  f.plain.cellOutput.capacity=ccc.CellOutput.from({lock:f.actor},"0x").capacity+100_000n-1n;
  await expect(f.accept()).rejects.toThrow(/one plain Testnet CKB cell/);
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
 });
 test.each([
  ["fee",/wallet change were altered/],
  ["input",/reviewer inputs or transaction body changed/],
  ["spent",/prerequisite changed, was spent/],
  ["revoked",/current permissions or campaign state changed/],
 ] as const)("blocks %s changes before the invitee signs",async (mode,reason)=>{
  const f=pendingInvitation(),p=await f.accept(),tx=ccc.Transaction.fromBytes(p.transactionHex);
  if(mode==="fee")tx.outputs[1].capacity--;
  if(mode==="input")tx.inputs[1].previousOutput.txHash=h(99);
  if(mode==="spent")f.lives.delete(f.point(f.plain.outPoint));
  if(mode==="revoked")f.campaignCell.outputData=ccc.hexFrom(CampaignData.encode({...f.data,staff_lock_hash_vec:encodeCampaignReviewers([f.other]) as ccc.Hex[]}));
  const altered={...p,transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes())};
  await expect(campaignReviewerAction.sign(f.signer,altered,()=>true,f.storage)).rejects.toThrow(reason);
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
 });
});
test("a QA manager cannot be added as a reviewer during preparation",async()=>{
 const f=fixture(),next=encodeCampaignReviewers([{lock:f.actorHash,permission:"view",accepted:false}]);
 await expect(prepareCampaignReviewers(f.signer,f.campaignId,next,"manage",()=>true,f.storage)).rejects.toThrow(/already manages/);
 expect(verifyReviewerCodes).not.toHaveBeenCalled();
 expect(f.client.findCells).not.toHaveBeenCalled();
});
test('reviewer updates preserve all campaign fields, rewards, approval counters and native/token funding',async()=>{const f=fixture(),p=await f.preview(),{tx}=validateCampaignReviewer(p),next=CampaignData.decode(tx.outputsData[0]);expect(ccc.hexFrom(CampaignData.encode({...next,staff_lock_hash_vec:f.data.staff_lock_hash_vec}))).toBe(f.campaignCell.outputData);expect(tx.inputs).toHaveLength(2);expect(tx.outputs).toHaveLength(2);expect(tx.outputs[0].capacity).toBe(f.campaignCell.cellOutput.capacity);expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();});
test('destination, fee, permission, reward, body and witness mutation cannot reach signing',async()=>{for(const mode of ['owner','fee','permission','rewards','witness','deps']){const f=fixture(),p=await f.preview(),tx=ccc.Transaction.fromBytes(p.transactionHex);if(mode==='owner')tx.outputs[0].lock=f.actor;if(mode==='fee')tx.outputs[1].capacity--;if(mode==='permission')p.nextWords=encodeCampaignReviewers([{lock:h(44),permission:'edit',accepted:false}]);if(mode==='rewards'){const d=CampaignData.decode(tx.outputsData[0]);d.quests[0].points=0n;tx.outputsData[0]=ccc.hexFrom(CampaignData.encode(d));}if(mode==='witness')tx.witnesses[0]='0x';if(mode==='deps')tx.cellDeps.pop();expect(()=>validateCampaignReviewer({...p,transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes())})).toThrow();}});
test('fresh code, permissions, account and input changes prevent a wallet signature',async()=>{for(const mode of ['code','input','wallet','permission']){const f=fixture(),p=await f.preview();if(mode==='code')jest.mocked(verifyReviewerCodes).mockRejectedValueOnce(Error('Code changed'));if(mode==='input')f.lives.delete(f.point(f.plain.outPoint));if(mode==='wallet')f.signer.getRecommendedAddressObj=async()=>({script:ccc.Script.from({codeHash:h(55),hashType:'type',args:'0x'})})as never;if(mode==='permission')f.snapshot.lockHash=h(55);await expect(campaignReviewerAction.sign(f.signer,p,()=>true,f.storage)).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();}});
test('durable signed receipt precedes one raw attempt; lost ACK cannot repeat sign/send',async()=>{const f=fixture(),p=await f.preview(),r=await campaignReviewerAction.sign(f.signer,p,()=>true,f.storage);f.rawSend.mockImplementation(async()=>{expect(campaignReviewerAction.read(f.campaignId,f.actorHash,f.storage)?.phase).toBe('broadcast-attempted');throw Error('ACK lost');});await expect(campaignReviewerAction.broadcast(f.signer,f.campaignId,f.actorHash,()=>true,f.storage)).rejects.toThrow('ACK lost');expect(campaignReviewerAction.read(f.campaignId,f.actorHash,f.storage)?.transactionHex).toBe(r.transactionHex);await expect(campaignReviewerAction.sign(f.signer,p,()=>true,f.storage)).rejects.toThrow(/already saved/);await expect(campaignReviewerAction.broadcast(f.signer,f.campaignId,f.actorHash,()=>true,f.storage)).rejects.toThrow(/no unsubmitted/i);expect(f.rawSend).toHaveBeenCalledTimes(1);});
test('storage failure and account switch during signing retain recovery without submission',async()=>{const f=fixture(),p=await f.preview();await expect(campaignReviewerAction.sign(f.signer,p,()=>true,{...f.storage,setItem(){throw Error('storage full');}})).rejects.toThrow('storage full');expect(f.signOnly).not.toHaveBeenCalled();let active=true;f.signOnly.mockImplementation(async tx=>{active=false;return tx;});await expect(campaignReviewerAction.sign(f.signer,p,()=>active,f.storage)).rejects.toThrow();expect(campaignReviewerAction.read(f.campaignId,f.actorHash,f.storage)?.phase).toBe('signed');expect(f.rawSend).not.toHaveBeenCalled();});
test('confirmed receipts archive only after exact signed bytes and canonical confirmations',async()=>{const f=fixture(),p=await f.preview(),r=await campaignReviewerAction.sign(f.signer,p,()=>true,f.storage),tx=ccc.Transaction.fromBytes(r.transactionHex);f.parents.set(tx.hash(),{transaction:tx,status:'committed',blockNumber:100n,blockHash:h(90)}as ccc.ClientTransactionResponse);await expect(campaignReviewerAction.archiveConfirmed(f.client,r,()=>true,f.storage)).resolves.toBeUndefined();expect(campaignReviewerAction.read(f.campaignId,f.actorHash,f.storage)).toBeNull();expect([...f.values.keys()].some(k=>k.endsWith(':confirmed:'+r.transactionHash))).toBe(true);});
