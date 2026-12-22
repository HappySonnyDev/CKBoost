import {ccc} from "@ckb-ccc/connector-react";
import {cccA} from "@ckb-ccc/core/advanced";
import {CampaignData,ProtocolData} from "ssri-ckboost/types";
import {rewardQaFixture,CKB,h} from "./reward-qa.fixture";
import {readCreationAuthorization} from "../creation-authorization";
import {verifyReviewerCodes} from "../reviewer-access-code";
import {qaCompletionTokenDependency} from "../qa-completion-token";
import {QA_UDT_TYPE_SCRIPT,QA_UDT_CODE_PIN} from "../qa-udt-setup";
import {prepareCompletionFunding,validateCompletionFunding,completionFundingAction,readCompletionFunding,readOriginalQuestFunding} from "../completion-funding";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core").ccc}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:jest.fn(()=>null)}));
jest.mock("../creation-authorization",()=>({...jest.requireActual("../creation-authorization"),readCreationAuthorization:jest.fn()}));
jest.mock("../reviewer-access-code",()=>({verifyReviewerCodes:jest.fn(async()=>{})}));
jest.mock("../qa-completion-token",()=>({qaCompletionTokenDependency:jest.fn()}));
const actor={codeHash:"0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb"as ccc.Hex,hashType:"type"as const,args:"0x1270de01d042a23bfab1dc06375138b48ea03d006900"as ccc.Hex};
function fixture(){
 const f=rewardQaFixture(actor);jest.mocked(getIsolatedRuntime).mockReturnValue(f.runtime);f.plain.cellOutput.capacity=5000n*CKB;
 for(const name of ["ckboostFundingLock","ckboostProtocolType"]as const){const pin=f.runtime.current.testnet[name]!,code="0x123456";pin.dataHash=ccc.hashCkb(code);pin.contractSize=3;const type=pin.typeScript??{codeHash:"0x00000000000000000000000000000000000000000000000000545950455f4944",hashType:"type"as const,args:"0x39384ea6acfd879ce2fb268d9721313e62fd8ef1268b0f7e265b74adc23ad6cc"};const cell=ccc.Cell.from({outPoint:{txHash:pin.transactionHash as ccc.Hex,index:pin.index},cellOutput:{lock:f.actor,type},outputData:code});expect(cell.cellOutput.type!.hash()).toBe(pin.typeHash);f.lives.set(f.point(cell.outPoint),cell);}
 f.snapshot.protocolData.protocol_config.script_code_hashes.ckb_boost_funding_lock_code_hash=f.runtime.current.testnet.ckboostFundingLock!.typeHash as ccc.Hex;f.snapshot.protocolData.protocol_config.script_code_hashes.accepted_udt_type_scripts=[ccc.Script.from(QA_UDT_TYPE_SCRIPT)];f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(f.snapshot.protocolData));
 f.data.status=0;f.data.quests[0].rewards_on_completion=[{points_amount:0,ckb_amount:100n*CKB,udt_assets:[{udt_script:QA_UDT_TYPE_SCRIPT,amount:100}],nft_assets:[]}];f.campaignCell.outputData=ccc.hexFrom(CampaignData.encode(f.data));
 const walletToken=ccc.Cell.from({outPoint:{txHash:h(4),index:0},cellOutput:{lock:f.actor,type:QA_UDT_TYPE_SCRIPT},outputData:ccc.hexFrom(ccc.numLeToBytes(800n,16))});f.lives.set(f.point(walletToken.outPoint),walletToken);
 const fundingLock={codeHash:f.runtime.current.testnet.ckboostFundingLock!.typeHash as ccc.Hex,hashType:"type"as const,args:f.campaignCell.cellOutput.type!.hash()};
 const existing=ccc.Cell.from({outPoint:{txHash:h(5),index:0},cellOutput:{lock:fundingLock,type:QA_UDT_TYPE_SCRIPT},outputData:ccc.hexFrom(ccc.numLeToBytes(100n,16))});f.lives.set(f.point(existing.outPoint),existing);
 Object.assign(f.client,{url:f.runtime.rpcUrl,estimateCycles:jest.fn(async()=>1000n),getTransactionNoCache:jest.fn(async()=>undefined),findCellsPagedNoCache:jest.fn(async()=>({cells:[existing],lastCursor:"done"})),findCells:jest.fn(async function*(){yield f.plain;yield walletToken;})});
 jest.mocked(readCreationAuthorization).mockImplementation(async()=>f.snapshot);jest.mocked(verifyReviewerCodes).mockResolvedValue();jest.mocked(qaCompletionTokenDependency).mockResolvedValue({outPoint:QA_UDT_CODE_PIN.outPoint,depType:"code"});
 const prepare=(native="0",token="100",guard=()=>true)=>prepareCompletionFunding(f.signer,f.campaignId,native,token,guard);
 return{...f,walletToken,existing,prepare};
}
afterEach(()=>{jest.mocked(getIsolatedRuntime).mockReturnValue(null);jest.clearAllMocks();});

describe("original quest funding (read only)",()=>{
 function ended(status=0){
  const f=fixture();
  f.snapshot.protocolData.campaigns_approved=[f.campaignId];
  f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(f.snapshot.protocolData));
  f.data.ending_time=200;
  f.data.status=status;
  f.data.quests[0].rewards_on_completion[0].ckb_amount=0;
  f.campaignCell.outputData=ccc.hexFrom(CampaignData.encode(f.data));
  return f;
 }
 test.each([0,5])("counts two QAUDT cells without treating their 308 tCKB capacity as rewards (stored status %i)",async status=>{
  const f=ended(status);
  f.existing.cellOutput.capacity=154n*CKB;
  const second=ccc.Cell.from({outPoint:{txHash:h(6),index:0},cellOutput:f.existing.cellOutput,outputData:f.existing.outputData});
  jest.mocked(f.client.findCellsPagedNoCache).mockResolvedValue({cells:[f.existing,second],lastCursor:"done"});
  await expect(readOriginalQuestFunding(f.signer,f.campaignId)).resolves.toMatchObject({
   native:false,udt:true,nativeBalance:0n,tokenBalance:200n,tokenCapacity:308n*CKB,
  });
  if(status===5)await expect(f.prepare()).rejects.toThrow(/unconcluded/);
  expect(f.client.findCells).not.toHaveBeenCalled();
  expect(f.signer.prepareTransaction).not.toHaveBeenCalled();
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
 });
 test("keeps a token-only campaign's remaining plain storage separate from token cell storage",async()=>{
  const f=ended();
  const plain=ccc.Cell.from({outPoint:{txHash:h(6),index:0},cellOutput:{lock:f.existing.cellOutput.lock,capacity:154n*CKB},outputData:"0x"});
  jest.mocked(f.client.findCellsPagedNoCache).mockResolvedValue({cells:[plain],lastCursor:"done"});
  await expect(readOriginalQuestFunding(f.signer,f.campaignId)).resolves.toMatchObject({
   native:false,udt:true,nativeBalance:154n*CKB,tokenBalance:0n,tokenCapacity:0n,
  });
 });
 test("rejects a cell held by another lock rather than merging separate reward pools",async()=>{
  const f=ended();
  jest.mocked(f.client.findCellsPagedNoCache).mockResolvedValue({cells:[f.existing,f.walletToken],lastCursor:"done"});
  await expect(readOriginalQuestFunding(f.signer,f.campaignId)).rejects.toThrow(/different lock/);
 });
 test("discards the scan if the same signer object switches account before returning",async()=>{
  const f=ended();
  const other=ccc.Script.from({...actor,args:"0x12"+"11".repeat(20)+"00" as ccc.Hex});
  jest.mocked(f.client.findCellsPagedNoCache).mockImplementationOnce(async()=>{
   Object.assign(f.signer,{getRecommendedAddressObj:async()=>({script:other})});
   return {cells:[f.existing],lastCursor:"done"};
  });
  await expect(readOriginalQuestFunding(f.signer,f.campaignId)).rejects.toThrow(/wallet changed/i);
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
 });
 test("refuses a live campaign before any funding scan",async()=>{
  const f=ended();
  f.data.ending_time=Math.floor(Date.now()/1000)+86400;
  f.campaignCell.outputData=ccc.hexFrom(CampaignData.encode(f.data));
  await expect(readOriginalQuestFunding(f.signer,f.campaignId)).rejects.toThrow(/after an approved campaign ends/);
  expect(f.client.findCellsPagedNoCache).not.toHaveBeenCalled();
 });
});
test.each(["before wallet", "during wallet preparation", "expired selection"])("rechecks the selected approval before signing (%s)",async mode=>{
 const f=fixture();
 const validate=jest.fn();
 const value=await prepareCompletionFunding(f.signer,f.campaignId,"200","100",()=>true,validate);
 expect(validate).toHaveBeenCalledWith(expect.objectContaining({nativeBalance:0n,tokenBalance:100n}));
 const changed=()=>{f.existing.outputData=ccc.hexFrom(ccc.numLeToBytes(101n,16));};
 if(mode==="before wallet")changed();
 if(mode==="expired selection")validate.mockImplementation(()=>{throw Error("Selection expired");});
 if(mode==="during wallet preparation")f.signer.prepareTransaction=jest.fn(async(raw:ccc.Transaction)=>{
  changed();
  return raw.clone();
 });
 await expect(completionFundingAction.sign(f.signer,value,()=>true,f.storage)).rejects.toThrow(
  mode==="expired selection"?"Selection expired":"Campaign funding changed. Return to review submissions");
 expect(f.signOnly).not.toHaveBeenCalled();
 expect(f.rawSend).not.toHaveBeenCalled();
 expect(completionFundingAction.read(f.campaignId,f.actorHash,f.storage)).toBeNull();
});
test("a stale approval cannot proceed to funding input selection",async()=>{
 const f=fixture();
 await expect(prepareCompletionFunding(f.signer,f.campaignId,"0","100",()=>true,
  ()=>{throw Error("Return to review submissions");})).rejects.toThrow("Return to review submissions");
 expect(f.client.findCells).not.toHaveBeenCalled();
 expect(f.signOnly).not.toHaveBeenCalled();
});
test.each(["wallet", "estimate", "last check", "reload"] as const)("keeps the original signature and blocks a changed balance at %s",async phase=>{
 const f=fixture();
 const prepared=await prepareCompletionFunding(f.signer,f.campaignId,"400","100",()=>true,()=>{});
 const covered=ccc.Cell.from({outPoint:{txHash:h(55),index:0},cellOutput:{lock:f.existing.cellOutput.lock,capacity:400n*CKB},outputData:"0x"});
 const addNative=()=>jest.mocked(f.client.findCellsPagedNoCache).mockResolvedValue({cells:[f.existing,covered],lastCursor:"done"});
 if(phase==="wallet")f.signOnly.mockImplementationOnce(async tx=>{addNative();return tx;});
 const signed=await completionFundingAction.sign(f.signer,prepared,()=>true,f.storage);
 expect(signed.fundingBaseline).toEqual({nativeBalance:"0",tokenBalance:"100"});
 if(phase==="estimate")jest.mocked(f.client.estimateCycles).mockImplementationOnce(async()=>{
  f.existing.outputData=ccc.hexFrom(ccc.numLeToBytes(200n,16));return 1000n;
 });
 if(phase==="last check")jest.mocked(f.client.findCellsPagedNoCache)
  .mockResolvedValueOnce({cells:[f.existing],lastCursor:"done"})
  .mockResolvedValueOnce({cells:[f.existing],lastCursor:"done"})
  .mockResolvedValue({cells:[f.existing,covered],lastCursor:"done"});
 if(phase==="reload")addNative();
 const storage=phase==="reload"?{...f.storage}:f.storage;
 await expect(completionFundingAction.broadcast(f.signer,f.campaignId,f.actorHash,()=>true,storage)).rejects.toThrow(/Campaign funding changed.*saved but not submitted/);
 expect(f.rawSend).not.toHaveBeenCalled();
 expect(completionFundingAction.read(f.campaignId,f.actorHash,storage)).toEqual(signed);
 await expect(completionFundingAction.sign(f.signer,prepared,()=>true,storage)).rejects.toThrow(/signature is already saved/);
 expect(f.signOnly).toHaveBeenCalledTimes(1);
});
test("an older signature without a funding baseline stays available for confirmation only",async()=>{
 const f=fixture(),prepared=await f.prepare();
 const signed=await completionFundingAction.sign(f.signer,prepared,()=>true,f.storage);
 const [key]=f.values.keys();
 const storage={...f.storage};
 storage.setItem(key,JSON.stringify({...signed,fundingBaseline:undefined}));
 const restored=completionFundingAction.read(f.campaignId,f.actorHash,storage)!;
 expect(restored.transactionHex).toBe(signed.transactionHex);
 await expect(completionFundingAction.broadcast(f.signer,f.campaignId,f.actorHash,()=>true,storage)).rejects.toThrow(/original funding balances are unavailable/);
 await expect(completionFundingAction.confirmation(f.client,restored)).resolves.toEqual({status:"unknown",confirmations:0});
 expect(f.rawSend).not.toHaveBeenCalled();
 expect(completionFundingAction.read(f.campaignId,f.actorHash,storage)).toEqual(restored);
});
const rpc=cccA.JsonRpcTransformers;
function decodeFundingResponse(raw:Parameters<typeof rpc.transactionResponseTo>[0]){
 const decoded=rpc.transactionResponseTo(raw);
 // Core and the React connector pin different CCC versions. Keep the exact
 // transaction bytes when crossing their client response types.
 return decoded && ccc.ClientTransactionResponse.from({
  ...decoded,transaction:ccc.Transaction.fromBytes(decoded.transaction.toBytes()),
 });
}
test.each(["missing transaction","RPC transaction:null","different hash","different witnesses"] as const)(
 "keeps a funding rejection unverified with %s and accepts the exact receipt later",async mismatch=>{
  const f=fixture(),prepared=await f.prepare("200","0");
  const receipt=await completionFundingAction.sign(f.signer,prepared,()=>true,f.storage);
  const original=ccc.Transaction.fromBytes(receipt.transactionHex),other=original.clone();
  if(mismatch==="different hash")other.outputs[0].capacity+=1n;
  if(mismatch==="different witnesses"){
   other.witnesses.push("0xabcd");
   expect(other.hash()).toBe(original.hash());
   expect(other.hashFull()).not.toBe(original.hashFull());
  }
  // Exercise the same RPC decoder as getTransactionNoCache. A raw rejected
  // status without the transaction is lost during decoding, not proof of failure.
  const rejected=(tx:ccc.Transaction|null)=>decodeFundingResponse({
   tx_status:{status:"rejected",reason:"offline fixture"},
   transaction:tx && rpc.transactionFrom(tx),
  });
  const first=mismatch==="missing transaction" ? {status:"rejected"} as ccc.ClientTransactionResponse
   : rejected(mismatch==="RPC transaction:null" ? null : other);
  if(mismatch==="RPC transaction:null")expect(first).toBeUndefined();
  jest.mocked(f.client.getTransactionNoCache).mockResolvedValueOnce(first).mockResolvedValueOnce(rejected(original));
  await expect(completionFundingAction.confirmation(f.client,receipt)).resolves.toEqual({status:"unknown",confirmations:0});
  expect(completionFundingAction.read(f.campaignId,f.actorHash,f.storage)).toEqual(receipt);
  await expect(completionFundingAction.confirmation(f.client,receipt)).resolves.toEqual({status:"rejected",confirmations:0});
  expect(completionFundingAction.read(f.campaignId,f.actorHash,f.storage)).toEqual(receipt);
  expect(f.signOnly).toHaveBeenCalledTimes(1);
  expect(f.rawSend).not.toHaveBeenCalled();
 });
test("rechecks an unproven RPC rejection through five and six canonical funding confirmations",async()=>{
 const f=fixture(),prepared=await f.prepare("200","0");
 const receipt=await completionFundingAction.sign(f.signer,prepared,()=>true,f.storage);
 const transaction=rpc.transactionFrom(ccc.Transaction.fromBytes(receipt.transactionHex));
 const committed=decodeFundingResponse({transaction,tx_status:{status:"committed",block_hash:h(90),block_number:"0x6a"}});
 let tip=110n;
 Object.assign(f.client,{getHeaderByNumberNoCache:async()=>({hash:h(90)}),getTipHeader:async()=>({number:tip})});
 jest.mocked(f.client.getTransactionNoCache)
  .mockResolvedValueOnce(decodeFundingResponse({transaction:null,tx_status:{status:"rejected"}}))
  .mockResolvedValueOnce(decodeFundingResponse({transaction,tx_status:{status:"pending"}}))
  .mockResolvedValue(committed);
 const confirm=()=>completionFundingAction.confirmation(f.client,receipt);
 await expect(confirm()).resolves.toEqual({status:"unknown",confirmations:0});
 await expect(confirm()).resolves.toEqual({status:"pending",confirmations:0});
 await expect(confirm()).resolves.toEqual({status:"pending",confirmations:5});
 const archive=()=>completionFundingAction.archiveConfirmed(f.client,receipt,()=>true,f.storage);
 await expect(archive()).rejects.toThrow(/six canonical confirmations/);
 expect(completionFundingAction.read(f.campaignId,f.actorHash,f.storage)).toEqual(receipt);
 tip=111n;
 await expect(confirm()).resolves.toEqual({status:"confirmed",confirmations:6});
 await archive();
 expect(completionFundingAction.read(f.campaignId,f.actorHash,f.storage)).toBeNull();
 expect(f.signOnly).toHaveBeenCalledTimes(1);
 expect(f.rawSend).not.toHaveBeenCalled();
});
test("separates unavailable reward amounts from a fee-only shortfall",async()=>{
 const f=fixture();
 await expect(f.prepare("0","801")).rejects.toMatchObject({reason:"balance"});
 f.plain.cellOutput.capacity=150n*CKB;
 await expect(f.prepare("200","0")).rejects.toMatchObject({reason:"balance"});
 const withoutFee=200n*CKB+ccc.CellOutput.from({lock:f.actor},"0x").capacity;
 f.plain.cellOutput.capacity=withoutFee;
 await expect(f.prepare("200","0")).rejects.toMatchObject({reason:"fee"});
 f.plain.cellOutput.capacity=withoutFee+100_000n;
 expect((await f.prepare("200","0")).feeShannons).toBe("100000");
});
test("fragmented or incompletely scanned funds are not proof of a low balance or fee shortage",async()=>{
 const f=fixture();
 f.plain.cellOutput.capacity=200n*CKB+ccc.CellOutput.from({lock:f.actor},"0x").capacity;
 const fragmented=ccc.Cell.from({...f.plain,outPoint:{txHash:h(27),index:0}});
 Object.assign(f.client,{findCells:jest.fn(async function*(){yield f.plain;yield fragmented;})});
 await expect(f.prepare("200","0")).rejects.toThrow("No plain wallet cell covers");
 Object.assign(f.client,{findCells:jest.fn(async function*(){for(let i=0;i<128;i++)yield f.walletToken;})});
 await expect(f.prepare("200","0")).rejects.toThrow("No plain wallet cell covers");
});
test("a mixed deposit conserves tokens, preserves wallet token storage and never consumes existing rewards",async()=>{
 const f=fixture(),p=await f.prepare("200","100"),v=validateCompletionFunding(p);expect(v.tx.inputs).toHaveLength(2);expect(v.tx.inputs.some(i=>i.previousOutput.eq(f.existing.outPoint))).toBe(false);expect(v.tx.inputs.some(i=>i.previousOutput.eq(f.campaignCell.outPoint))).toBe(false);expect(v.tx.inputs.some(i=>i.previousOutput.eq(f.protocolCell.outPoint))).toBe(false);
 expect(v.tx.outputsData.slice(0,3)).toEqual([ccc.hexFrom(ccc.numLeToBytes(100n,16)),"0x",ccc.hexFrom(ccc.numLeToBytes(700n,16))]);expect(v.tx.outputs[2].capacity).toBe(f.walletToken.cellOutput.capacity);expect(p.storageShannons).toBe(v.tx.outputs[0].capacity.toString());expect(p.feeShannons).toBe("100000");expect(v.tx.outputs[1].capacity).toBe(200n*CKB);
 expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();
});
test("native-only deposits do not select tokens or add an xUDT dependency",async()=>{const f=fixture(),p=await f.prepare("200","0"),{tx}=validateCompletionFunding(p);expect(tx.inputs).toHaveLength(1);expect(tx.outputs).toHaveLength(2);expect(tx.cellDeps.some(d=>d.outPoint.eq(QA_UDT_CODE_PIN.outPoint))).toBe(false);expect(p.storageShannons).toBe("0");});
test("full 128-bit token amounts are conserved without truncation",async()=>{const f=fixture(),amount=(1n<<96n)+1n;f.walletToken.outputData=ccc.hexFrom(ccc.numLeToBytes(amount+10n,16));const p=await f.prepare("0",amount.toString()),{tx}=validateCompletionFunding(p);expect(ccc.numFromBytes(tx.outputsData[0])).toBe(amount);expect(ccc.numFromBytes(tx.outputsData[1])).toBe(10n);});
test.each([["0","0"],["1e3","0"],["-1","0"],["0","0.1"],["0",(1n<<128n).toString()],["1","0"],["0","801"]])("rejects invalid or unavailable deposit %s/%s",async(native,token)=>{const f=fixture();await expect(f.prepare(native,token)).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();});
test.each(["recipient","token-amount","native-amount","wallet-token-change","wallet-storage","fee","extra-input","extra-output","dependency","recipe"])("closed validation rejects %s mutation",async mode=>{
 const f=fixture(),p=await f.prepare("200","100"),tx=ccc.Transaction.fromBytes(p.transactionHex);
 if(mode==="recipient")tx.outputs[0].lock=f.actor.clone();if(mode==="token-amount")tx.outputsData[0]=ccc.hexFrom(ccc.numLeToBytes(101n,16));if(mode==="native-amount")tx.outputs[1].capacity++;if(mode==="wallet-token-change")tx.outputsData[2]=ccc.hexFrom(ccc.numLeToBytes(701n,16));if(mode==="wallet-storage")tx.outputs[2].capacity--;if(mode==="fee")tx.outputs[3].capacity--;if(mode==="extra-input")tx.inputs.push(ccc.CellInput.from({previousOutput:f.existing.outPoint}));if(mode==="extra-output")tx.addOutput({capacity:100n*CKB,lock:f.actor},"0x");if(mode==="dependency")tx.cellDeps.pop();if(mode==="recipe")tx.witnesses[0]=ccc.hexFrom(ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(85)),outputType:"0x12"}).toBytes());
 expect(()=>validateCompletionFunding({...p,transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes())})).toThrow();
});
test.each(["permission","account","input","code","funding-code","protocol-code","scope"])("fresh %s change blocks signing",async mode=>{const f=fixture(),p=await f.prepare();if(mode==="permission"){f.snapshot.protocolData.protocol_config.admin_lock_hash_vec=[];f.snapshot.protocolData.endorsers_whitelist=[];f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(f.snapshot.protocolData));}if(mode==="account")f.snapshot.lockHash=h(99);if(mode==="input")f.lives.delete(f.point(f.walletToken.outPoint));if(mode==="code")jest.mocked(verifyReviewerCodes).mockRejectedValueOnce(Error("Code changed"));if(mode==="funding-code"||mode==="protocol-code"){const pin=f.runtime.current.testnet[mode==="funding-code"?"ckboostFundingLock":"ckboostProtocolType"]!;f.lives.get(f.point({txHash:pin.transactionHash as ccc.Hex,index:pin.index}))!.outputData="0x55";}if(mode==="scope")jest.mocked(getIsolatedRuntime).mockReturnValue(null);await expect(completionFundingAction.sign(f.signer,p,()=>true,f.storage)).rejects.toThrow();expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();});
test("a View-only wallet and a concluded campaign cannot scan or fund rewards",async()=>{const f=fixture();f.snapshot.protocolData.protocol_config.admin_lock_hash_vec=[];f.snapshot.protocolData.endorsers_whitelist=[];f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(f.snapshot.protocolData));await expect(f.prepare()).rejects.toThrow(/Only a current/);expect(f.client.findCells).not.toHaveBeenCalled();f.snapshot.protocolData.protocol_config.admin_lock_hash_vec=[f.actorHash];f.protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(f.snapshot.protocolData));f.data.status=5;f.campaignCell.outputData=ccc.hexFrom(CampaignData.encode(f.data));await expect(f.prepare()).rejects.toThrow(/unconcluded/);});
test("balance scans return full asset amounts and reject incomplete pagination",async()=>{const f=fixture();expect((await readCompletionFunding(f.signer,f.campaignId)).tokenBalance).toBe(100n);jest.mocked(f.client.findCellsPagedNoCache).mockResolvedValue({cells:Array(100).fill(f.existing),lastCursor:"same"});await expect(readCompletionFunding(f.signer,f.campaignId)).rejects.toThrow(/repeated/);});
test("durable storage failure prevents a signature",async()=>{const f=fixture(),p=await f.prepare();f.storage.setItem=()=>{throw Error("Storage full");};await expect(completionFundingAction.sign(f.signer,p,()=>true,f.storage)).rejects.toThrow(/Storage full/);expect(f.signOnly).not.toHaveBeenCalled();expect(f.rawSend).not.toHaveBeenCalled();});
test("lost ACK saves exact signed bytes and prevents another signature or broadcast",async()=>{const f=fixture(),p=await f.prepare();const receipt=await completionFundingAction.sign(f.signer,p,()=>true,f.storage);f.rawSend.mockImplementation(async()=>{expect(completionFundingAction.read(f.campaignId,f.actorHash,f.storage)?.phase).toBe("broadcast-attempted");throw Error("ACK lost");});await expect(completionFundingAction.broadcast(f.signer,f.campaignId,f.actorHash,()=>true,f.storage)).rejects.toThrow(/ACK lost/);expect(completionFundingAction.read(f.campaignId,f.actorHash,f.storage)?.transactionHex).toBe(receipt.transactionHex);await expect(completionFundingAction.sign(f.signer,p,()=>true,f.storage)).rejects.toThrow(/saved/);await expect(completionFundingAction.broadcast(f.signer,f.campaignId,f.actorHash,()=>true,f.storage)).rejects.toThrow(/Check confirmation/);expect(f.rawSend).toHaveBeenCalledTimes(1);});
test("wallet preparation cannot mutate a reviewed output",async()=>{const f=fixture(),p=await f.prepare();f.signer.prepareTransaction=jest.fn(async(raw:ccc.Transaction)=>{const tx=raw.clone();tx.outputs[0].capacity++;return tx;});await expect(completionFundingAction.sign(f.signer,p,()=>true,f.storage)).rejects.toThrow(/preparation changed/);expect(f.signOnly).not.toHaveBeenCalled();});
