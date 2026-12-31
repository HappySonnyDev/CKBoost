import {ccc} from "@ckb-ccc/connector-react";
import {ConnectedTypeID, ProtocolData} from "ssri-ckboost/types";
import publicRuntime from "../../../scripts/qa-host/public-runtime.json";
import {logProtocolCheck} from "../admin-protocol-diagnostics";
import {QA_DECISION_TYPE} from "../qa-campaign-decision";
import {adminUsersRegistryAdapter, readAdminRegistry, readProtocolAdminRegistry, saveAdminTipSettings,saveAdminRewardPeriod,AdminRegistryPreviousUpdateConfirmedError} from "../admin-registry-service";
import {decodeAdminRegistry, encodeAdminRegistry, registryCanonical, rejectionTarget, type AdminRegistryData} from "../admin-registry-model";
import {adminUserFromCell, makeAdminVerificationPayload, readAdminUser} from "../admin-users-model";
import {adminUsersFixture, userHash as h} from "./admin-users-fixtures";
import {readDiscoveryCampaignExact, readDiscoveryProtocol} from "../discovery-cells";
import {checkAdminTipSettings,readPendingAdminTipSettings,readPendingCampaignRejection,saveAdminCampaignRejection} from "../admin-registry-service";
import {adminCampaignsFixture} from "./admin-campaigns-fixtures";
import {qaApprovalFixture} from "./qa-approval-fixtures";
import {adminCampaignRows, parseAdminCampaignQuery, readCampaignReviewRegistry, selectAdminCampaignRows} from "../admin-campaigns-model";

let mockRuntime: {protocol: {typeHash: string}} | null, mockBeforeSend: (() => void) | null;
const mockSend = jest.fn(); let count = 0;
jest.mock("@ckb-ccc/connector-react", () => ({ccc: {...jest.requireActual("@ckb-ccc/core"), ClientPublicTestnet:jest.fn()}}));
jest.mock("../admin-protocol-diagnostics", () => ({logProtocolCheck:jest.fn()}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: () => mockRuntime}));
jest.mock("../discovery-cells", () => ({...jest.requireActual("../discovery-cells"), readDiscoveryProtocol: jest.fn(), readDiscoveryCampaignExact:jest.fn()}));
jest.mock("../admin-users-model", () => ({...jest.requireActual("../admin-users-model"), readAdminUser: jest.fn()}));
jest.mock("@/lib/ckb/transaction-wrapper", () => ({sendTransactionWithFeeRetry: (...args: unknown[]) => mockSend(...args)}));
function fixture(qa?: ReturnType<typeof qaApprovalFixture>) {
  const users = adminUsersFixture(), f = qa ?? users, uuid = `0x${(++count).toString(16).padStart(64, "0")}` as ccc.Hex;
  const codeType = qa ? ccc.Script.from(publicRuntime.adminRegistry.codeTypeScript as ccc.ScriptLike) :
    ccc.Script.from({codeHash: "0x00000000000000000000000000000000000000000000000000545950455f4944", hashType: "type", args: h("e")});
  const script = qa ? ccc.Script.from(publicRuntime.adminRegistry.typeScript as ccc.ScriptLike) :
    ccc.Script.from({codeHash: codeType.hash(), hashType: "type", args: ccc.hexFrom(ccc.bytesConcat(uuid, f.scope.protocolHash))});
  const data: AdminRegistryData = {schema: "ckboost-admin-registry/v1", protocolTypeHash: f.scope.protocolHash, revision: "0", tipping: {expirationSeconds: "86400", thresholdsShannons: ["100"], approverLockHashes: []}, attestations: [], periods: []};
  const code = ccc.Cell.from({outPoint: {txHash: h("e"), index: 0}, cellOutput: {capacity: 100000000000n, lock: f.lock, type: codeType}, outputData: "0x010203"});
  let current = ccc.Cell.from({outPoint: {txHash: h("d"), index: 0}, cellOutput: {capacity: 100000000000n, lock: script, type: script}, outputData: encodeAdminRegistry(data)});
  const initial = current, actorCapacity = ccc.Cell.from({outPoint: {txHash: uuid, index: 1}, cellOutput: {capacity: 10000000000n, lock: f.lock}, outputData: "0x"});
  let captured: ccc.Transaction | null = null;
  const row = adminUserFromCell(users.scope, users.userCell()), payload = makeAdminVerificationPayload(users.scope, row);
  process.env.NEXT_PUBLIC_CKBOOST_ADMIN_REGISTRY = JSON.stringify({schema: "ckboost-admin-registry-deployment/v1", network: "testnet", protocolTypeHash: f.scope.protocolHash, typeScript: script, codeTypeScript: codeType, codeDataHash: ccc.hashCkb(code.outputData)});
  mockRuntime = qa ? publicRuntime : {protocol: {typeHash: f.scope.protocolHash}}; mockBeforeSend = null;
  f.client.findCellsPaged = jest.fn(async search => ({cells: ccc.Script.from(search.script).eq(script) ? [current] : ccc.Script.from(search.script).eq(codeType) ? [code] : [], lastCursor: "done"}));
  f.client.getCellLive = jest.fn(async outPoint => ccc.OutPoint.from(outPoint).eq(code.outPoint) ? code : current);
  f.client.getCell = jest.fn(async outPoint => ccc.OutPoint.from(outPoint).eq(actorCapacity.outPoint) ? actorCapacity : initial);
  f.client.sendTransaction = jest.fn(async tx => {captured = ccc.Transaction.from(tx); current = ccc.Cell.from({outPoint: {txHash: captured.hash(), index: 0}, cellOutput: captured.outputs[0], outputData: captured.outputsData[0]}); return captured.hash();});
  f.client.waitTransaction = jest.fn().mockResolvedValue({});
  f.client.getHeaderByNumberNoCache = jest.fn().mockResolvedValue({number: 10n, hash: h("b")});
  f.client.getTipHeader = jest.fn().mockResolvedValue({number: 16n, hash: h("c")});
  f.client.getTransactionNoCache = jest.fn(async () => captured ? ({transaction: captured, status: "committed", blockNumber: 10n, blockHash: h("b")} as Awaited<ReturnType<ccc.Client["getTransaction"]>>) : undefined);
  jest.mocked(ccc.ClientPublicTestnet).mockReset().mockImplementation(() => f.client as ccc.ClientPublicTestnet);
  const signer = {client: f.client, getRecommendedAddressObj: jest.fn().mockResolvedValue(f.address), sendTransaction: jest.fn(async function(this: ccc.Signer, tx: ccc.TransactionLike) {return this.client.sendTransaction(tx);})} as unknown as ccc.Signer;
  jest.mocked(readDiscoveryProtocol).mockResolvedValue(f.protocolCell); jest.mocked(readAdminUser).mockResolvedValue(row);
  mockSend.mockImplementation(async (guarded: ccc.Signer, tx: ccc.Transaction) => {tx.inputs.push(ccc.CellInput.from({previousOutput:actorCapacity.outPoint})); tx.outputs.push(ccc.CellOutput.from({capacity:9900000000n,lock:f.lock})); tx.outputsData.push("0x"); mockBeforeSend?.(); return guarded.sendTransaction(tx);});
  const receiptKey = `ckboost:admin-registry-pending:testnet:${f.scope.protocolHash}:${script.hash()}:${f.scope.lockHash}`;
  const seedReceipt = (tx: ccc.Transaction, txHash = tx.hash(), resultHash = ccc.hashCkb(tx.outputsData[0]), action: unknown = payload) => {localStorage.setItem(receiptKey, JSON.stringify({schema: "ckboost-admin-registry-pending/v1", transactionHash: txHash, resultHash, actionHash: ccc.hashCkb(ccc.bytesFrom(registryCanonical(action), "utf8"))})); f.client.getTransactionNoCache = jest.fn().mockResolvedValue({transaction: tx, status: "committed", blockNumber: 10n, blockHash: h("b")});};
  return {...f, signer, row, payload, script, code, codeType, data, receiptKey, seedReceipt, current: () => current, captured: () => captured, setCurrent: (cell: ccc.Cell) => {current = cell;}};
}
beforeEach(() => {jest.clearAllMocks(); localStorage.clear();});
afterEach(() => {jest.restoreAllMocks(); delete process.env.NEXT_PUBLIC_CKBOOST_ADMIN_REGISTRY;});
describe("isolated campaign decisions", () => {
  it.each(["R142","new campaign","fee changed","decision spent","decision altered","wallet changed","invalid cycles","approval won","restore"])(
    "QA rejection rotates the decision cell for any current Admin (%s)", async mode=>{
    const qa=qaApprovalFixture(), {actorCell,protocolCell,campaign,scope,client}=qa;
    if (mode!=="R142") {
      // The signing wallet is deliberately not the first listed administrator.
      scope.protocol.protocol_config.admin_lock_hash_vec.unshift(qa.targetLock.hash());
      protocolCell.outputData=ccc.hexFrom(ProtocolData.encode(scope.protocol));
      campaign.id=h("6");
      campaign.cell.cellOutput.type!.args=ccc.hexFrom(ConnectedTypeID.encode({type_id:campaign.id,connected_key:scope.protocolHash}));
    }
    campaign.cell.outPoint=ccc.OutPoint.from({txHash:h("8"),index:0});
    const f=fixture(qa), initial=f.current();
    const decision=ccc.Cell.from({outPoint:{txHash:h("7"),index:1},cellOutput:{
      capacity:17000000000n,lock:f.script,type:QA_DECISION_TYPE,
    },outputData:"0x"});
    jest.mocked(readDiscoveryCampaignExact).mockResolvedValue(campaign.cell);
    const indexed=[initial,actorCell,protocolCell,campaign.cell,decision,f.code], live=indexed.slice();
    qa.live.mockImplementation(async point=>live.find(c=>c.outPoint.eq(point)));
    client.getCell=jest.fn(async point=>indexed.find(c=>c.outPoint.eq(point)));
    client.findCellsPagedNoCache=jest.fn(async search=>({
      cells:ccc.Script.from(search.script).eq(QA_DECISION_TYPE)?[decision]:[],lastCursor:"done",
    }));
    mockSend.mockImplementationOnce(async (guarded:ccc.Signer,tx:ccc.Transaction,options)=>{
      expect(options).toEqual({allowFeeRetry:false,preserveOutputCapacityIndices:new Set([0,1])});
      expect(tx.inputs.map(i=>i.previousOutput)).toEqual([initial.outPoint,decision.outPoint]);
      expect(tx.outputs[1].eq(decision.cellOutput)).toBe(true);
      expect(tx.outputsData[1]).toBe("0x");
      if(mode==="decision spent") live.splice(live.indexOf(decision),1);
      // CCC normalizes amounts below occupied capacity. Raise it to exercise the exact-value guard.
      if(mode==="decision altered") tx.outputs[1].capacity++;
      tx.addInput(actorCell);
      const fee=mode==="fee changed"?1000001n:100000n;
      const capacity=initial.cellOutput.capacity+actorCell.cellOutput.capacity-tx.outputs[0].capacity-fee;
      tx.addOutput({lock:qa.lock,capacity},"0x");
      return guarded.sendTransaction(tx);
    });
    jest.mocked(f.signer.sendTransaction).mockImplementationOnce(async function(this:ccc.Signer,body){
      const signed=ccc.Transaction.from(body);
      if (mode==="wallet changed") signed.outputs[1].capacity++;
      signed.witnesses=["0x","0x","0x1234"];
      return this.client.sendTransaction(signed);
    });
    client.estimateCycles=jest.fn(async tx=>{
      expect(ccc.Transaction.from(tx).witnesses[2]).toBe("0x1234");
      if (mode==="approval won") live.splice(live.indexOf(protocolCell),1);
      return mode==="invalid cycles" ? 0n : 1234n;
    });
    if(mode==="restore") jest.mocked(client.waitTransaction).mockRejectedValueOnce(Error("offline"));
    const result=saveAdminCampaignRejection(scope,f.signer,campaign,"QA test",async()=>{});
    if(mode==="R142" || mode==="new campaign" || mode==="restore"){
      if (mode==="restore") {
        await expect(result).rejects.toThrow(/offline/);
        const hash=f.captured()!.hash();
        live.length=0; // Recovery must not require either spent input to be live.
        await expect(saveAdminCampaignRejection(scope,f.signer,campaign,"",async()=>{},{confirmOnly:hash})).resolves.toEqual({transactionHash:hash});
      } else {
        await expect(result).resolves.toHaveProperty("transactionHash");
      }
      const tx=f.captured()!;
      expect(tx.inputs.map(i=>i.previousOutput)).toEqual([initial.outPoint,decision.outPoint,actorCell.outPoint]);
      for (const cell of [protocolCell,campaign.cell]) expect(tx.cellDeps.some(d=>d.outPoint.eq(cell.outPoint))).toBe(true);
      expect(client.estimateCycles).toHaveBeenCalledTimes(1);
      expect(client.sendTransaction).toHaveBeenCalledTimes(1);
      expect(f.signer.sendTransaction).toHaveBeenCalledTimes(1);
    }else{
      await expect(result).rejects.toThrow(/changed|fee|decision|validation|protocol/i);
      expect(client.sendTransaction).not.toHaveBeenCalled();
      expect(f.signer.sendTransaction).toHaveBeenCalledTimes(["wallet changed","invalid cycles","approval won"].includes(mode)?1:0);
    }
    expect(localStorage.getItem(f.receiptKey)).toBeNull();
  });
  function review() {
    const f = fixture(), {campaign} = adminCampaignsFixture();
    campaign.cell = ccc.Cell.from({...campaign.cell,outPoint:{txHash:h("8"), index:4}});
    jest.mocked(readDiscoveryCampaignExact).mockResolvedValue(campaign.cell);
    const reject = (reason = "Missing task instructions", confirmOnly?:ccc.Hex) => saveAdminCampaignRejection(
      f.scope,f.signer,campaign,reason,async () => {},{confirmOnly});
    return {...f,campaign,reject};
  }
  it("binds the rejection to the administrator and exact campaign version and reads it back after confirmation",async () => {
    const f = review();
    const before = encodeAdminRegistry(f.data);
    expect(encodeAdminRegistry(decodeAdminRegistry(before))).toBe(before);
    await f.reject();
    const registry = await readCampaignReviewRegistry(f.scope);
    expect(registry?.rejections).toEqual([{
      campaignId:f.campaign.id, typeHash:f.campaign.cell.cellOutput.type!.hash(), dataHash:ccc.hashCkb(f.campaign.cell.outputData),
      outPoint:{txHash:h("8"),index:"0x4"}, adminLockHash:f.scope.lockHash, reason:"Missing task instructions",
    }]);
    const tx = f.captured()!;
    for (const cell of [f.campaign.cell,f.protocolCell]) {
      expect(tx.cellDeps.some(dep=>dep.outPoint.eq(cell.outPoint))).toBe(true);
      expect(tx.inputs.some(input=>input.previousOutput.eq(cell.outPoint))).toBe(false);
    }
    const rows = adminCampaignRows(f.scope,[f.campaign],Date.now(),registry?.rejections);
    expect(rows[0].status).toBe("rejected");
    const status = (status:string) => selectAdminCampaignRows(rows,parseAdminCampaignQuery(new URLSearchParams({status}))).total;
    expect(["all","under-review","rejected","active","completed"].map(status)).toEqual([1,0,1,0,0]);
    await expect(f.reject()).rejects.toThrow("already rejected");
    expect(f.client.sendTransaction).toHaveBeenCalledTimes(1);
    const edited = {...f.campaign,cell:ccc.Cell.from({...f.campaign.cell,outPoint:{txHash:h("7"),index:0}})};
    expect(adminCampaignRows(f.scope,[edited],Date.now(),registry?.rejections)[0].status).toBe("under-review");
    f.scope.protocol.campaigns_approved.push(f.campaign.id);
    expect(adminCampaignRows(f.scope,[f.campaign],Date.now(),registry?.rejections)[0].status).not.toBe("rejected");
  });
  it("never sends a second transaction when the same pending decision is checked",async () => {
    const f=review();
    jest.mocked(f.client.waitTransaction).mockResolvedValueOnce(undefined);
    await expect(f.reject()).rejects.toThrow(/Pending transaction/);
    await expect(f.reject("Different",f.captured()!.hash())).rejects.toThrow(/missing or changed/);
    await f.reject(undefined,f.captured()!.hash());
    expect(f.client.sendTransaction).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(f.receiptKey)).toBeNull();
  });
  it("restores only the exact pending campaign version without storing the reason or requiring the node to be online",async()=>{
    const f=review(), previous=f.current(), reason="Private draft until recorded";
    jest.mocked(f.client.waitTransaction).mockResolvedValueOnce(undefined);
    await expect(f.reject(reason)).rejects.toThrow(/Pending transaction/);
    const tx=f.captured()!, committed=f.current();
    f.setCurrent(previous);
    const receipt=localStorage.getItem(f.receiptKey)!;
    expect(receipt).not.toContain(reason);
    const read=jest.mocked(f.client.getTransactionNoCache);
    read.mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce(undefined);
    const reviewRegistry=await readCampaignReviewRegistry(f.scope,undefined,true);
    const pending=reviewRegistry?.pending;
    expect(pending?.transactionHash).toBe(tx.hash());
    expect(read).not.toHaveBeenCalled();
    const row=(campaign=f.campaign)=>adminCampaignRows(f.scope,[campaign],Date.now(),reviewRegistry?.rejections,pending)[0];
    expect(row()).toMatchObject({status:"under-review",pendingRejection:tx.hash()});
    const edited={...f.campaign,cell:ccc.Cell.from({...f.campaign.cell,outPoint:{txHash:h("7"),index:0}})};
    expect(row(edited).pendingRejection).toBeUndefined();
    await expect(saveAdminCampaignRejection(f.scope,f.signer,edited,"",async()=>{},{confirmOnly:tx.hash()})).rejects.toThrow(/missing or changed/);
    await expect(f.reject("",tx.hash())).rejects.toThrow(/offline/);
    await expect(f.reject("",tx.hash())).rejects.toThrow(/could not be verified/);
    expect(localStorage.getItem(f.receiptKey)).toBe(receipt);
    expect(f.client.sendTransaction).toHaveBeenCalledTimes(1);
    f.setCurrent(committed);
    await expect(f.reject("",tx.hash())).resolves.toEqual({transactionHash:tx.hash()});
    expect(f.client.sendTransaction).toHaveBeenCalledTimes(1);
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(f.receiptKey)).toBeNull();
  });
  it("matches legacy receipts against the original rejection body and ignores other registry updates",async()=>{
    const f=review();
    await f.reject();
    const tx=f.captured()!, decision=decodeAdminRegistry(tx.outputsData[0]).campaignRejections![0];
    f.seedReceipt(tx);
    jest.mocked(f.client.getTransactionNoCache).mockRejectedValueOnce(Error("offline"));
    await expect(readPendingCampaignRejection(f.scope)).resolves.toBeUndefined();
    await expect(readPendingCampaignRejection(f.scope)).resolves.toBeUndefined();
    f.seedReceipt(tx,tx.hash(),ccc.hashCkb(tx.outputsData[0]),{kind:"campaign-rejection",decision});
    const raw=localStorage.getItem(f.receiptKey)!;
    localStorage.setItem(f.receiptKey,JSON.stringify({...JSON.parse(raw),rejectionTarget:rejectionTarget(decision)}));
    await expect(readPendingCampaignRejection(f.scope)).resolves.toMatchObject({transactionHash:tx.hash()});
    expect(f.client.getTransactionNoCache).not.toHaveBeenCalled();
    localStorage.setItem(f.receiptKey,raw);
    await expect(readPendingCampaignRejection(f.scope)).resolves.toMatchObject({transactionHash:tx.hash()});
    await expect(f.reject("",tx.hash())).resolves.toEqual({transactionHash:tx.hash()});
    expect(f.client.sendTransaction).toHaveBeenCalledTimes(1);
  });
  it("does not allow a forged hint or another action hash to verify a saved rejection",async()=>{
    const f=review();
    await f.reject();
    const tx=f.captured()!;
    f.seedReceipt(tx);
    const unrelated=JSON.parse(localStorage.getItem(f.receiptKey)!);
    localStorage.setItem(f.receiptKey,JSON.stringify({...unrelated,rejectionTarget:h("e")}));
    await expect(f.reject("",tx.hash())).rejects.toThrow(/missing or changed/);
    expect(localStorage.getItem(f.receiptKey)).toContain(tx.hash());
    expect(f.client.sendTransaction).toHaveBeenCalledTimes(1);
  });
  it("aborts if the campaign version changes during wallet preparation",async () => {
    const f=review();
    mockBeforeSend=()=>jest.mocked(readDiscoveryCampaignExact).mockResolvedValue(undefined);
    await expect(f.reject()).rejects.toThrow(/campaign changed/);
    expect(f.client.sendTransaction).not.toHaveBeenCalled();
  });
  it("refuses invalid reasons and declines writes outside the configured isolated QA deployment",async () => {
    const f=review();
    for (const reason of ["  ","x".repeat(281),"abc\u0000def"]) await expect(f.reject(reason)).rejects.toThrow(/Invalid campaign rejection/);
    delete process.env.NEXT_PUBLIC_CKBOOST_ADMIN_REGISTRY;
    await expect(f.reject()).rejects.toThrow(/isolated QA/);
    expect(mockSend).not.toHaveBeenCalled();
  });
});
describe("Admin registry deployment and manual proof", () => {
  it("permits public exact policy proof without inventing Admin access or allowing its management wrapper",async()=>{
    const f=fixture(),wallet=ccc.Script.from({...f.lock,args:"0x99"}),scope={...f.scope,walletLock:wallet,lockHash:wallet.hash(),address:ccc.Address.fromScript(wallet,f.client).toString()};
    await expect(readProtocolAdminRegistry(scope)).resolves.toMatchObject({available:true,data:f.data});
    await expect(readAdminRegistry(scope)).rejects.toThrow(/Only current platform administrators/);
    expect(mockSend).not.toHaveBeenCalled();
  });
  it("does not trust a code-cell identity whose bytes no longer match the pinned Registry executable",async()=>{
    const f=fixture();f.client.findCellsPaged=jest.fn(async search=>({cells:ccc.Script.from(search.script).eq(f.script)?[f.current()]:[ccc.Cell.from({...f.code,outputData:"0xdeadbeef"})],lastCursor:"done"}));
    await expect(readProtocolAdminRegistry(f.scope)).rejects.toThrow(/registry executable does not match/);
  });
  it("rejects an indexed Registry state already spent instead of accepting its old Approver policy",async()=>{
    const f=fixture();f.client.getCellLive=jest.fn(async outPoint=>ccc.OutPoint.from(outPoint).eq(f.code.outPoint)?f.code:undefined);
    await expect(readProtocolAdminRegistry(f.scope)).rejects.toThrow(/no longer live/);
  });
  it("rejects a forged decoded protocol object that disagrees with the canonical cell",async()=>{
    const f=fixture(),scope={...f.scope,protocol:{...f.scope.protocol,last_updated:0n}};
    await expect(readProtocolAdminRegistry(scope)).rejects.toThrow(/canonical current cell/);
  });
  it("leaves an unconfigured deployment unavailable and rejects another protocol pin", async () => {
    const f = fixture(); delete process.env.NEXT_PUBLIC_CKBOOST_ADMIN_REGISTRY; await expect(readAdminRegistry(f.scope)).resolves.toMatchObject({available: false, data: null});
    process.env.NEXT_PUBLIC_CKBOOST_ADMIN_REGISTRY = JSON.stringify({schema: "ckboost-admin-registry-deployment/v1", network: "testnet", protocolTypeHash: h("f"), typeScript: f.script, codeTypeScript: f.script}); await expect(readAdminRegistry(f.scope)).rejects.toThrow(/does not match/);
  });
  it("normalizes decimal output indices, confirms the exact transaction and current action before success", async () => {
    const f = fixture(), check = jest.fn().mockResolvedValue(undefined); const result = await adminUsersRegistryAdapter.save(f.scope, f.signer, f.payload, check);
    expect(result.transactionHash).toBe(f.captured()!.hash()); expect(f.client.waitTransaction).toHaveBeenCalledWith(result.transactionHash, 6, 300000, 2000); expect(localStorage.getItem(f.receiptKey)).toBeNull();
    const entry = decodeAdminRegistry(f.current().outputData).attestations[0]; expect(entry.userOutPoint.index).toBe("0x0"); expect(entry.walletLockHash).toBe(f.row.lockHash); expect(entry.userTypeHash).toBe(f.row.typeHash); expect(jest.mocked(readAdminUser).mock.calls.length).toBeGreaterThanOrEqual(3); expect(check).toHaveBeenCalled();
    const state = await adminUsersRegistryAdapter.read(f.scope); expect(state.attestations[0].transactionHash).toBe(f.current().outPoint.txHash); expect(state.attestations[0]).toHaveProperty("userOutPoint", entry.userOutPoint);
  });
  it("pins a verification to a single available node, including every wallet and profile check", async () => {
    const f = fixture();
    const reader = {...f.client} as ccc.ClientPublicTestnet;
    const unavailable = {...reader, getTipHeader:jest.fn().mockRejectedValue(new Error("offline"))};
    jest.mocked(ccc.ClientPublicTestnet).mockImplementationOnce(() => unavailable as unknown as ccc.ClientPublicTestnet).mockImplementationOnce(() => reader);
    await adminUsersRegistryAdapter.save(f.scope, f.signer, f.payload, async () => {});
    expect(ccc.ClientPublicTestnet).toHaveBeenNthCalledWith(1, {url:"https://testnet.ckbapp.dev/", fallbacks:[], timeout:4_000});
    expect(ccc.ClientPublicTestnet).toHaveBeenNthCalledWith(2, {url:"https://testnet.ckb.dev/", fallbacks:[], timeout:4_000});
    expect(ccc.ClientPublicTestnet).toHaveBeenCalledTimes(2);
    expect(jest.mocked(readDiscoveryProtocol).mock.calls.every(([client]) => client === reader)).toBe(true);
    expect(jest.mocked(readAdminUser).mock.calls.every(([scope]) => scope.client === reader)).toBe(true);
    expect(logProtocolCheck).toHaveBeenCalledWith(expect.objectContaining({flow:"verification", stage:"before-wallet", result:"ok", endpoint:"https://testnet.ckb.dev/", protocolTx:f.protocolCell.outPoint.txHash, blockNumber:16n}));
    expect(f.signer.client).toBe(f.client);
  });
  it.each(["forward", "preview changed", "peer disagrees", "changed again", "spent", "uncommitted", "unrelated", "admin removed", "user changed", "registry changed", "receipt appeared", "same outpoint"])(
    "only rebuilds verification on a proved forward change before wallet review (%s)", async mode => {
      const f = fixture(), old = f.protocolCell;
      const data = ProtocolData.decode(old.outputData);
      data.endorsers_whitelist.push({endorser_lock_hash:f.targetLock.hash(), endorser_name:"", endorser_description:"", website:"", social_links:[], verified:0});
      if (mode === "admin removed") data.protocol_config.admin_lock_hash_vec = [];
      const tx = ccc.Transaction.from({
        inputs:[{previousOutput:mode === "unrelated" ? f.code.outPoint : old.outPoint}],
        outputs:[old.cellOutput], outputsData:[ProtocolData.encode(data)],
      });
      const next = ccc.Cell.from({...old, outPoint:mode === "same outpoint" ? old.outPoint : {txHash:tx.hash(),index:0}, outputData:tx.outputsData[0]});
      const primary = {...f.client, getCellLiveNoCache:jest.fn().mockResolvedValue(mode === "spent" ? undefined : next),
        getTransactionNoCache:jest.fn().mockResolvedValueOnce({transaction:tx, status:mode === "uncommitted" ? "pending" : "committed", blockNumber:13n}).mockImplementation(f.client.getTransactionNoCache),
      } as unknown as ccc.ClientPublicTestnet;
      const peer = {addressPrefix:"ckt"} as ccc.ClientPublicTestnet;
      jest.mocked(ccc.ClientPublicTestnet).mockImplementationOnce(() => primary).mockImplementationOnce(() => peer);
      let reads = 0;
      jest.mocked(readDiscoveryProtocol).mockImplementation(async client => {
        if (client === peer) return mode === "peer disagrees" ? old : next;
        expect(client).toBe(primary);
        reads++;
        if (reads === 3 && mode === "registry changed") f.setCurrent(ccc.Cell.from({...f.current(), outPoint:{txHash:h("3"),index:0}}));
        if (reads === 3 && mode === "user changed") jest.mocked(readAdminUser).mockResolvedValue(null);
        if (reads === 3 && mode === "receipt appeared") localStorage.setItem(f.receiptKey, JSON.stringify({
          schema:"ckboost-admin-registry-pending/v1",transactionHash:h("8"),actionHash:h("7"),resultHash:h("6"),
        }));
        return (reads === 1 && mode !== "preview changed") || (reads === 4 && mode === "changed again") ? old : next;
      });
      const input = mode === "preview changed" ? {...f.scope,client:primary} : f.scope;
      const save = adminUsersRegistryAdapter.save(input, f.signer, f.payload, async () => {});
      if (mode === "forward" || mode === "preview changed") {
        await expect(save).resolves.toHaveProperty("transactionHash");
        expect(f.captured()!.cellDeps.some(dep => dep.outPoint.eq(next.outPoint))).toBe(true);
        expect(f.captured()!.cellDeps.some(dep => dep.outPoint.eq(old.outPoint))).toBe(false);
        expect(jest.mocked(readAdminUser).mock.calls.length).toBeGreaterThanOrEqual(4);
        expect(logProtocolCheck).toHaveBeenCalledWith(expect.objectContaining({stage:"protocol-transition", result:"retry", attempt:2, blockNumber:13n}));
        expect(mockSend).toHaveBeenCalledTimes(1);
        expect(f.client.sendTransaction).toHaveBeenCalledTimes(1);
      } else {
        await expect(save).rejects.toThrow(/Protocol permissions changed|administrator|target profile changed|registry changed|receipt appeared/);
        expect(mockSend).not.toHaveBeenCalled();
        expect(f.client.sendTransaction).not.toHaveBeenCalled();
      }
    });
  it("never switches dependencies or reopens the wallet after wallet preparation starts", async () => {
    const f = fixture();
    mockBeforeSend = () => jest.mocked(readDiscoveryProtocol).mockResolvedValue(ccc.Cell.from({...f.protocolCell, outPoint:{txHash:h("6"),index:0}}));
    await expect(adminUsersRegistryAdapter.save(f.scope, f.signer, f.payload, async () => {})).rejects.toThrow(/Protocol permissions changed/);
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(ccc.ClientPublicTestnet).toHaveBeenCalledTimes(1);
    expect(f.client.sendTransaction).not.toHaveBeenCalled();
    expect(logProtocolCheck).toHaveBeenCalledWith(expect.objectContaining({stage:"wallet", result:"conflict", protocolTx:h("6")}));
  });
  it("rechecks a changed target at wallet send and does not broadcast stale verification", async () => {
    const f = fixture(); mockBeforeSend = () => jest.mocked(readAdminUser).mockResolvedValue({...f.row, cell: ccc.Cell.from({...f.row.cell, outPoint: {txHash: h("c"), index: 0}})});
    await expect(adminUsersRegistryAdapter.save(f.scope, f.signer, f.payload, async () => {})).rejects.toThrow(/target profile changed/); expect(f.client.sendTransaction).not.toHaveBeenCalled(); expect(localStorage.getItem(f.receiptKey)).toBeNull();
  });
  it("stops a signed verification if the wallet changes during the final registry read, before recording or broadcasting", async () => {
    const f = fixture();
    let activeLock = f.scope.lockHash;
    const checkCurrent = async () => {
      if (activeLock !== f.scope.lockHash) throw new Error("Admin wallet changed");
    };
    const save = adminUsersRegistryAdapter.save(f.scope, f.signer, f.payload, checkCurrent, stage => {
      if (stage !== "submitting") return;
      // The captured signer is still valid, but the UI now has another wallet.
      jest.mocked(f.client.getCellLive).mockImplementationOnce(async () => {
        activeLock = h("9");
        return f.current();
      });
    });
    await expect(save).rejects.toThrow(/Admin wallet changed/);
    expect(f.signer.sendTransaction).toHaveBeenCalledTimes(1);
    expect(f.client.sendTransaction).not.toHaveBeenCalled();
    expect(localStorage.getItem(f.receiptKey)).toBeNull();
  });
  it("rejects Admin revocation between preview and send without broadcasting", async () => {
    const f = fixture(); mockBeforeSend = () => {const {ProtocolData} = jest.requireActual("ssri-ckboost/types"); const data = ProtocolData.decode(f.protocolCell.outputData); data.protocol_config.admin_lock_hash_vec = []; jest.mocked(readDiscoveryProtocol).mockResolvedValue(ccc.Cell.from({...f.protocolCell, outputData: ccc.hexFrom(ProtocolData.encode(data))}));};
    await expect(adminUsersRegistryAdapter.save(f.scope, f.signer, f.payload, async () => {})).rejects.toThrow(/no longer an administrator/); expect(f.client.sendTransaction).not.toHaveBeenCalled();
  });
  it("retains an actual pending receipt and retries confirmation without another broadcast", async () => {
    const f = fixture(); jest.mocked(f.client.waitTransaction).mockResolvedValueOnce(undefined).mockResolvedValueOnce({} as Awaited<ReturnType<ccc.Client["waitTransaction"]>>);
    await expect(adminUsersRegistryAdapter.save(f.scope, f.signer, f.payload, async () => {})).rejects.toThrow(/awaiting confirmation/); const pending = JSON.parse(localStorage.getItem(f.receiptKey)!); expect(pending.transactionHash).toBe(f.captured()!.hash());
    await expect(adminUsersRegistryAdapter.save(f.scope, f.signer, f.payload, async () => {})).resolves.toMatchObject({transactionHash: pending.transactionHash}); expect(mockSend).toHaveBeenCalledTimes(1);
  });
  it("keeps an in-memory receipt if browser storage fails after broadcast", async () => {
    const f = fixture(); const storage = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {throw new Error("Storage unavailable");});
    jest.mocked(f.client.waitTransaction).mockResolvedValueOnce(undefined).mockResolvedValueOnce({} as Awaited<ReturnType<ccc.Client["waitTransaction"]>>);
    await expect(adminUsersRegistryAdapter.save(f.scope, f.signer, f.payload, async () => {})).rejects.toThrow(/awaiting confirmation/); storage.mockRestore();
    await expect(adminUsersRegistryAdapter.save(f.scope, f.signer, f.payload, async () => {})).resolves.toMatchObject({transactionHash: f.captured()!.hash()}); expect(mockSend).toHaveBeenCalledTimes(1);
  });
  it("records the exact attempted body before a lost network acknowledgement and never rebroadcasts on confirmation retry", async () => {
    const f = fixture(), accepted = f.client.sendTransaction;
    f.client.sendTransaction = jest.fn(async (...args) => {await accepted(...args); throw new Error("Acknowledgement lost");});
    await expect(adminUsersRegistryAdapter.save(f.scope, f.signer, f.payload, async () => {})).rejects.toThrow(/Acknowledgement lost.*Pending transaction/);
    const pending = JSON.parse(localStorage.getItem(f.receiptKey)!); expect(pending.transactionHash).toBe(f.captured()!.hash());
    await expect(adminUsersRegistryAdapter.save(f.scope, f.signer, f.payload, async () => {})).resolves.toMatchObject({transactionHash: pending.transactionHash}); expect(mockSend).toHaveBeenCalledTimes(1);
  });
  it("rejects an imported pending receipt whose actual transaction body does not match its hash", async () => {
    const f = fixture(), tx = ccc.Transaction.from({outputs: [f.current().cellOutput], outputsData: [f.current().outputData]}); f.seedReceipt(tx, h("a"));
    await expect(adminUsersRegistryAdapter.save(f.scope, f.signer, f.payload, async () => {})).rejects.toThrow(/independently confirmed/); expect(mockSend).not.toHaveBeenCalled(); expect(localStorage.getItem(f.receiptKey)).not.toBeNull();
  });
  it("rejects a real old registry transaction falsely imported as the requested manual verification", async () => {
    const f = fixture(), tx = ccc.Transaction.from({outputs: [f.current().cellOutput], outputsData: [f.current().outputData]}); f.seedReceipt(tx);
    f.setCurrent(ccc.Cell.from({outPoint:{txHash:tx.hash(),index:0},cellOutput:tx.outputs[0],outputData:tx.outputsData[0]}));
    await expect(adminUsersRegistryAdapter.save(f.scope, f.signer, f.payload, async () => {})).rejects.toThrow(/does not contain the requested change/); expect(mockSend).not.toHaveBeenCalled();
  });
  it("applies the same exact action readback rule to tip settings", async () => {
    const f = fixture(), settings = {...f.data.tipping, expirationSeconds: "43200"};
    await expect(saveAdminTipSettings(f.scope, f.signer, settings, async () => {}, f.data.tipping)).resolves.toMatchObject({transactionHash: expect.any(String)}); expect(decodeAdminRegistry(f.current().outputData).tipping).toEqual(settings);
  });
  it("recovers a signed settings update offline and checks only its exact receipt without sending or waiting again",async()=>{
    const f=fixture(),settings={...f.data.tipping,expirationSeconds:"43200",approverLockHashes:[h("f")]};
    const onPending=jest.fn(),check=async()=>{};
    jest.mocked(f.client.waitTransaction).mockResolvedValueOnce(undefined);
    await expect(saveAdminTipSettings(f.scope,f.signer,settings,check,f.data.tipping,{onPending})).rejects.toThrow(/Pending transaction/);
    const hash=f.captured()!.hash(),saved=localStorage.getItem(f.receiptKey)!;
    expect(onPending).toHaveBeenCalledTimes(1);
    expect(onPending).toHaveBeenCalledWith(hash);
    expect(saved).not.toContain(h("f"));
    expect(saved).not.toContain("expirationSeconds");
    const read=jest.mocked(f.client.getTransactionNoCache);
    read.mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce(undefined);
    await expect(readPendingAdminTipSettings(f.scope)).resolves.toBe(hash);
    await expect(readPendingCampaignRejection(f.scope)).resolves.toBeUndefined();
    await expect(checkAdminTipSettings(f.scope,f.signer,h("f"),check)).rejects.toThrow(/missing or changed/);
    await expect(saveAdminTipSettings(f.scope,f.signer,settings,check,f.data.tipping)).rejects.toThrow(/Check the saved/);
    await expect(saveAdminTipSettings(f.scope,f.signer,f.data.tipping,check,settings)).rejects.toThrow(/Check the saved/);
    expect(read).not.toHaveBeenCalled();
    const confirm=()=>checkAdminTipSettings(f.scope,f.signer,hash,check);
    await expect(confirm()).rejects.toThrow(/offline/);
    await expect(confirm()).rejects.toThrow(/not yet independently confirmed/);
    jest.mocked(f.client.getTipHeader).mockResolvedValueOnce({number:15n} as Awaited<ReturnType<ccc.Client["getTipHeader"]>>);
    await expect(confirm()).rejects.toThrow(/six confirmations/);
    expect(localStorage.getItem(f.receiptKey)).toBe(saved);
    await expect(confirm()).resolves.toEqual({transactionHash:hash});
    expect(localStorage.getItem(f.receiptKey)).toBeNull();
    await expect(confirm()).rejects.toThrow(/missing or changed/);
    await expect(saveAdminTipSettings(f.scope,f.signer,settings,check,settings)).rejects.toThrow(/have not changed/);
    expect(read.mock.calls.every(([id])=>id===hash)).toBe(true);
    expect(f.client.waitTransaction).toHaveBeenCalledTimes(1);
    expect(f.client.sendTransaction).toHaveBeenCalledTimes(1);
    expect(mockSend).toHaveBeenCalledTimes(1);
  });
  it("recovers legacy settings only from a matching body and rejects other actions and replaced receipts",async()=>{
    const f=fixture(),settings={...f.data.tipping,expirationSeconds:"43200"},check=async()=>{};
    await saveAdminTipSettings(f.scope,f.signer,settings,check,f.data.tipping);
    const tx=f.captured()!,hash=tx.hash(),confirm=()=>checkAdminTipSettings(f.scope,f.signer,hash,check);
    f.seedReceipt(tx);
    await expect(readPendingAdminTipSettings(f.scope)).resolves.toBeNull();
    await expect(confirm()).rejects.toThrow(/does not contain/);
    f.seedReceipt(tx,hash,ccc.hashCkb(tx.outputsData[0]),{kind:"tip-settings",settings});
    const saved=localStorage.getItem(f.receiptKey)!;
    localStorage.setItem(f.receiptKey,JSON.stringify({...JSON.parse(saved),settingsTarget:h("e")}));
    await expect(readPendingAdminTipSettings(f.scope)).rejects.toThrow(/different wallet/);
    localStorage.setItem(f.receiptKey,saved);
    await expect(readPendingAdminTipSettings(f.scope)).resolves.toBe(hash);
    localStorage.setItem(f.receiptKey,JSON.stringify({...JSON.parse(saved),transactionHash:h("e")}));
    jest.mocked(f.client.getTransactionNoCache).mockClear();
    await expect(confirm()).rejects.toThrow(/missing or changed/);
    expect(f.client.getTransactionNoCache).not.toHaveBeenCalled();
    localStorage.setItem(f.receiptKey,saved);
    jest.mocked(f.signer.getRecommendedAddressObj).mockResolvedValueOnce(ccc.Address.fromScript({...f.lock,args:"0x99"},f.client));
    await expect(confirm()).rejects.toThrow(/wallet or network changed/i);
    expect(localStorage.getItem(f.receiptKey)).toBe(saved);
    await expect(confirm()).resolves.toEqual({transactionHash:hash});
    expect(mockSend).toHaveBeenCalledTimes(1);
  });
  it("restores a persisted settings receipt without memory or RPC and leaves replacement receipts untouched",async()=>{
    const f=fixture(),settings={...f.data.tipping,expirationSeconds:"43200"};
    let raw="";
    const {transactionHash}=await saveAdminTipSettings(f.scope,f.signer,settings,async()=>{},f.data.tipping,{
      onPending:()=>{raw=localStorage.getItem(f.receiptKey)!;},
    });
    expect(localStorage.getItem(f.receiptKey)).toBeNull();
    localStorage.setItem(f.receiptKey,raw);
    jest.mocked(f.client.getTransactionNoCache).mockClear();
    const hash=await readPendingAdminTipSettings(f.scope);
    expect(hash).toBe(transactionHash);
    expect(f.client.getTransactionNoCache).not.toHaveBeenCalled();
    const replacement=JSON.stringify({...JSON.parse(raw),transactionHash:h("e"),settingsTarget:undefined});
    await expect(checkAdminTipSettings(f.scope,f.signer,hash!,async()=>{
      localStorage.setItem(f.receiptKey,replacement);
    })).rejects.toThrow(/receipt changed/);
    expect(localStorage.getItem(f.receiptKey)).toBe(replacement);
    expect(mockSend).toHaveBeenCalledTimes(1);
  });
  it("records the public hash before a lost broadcast response and never retries a submission",async()=>{
    const f=fixture(),settings={...f.data.tipping,expirationSeconds:"43200"},onPending=jest.fn();
    const send=f.client.sendTransaction;
    f.client.sendTransaction=jest.fn(async tx=>{
      const hash=await send(tx);
      expect(onPending).toHaveBeenCalledWith(hash);
      throw Error("Lost acknowledgement");
    });
    await expect(saveAdminTipSettings(f.scope,f.signer,settings,async()=>{},f.data.tipping,{onPending})).rejects.toThrow(/Lost acknowledgement/);
    const hash=await readPendingAdminTipSettings(f.scope);
    expect(hash).toBe(f.captured()!.hash());
    await expect(checkAdminTipSettings(f.scope,f.signer,hash!,async()=>{})).resolves.toEqual({transactionHash:hash});
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(f.client.sendTransaction).toHaveBeenCalledTimes(1);
    expect(f.client.waitTransaction).not.toHaveBeenCalled();
  });
  it("does not accept an unrelated registry edit disguised as an unchanged policy",async()=>{
    const f=fixture();
    await adminUsersRegistryAdapter.save(f.scope,f.signer,f.payload,async()=>{});
    const tx=f.captured()!;
    f.seedReceipt(tx,tx.hash(),ccc.hashCkb(tx.outputsData[0]),{kind:"tip-settings",settings:f.data.tipping});
    await expect(checkAdminTipSettings(f.scope,f.signer,tx.hash(),async()=>{})).rejects.toThrow(/does not match a tip settings change/);
    expect(localStorage.getItem(f.receiptKey)).toContain(tx.hash());
    expect(mockSend).toHaveBeenCalledTimes(1);
  });
  it("keeps a stale threshold draft from overwriting a concurrent approver change",async()=>{
    const f=fixture(),reviewed={...f.data.tipping,approverLockHashes:[h("f")]};
    const next={...reviewed,thresholdsShannons:["10000000000"]};
    await expect(saveAdminTipSettings(f.scope,f.signer,next,async()=>{},reviewed)).rejects.toThrow(/settings changed while editing/i);
    expect(mockSend).not.toHaveBeenCalled();
    expect(decodeAdminRegistry(f.current().outputData).tipping).toEqual(f.data.tipping);
  });
  const period=(asset:import("../admin-rewards-model").AdminRewardsAsset):import("../admin-rewards-model").AdminRewardPeriod=>({id:"actual-period",name:"Actual period",startAtMs:1700000000000,endAtMs:1700100000000,timeZone:"UTC",asset,totalAmount:"10000",tiers:[{fromRank:1,toRank:1,shareBps:2500},{fromRank:2,toRank:2,shareBps:2500},{fromRank:3,toRank:3,shareBps:2500},{fromRank:4,toRank:10,shareBps:2500}],eligibility:{minimumPoints:"0",minimumApprovedQuests:0,verification:"none"}});
  it("saves a current accepted asset period and independently confirms its exact registry action",async()=>{
    const f=fixture(),request=period({id:"ckb",kind:"ckb",symbol:"CKB",decimals:8});await expect(saveAdminRewardPeriod(f.scope,f.signer,request,async()=>{})).resolves.toMatchObject({transactionHash:expect.any(String)});expect(decodeAdminRegistry(f.current().outputData).periods).toEqual([request]);
  });
  it("rejects stale/forged Points and UDT full scripts after the fresh protocol read",async()=>{
    const f=fixture(),foreign={codeHash:h("6"),hashType:"type" as const,args:h("f")};
    for(const asset of [{id:ccc.Script.from(foreign).hash(),kind:"points" as const,symbol:"Points",decimals:0,typeScript:foreign},{id:ccc.Script.from(foreign).hash(),kind:"udt" as const,symbol:"Old token",decimals:8,typeScript:foreign}])await expect(saveAdminRewardPeriod(f.scope,f.signer,period(asset),async()=>{})).rejects.toThrow(/no longer accepted/);
    expect(mockSend).not.toHaveBeenCalled();expect(f.client.sendTransaction).not.toHaveBeenCalled();
  });
  it("revalidates the period asset again at the final actual client send boundary",async()=>{
    const f=fixture(),points={codeHash:h("6"),hashType:"type" as const,args:f.scope.protocolHash},request=period({id:ccc.Script.from(points).hash(),kind:"points",symbol:"Points",decimals:0,typeScript:points});
    mockBeforeSend=()=>{const {ProtocolData}=jest.requireActual("ssri-ckboost/types"),data=ProtocolData.decode(f.protocolCell.outputData);data.protocol_config.script_code_hashes.ckb_boost_points_udt_type_code_hash=h("7");jest.mocked(readDiscoveryProtocol).mockResolvedValue(ccc.Cell.from({...f.protocolCell,outputData:ccc.hexFrom(ProtocolData.encode(data))}));};
    await expect(saveAdminRewardPeriod(f.scope,f.signer,request,async()=>{})).rejects.toThrow(/permissions changed|no longer accepted/);expect(f.client.sendTransaction).not.toHaveBeenCalled();expect(localStorage.getItem(f.receiptKey)).toBeNull();
  });
  async function pendingManual(f:ReturnType<typeof fixture>){
    jest.mocked(f.client.waitTransaction).mockResolvedValueOnce(undefined);
    await expect(adminUsersRegistryAdapter.save(f.scope,f.signer,f.payload,async()=>{})).rejects.toThrow(/awaiting confirmation/);
    const transaction=f.captured()!.clone(),saved=JSON.parse(localStorage.getItem(f.receiptKey)!);
    mockSend.mockClear();jest.mocked(f.client.sendTransaction).mockClear();jest.mocked(f.client.waitTransaction).mockClear();
    return {transaction,saved};
  }
  const ckbPeriod=()=>period({id:"ckb",kind:"ckb",symbol:"CKB",decimals:8});
  it("saves CKB and Points in one registry write and rejects a stale secondary script before requesting a wallet",async()=>{
    const f=fixture(),base=ckbPeriod();
    const request=(args:ccc.Hex)=>{
      const typeScript={codeHash:h("6"),hashType:"type" as const,args};
      const asset={id:ccc.Script.from(typeScript).hash(),kind:"points" as const,symbol:"Points",decimals:0,typeScript};
      return {...base,additionalPools:[{asset,totalAmount:"200",tiers:base.tiers}]};
    };
    await expect(saveAdminRewardPeriod(f.scope,f.signer,request(h("f")),async()=>{})).rejects.toThrow(/no longer accepted/);
    expect(mockSend).not.toHaveBeenCalled();
    const valid=request(f.scope.protocolHash);
    await saveAdminRewardPeriod(f.scope,f.signer,valid,async()=>{});
    const swapped={...base,id:"new-random-id",...valid.additionalPools[0],additionalPools:[{asset:base.asset,totalAmount:base.totalAmount,tiers:base.tiers}]};
    await expect(saveAdminRewardPeriod(f.scope,f.signer,swapped,async()=>{})).rejects.toThrow(/already exists/);
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(decodeAdminRegistry(f.current().outputData).periods).toEqual([valid]);
  });
  it("reports the period hash before waiting and only rechecks the exact stored action",async()=>{
    const f=fixture(),value=ckbPeriod(),onPending=jest.fn();
    jest.mocked(f.client.waitTransaction).mockImplementationOnce(async()=>{
      expect(onPending).toHaveBeenCalledWith(f.captured()!.hash());
      return undefined;
    });
    await expect(saveAdminRewardPeriod(f.scope,f.signer,value,async()=>{},{onPending})).rejects.toThrow(/awaiting confirmation/);
    const hash=f.captured()!.hash();
    expect(onPending).toHaveBeenCalledTimes(1);
    const check=(period=value,confirmOnly=hash)=>saveAdminRewardPeriod(f.scope,f.signer,period,async()=>{},{confirmOnly});
    await expect(check({...value,name:"Other period"})).rejects.toThrow(/missing or changed/);
    await expect(check(value,h("9"))).rejects.toThrow(/missing or changed/);
    expect(localStorage.getItem(f.receiptKey)).toContain(hash);
    await expect(check()).resolves.toEqual({transactionHash:hash});
    expect(localStorage.getItem(f.receiptKey)).toBeNull();
    await expect(check()).rejects.toThrow(/missing or changed/);
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(f.client.sendTransaction).toHaveBeenCalledTimes(1);
  });
  it("a normal new send can start pending, wait for six confirmations, then prove its committed action in the same call",async()=>{
    const f=fixture(),read=f.client.getTransactionNoCache,events:string[]=[];let committed=false;
    f.client.getTransactionNoCache=jest.fn(async(...args)=>{events.push("get-transaction");if(!committed)return {status:"pending",transaction:f.captured()!} as Awaited<ReturnType<ccc.Client["getTransaction"]>>;return read(...args);});
    jest.mocked(f.client.waitTransaction).mockImplementation(async()=>{events.push("wait-six");committed=true;return {} as Awaited<ReturnType<ccc.Client["waitTransaction"]>>;});
    await expect(saveAdminRewardPeriod(f.scope,f.signer,ckbPeriod(),async()=>{})).resolves.toMatchObject({transactionHash:expect.any(String)});
    expect(events).toEqual(["wait-six","get-transaction"]);expect(mockSend).toHaveBeenCalledTimes(1);expect(localStorage.getItem(f.receiptKey)).toBeNull();
  });
  it("a committed manual receipt is resolved read-only before a distinct period requires another explicit submit",async()=>{
    const f=fixture(),{transaction}=await pendingManual(f),request=ckbPeriod();
    expect((await adminUsersRegistryAdapter.read(f.scope)).attestations).toHaveLength(1);
    expect(localStorage.getItem(f.receiptKey)).not.toBeNull(); // A read never clears an unproven receipt.
    const error=await saveAdminRewardPeriod(f.scope,f.signer,request,async()=>{}).catch(error=>error);
    expect(error).toBeInstanceOf(AdminRegistryPreviousUpdateConfirmedError);expect(error).toMatchObject({transactionHash:transaction.hash(),newChangeNotSubmitted:true});
    expect(mockSend).not.toHaveBeenCalled();expect(f.client.sendTransaction).not.toHaveBeenCalled();expect(f.client.waitTransaction).not.toHaveBeenCalled();expect(localStorage.getItem(f.receiptKey)).toBeNull();
    await expect(saveAdminRewardPeriod(f.scope,f.signer,request,async()=>{})).resolves.toMatchObject({transactionHash:expect.any(String)});
    expect(mockSend).toHaveBeenCalledTimes(1);const current=decodeAdminRegistry(f.current().outputData);expect(current.periods).toEqual([request]);expect(current.attestations).toHaveLength(1);
  });
  it("a refreshed period's random ID cannot turn receipt reconciliation into a second publication",async()=>{
    const f=fixture(),old=ckbPeriod();jest.mocked(f.client.waitTransaction).mockResolvedValueOnce(undefined);
    await expect(saveAdminRewardPeriod(f.scope,f.signer,old,async()=>{})).rejects.toThrow(/awaiting confirmation/);
    mockSend.mockClear();jest.mocked(f.client.sendTransaction).mockClear();const refreshed={...old,id:"another-random-period-id"};
    const original = f.captured()!.hash();
    await expect(saveAdminRewardPeriod(f.scope,f.signer,refreshed,async()=>{},{confirmOnly:original})).rejects.toThrow(/missing or changed/);
    expect(localStorage.getItem(f.receiptKey)).toContain(original);
    const onPending = jest.fn();
    const result = await saveAdminRewardPeriod(f.scope,f.signer,refreshed,async()=>{},{onPending}).catch(error=>error);
    expect(result).toBeInstanceOf(AdminRegistryPreviousUpdateConfirmedError);
    expect(result).toMatchObject({existingPeriodId:old.id,transactionHash:original,newChangeNotSubmitted:true});
    expect(result.message).toMatch(/View the existing period/);
    expect(onPending).not.toHaveBeenCalled();
    expect(localStorage.getItem(f.receiptKey)).toBeNull();
    // Even another explicit attempt with an empty receipt store cannot register
    // the same content under the refreshed ID.
    await expect(saveAdminRewardPeriod(f.scope,f.signer,refreshed,async()=>{})).rejects.toThrow(/View the existing period .*actual-period/);
    expect(mockSend).not.toHaveBeenCalled();
    expect(f.client.sendTransaction).not.toHaveBeenCalled();
    expect(decodeAdminRegistry(f.current().outputData).periods).toEqual([old]);
  });
  it("allows a different eligibility rule even when the period name and schedule match",async()=>{
    const f=fixture(),original=ckbPeriod();
    const next={...original,id:"different-eligibility",eligibility:{...original.eligibility,minimumPoints:"2"}};
    await saveAdminRewardPeriod(f.scope,f.signer,original,async()=>{});
    await saveAdminRewardPeriod(f.scope,f.signer,next,async()=>{});
    expect(decodeAdminRegistry(f.current().outputData).periods).toEqual([original,next]);
    expect(mockSend).toHaveBeenCalledTimes(2);
  });
  it("retains another action's receipt at five confirmations and only reconciles it at six",async()=>{
    const f=fixture(),{saved}=await pendingManual(f);
    f.client.getTipHeader=jest.fn().mockResolvedValueOnce({number:15n}).mockResolvedValue({number:16n});
    const save=()=>saveAdminRewardPeriod(f.scope,f.signer,ckbPeriod(),async()=>{});
    await expect(save()).rejects.toThrow(/awaiting six confirmations/);
    expect(JSON.parse(localStorage.getItem(f.receiptKey)!)).toEqual(saved);
    await expect(save()).rejects.toBeInstanceOf(AdminRegistryPreviousUpdateConfirmedError);
    expect(localStorage.getItem(f.receiptKey)).toBeNull();
    expect(f.client.waitTransaction).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
  });
  it.each([undefined,{number:10n,hash:h("c")},{number:11n,hash:h("b")}])("retains an old receipt when the canonical header is missing or different (%p)",async header=>{
    const f=fixture(),{saved}=await pendingManual(f);
    f.client.getHeaderByNumberNoCache=jest.fn().mockResolvedValue(header);
    await expect(saveAdminRewardPeriod(f.scope,f.signer,ckbPeriod(),async()=>{})).rejects.toThrow(/canonical block/);
    expect(f.client.getHeaderByNumberNoCache).toHaveBeenCalledWith(10n);
    expect(JSON.parse(localStorage.getItem(f.receiptKey)!)).toEqual(saved);
    expect(mockSend).not.toHaveBeenCalled();
  });
  it("does not trust a successful wallet wait if the original period lacks independent confirmation depth",async()=>{
    const f=fixture(),original=ckbPeriod();
    f.client.getTipHeader=jest.fn().mockResolvedValueOnce({number:15n}).mockResolvedValue({number:16n});
    await expect(saveAdminRewardPeriod(f.scope,f.signer,original,async()=>{})).rejects.toThrow(/awaiting six confirmations/);
    const hash=f.captured()!.hash();
    expect(localStorage.getItem(f.receiptKey)).toContain(hash);
    await expect(saveAdminRewardPeriod(f.scope,f.signer,original,async()=>{},{confirmOnly:hash})).resolves.toEqual({transactionHash:hash});
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(f.receiptKey)).toBeNull();
  });
  it.each(["pending","unknown","rejected","read-error"])("an old %s receipt is retained and a new period never signs or broadcasts",async status=>{
    const f=fixture(),{transaction,saved}=await pendingManual(f);
    f.client.getTransactionNoCache=jest.fn(async()=>{if(status==="read-error")throw Error("Public read unavailable");return status==="unknown"?undefined:{status,transaction} as Awaited<ReturnType<ccc.Client["getTransaction"]>>;});
    await expect(saveAdminRewardPeriod(f.scope,f.signer,ckbPeriod(),async()=>{})).rejects.toThrow(/confirmed|unavailable/);
    expect(mockSend).not.toHaveBeenCalled();expect(f.client.sendTransaction).not.toHaveBeenCalled();expect(f.client.waitTransaction).not.toHaveBeenCalled();expect(JSON.parse(localStorage.getItem(f.receiptKey)!)).toEqual(saved);
  });
  it("same-action recovery returns the original confirmed transaction without signing or sending again",async()=>{
    const f=fixture(),{transaction}=await pendingManual(f);
    await expect(adminUsersRegistryAdapter.save(f.scope,f.signer,f.payload,async()=>{})).resolves.toEqual({transactionHash:transaction.hash()});
    expect(mockSend).not.toHaveBeenCalled();expect(f.client.sendTransaction).not.toHaveBeenCalled();expect(localStorage.getItem(f.receiptKey)).toBeNull();
  });
  it("a legitimate later Registry update is preserved when the next explicit period is eventually added",async()=>{
    const f=fixture();await pendingManual(f);const next=decodeAdminRegistry(f.current().outputData),existing={...ckbPeriod(),id:"another-admin-period",name:"Already published"};
    next.revision="2";next.tipping.expirationSeconds="43200";next.periods.push(existing);
    const successor=ccc.Transaction.from({inputs:[{previousOutput:f.current().outPoint}],outputs:[ccc.CellOutput.from({lock:f.script,type:f.script},encodeAdminRegistry(next))],outputsData:[encodeAdminRegistry(next)]});
    f.setCurrent(ccc.Cell.from({outPoint:{txHash:successor.hash(),index:0},cellOutput:successor.outputs[0],outputData:successor.outputsData[0]}));
    await expect(saveAdminRewardPeriod(f.scope,f.signer,ckbPeriod(),async()=>{})).rejects.toBeInstanceOf(AdminRegistryPreviousUpdateConfirmedError);expect(mockSend).not.toHaveBeenCalled();
    await expect(saveAdminRewardPeriod(f.scope,f.signer,ckbPeriod(),async()=>{})).resolves.toHaveProperty("transactionHash");
    const current=decodeAdminRegistry(f.current().outputData);expect(current.revision).toBe("3");expect(current.tipping).toEqual(next.tipping);expect(current.attestations).toEqual(next.attestations);expect(current.periods).toEqual([existing,ckbPeriod()]);expect(mockSend).toHaveBeenCalledTimes(1);
  });
  it.each(["wrong-body","wrong-type","wrong-lock","wrong-protocol","wrong-result"])("a self-reported committed receipt with %s cannot be cleared for a new action",async failure=>{
    const f=fixture(),data={...f.data,protocolTypeHash:failure==="wrong-protocol"?h("f"):f.scope.protocolHash},output=f.current().cellOutput.clone();
    if(failure==="wrong-type")output.type=ccc.Script.from({...f.script,args:ccc.hexFrom(ccc.bytesConcat(h("f"),f.scope.protocolHash))});
    if(failure==="wrong-lock")output.lock=f.lock;
    const tx=ccc.Transaction.from({outputs:[output],outputsData:[encodeAdminRegistry(data)]});
    f.seedReceipt(tx,failure==="wrong-body"?h("a"):tx.hash(),failure==="wrong-result"?h("f"):ccc.hashCkb(tx.outputsData[0]));
    await expect(saveAdminRewardPeriod(f.scope,f.signer,ckbPeriod(),async()=>{})).rejects.toThrow(/independently confirmed|another protocol/);
    expect(mockSend).not.toHaveBeenCalled();expect(f.client.sendTransaction).not.toHaveBeenCalled();expect(localStorage.getItem(f.receiptKey)).not.toBeNull();
  });
  it("a changed account during the old transaction read does not clear that account's receipt",async()=>{
    const f=fixture(),{saved}=await pendingManual(f),read=f.client.getTransactionNoCache;
    f.client.getTransactionNoCache=jest.fn(async(...args)=>{const value=await read(...args);jest.mocked(f.signer.getRecommendedAddressObj).mockResolvedValue(f.targetAddress);return value;});
    await expect(saveAdminRewardPeriod(f.scope,f.signer,ckbPeriod(),async()=>{})).rejects.toThrow(/wallet or network changed/);
    expect(mockSend).not.toHaveBeenCalled();expect(JSON.parse(localStorage.getItem(f.receiptKey)!)).toEqual(saved);
  });
  it("changed Registry code or current scope keeps the old receipt and blocks the new action",async()=>{
    const f=fixture(),{saved}=await pendingManual(f);
    f.client.findCellsPaged=jest.fn(async search=>({cells:ccc.Script.from(search.script).eq(f.script)?[f.current()]:[ccc.Cell.from({...f.code,outputData:"0xdeadbeef"})],lastCursor:"done"}));
    await expect(saveAdminRewardPeriod(f.scope,f.signer,ckbPeriod(),async()=>{})).rejects.toThrow(/registry executable/);
    await expect(saveAdminRewardPeriod(f.scope,f.signer,ckbPeriod(),async()=>{throw Error("Scope changed");})).rejects.toThrow(/Scope changed/);
    expect(mockSend).not.toHaveBeenCalled();expect(JSON.parse(localStorage.getItem(f.receiptKey)!)).toEqual(saved);
  });
  it("storage removal failure retains the confirmed receipt and does not start another signing flow",async()=>{
    const f=fixture(),{saved}=await pendingManual(f),remove=jest.spyOn(Storage.prototype,"removeItem").mockImplementation(()=>{throw Error("Receipt storage is read-only");});
    await expect(saveAdminRewardPeriod(f.scope,f.signer,ckbPeriod(),async()=>{})).rejects.toThrow(/read-only/);expect(mockSend).not.toHaveBeenCalled();expect(JSON.parse(localStorage.getItem(f.receiptKey)!)).toEqual(saved);
    remove.mockRestore();await expect(saveAdminRewardPeriod(f.scope,f.signer,ckbPeriod(),async()=>{})).rejects.toBeInstanceOf(AdminRegistryPreviousUpdateConfirmedError);expect(mockSend).not.toHaveBeenCalled();
  });
  it("a receipt replaced during asynchronous proof is never cleared or overwritten",async()=>{
    const f=fixture(),{saved}=await pendingManual(f),read=f.client.getTransactionNoCache,other={...saved,transactionHash:h("f")};
    f.client.getTransactionNoCache=jest.fn(async(...args)=>{const value=await read(...args);localStorage.setItem(f.receiptKey,JSON.stringify(other));return value;});
    await expect(saveAdminRewardPeriod(f.scope,f.signer,ckbPeriod(),async()=>{})).rejects.toThrow(/Conflicting registry receipts/);
    expect(mockSend).not.toHaveBeenCalled();expect(JSON.parse(localStorage.getItem(f.receiptKey)!)).toEqual(other);
  });
});
