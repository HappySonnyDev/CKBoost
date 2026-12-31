import {ccc} from "@ckb-ccc/connector-react";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {qaCompletionTokenDependency} from "@/lib/revamp/qa-completion-token";
import {QA_UDT_CODE_PIN, QA_UDT_TYPE_SCRIPT} from "@/lib/revamp/qa-udt-setup";
import {verifyQaAchievementClaimSignature} from "@/lib/revamp/qa-achievements-claim-transactions";
import {workflowOperatorLock} from "@/lib/revamp/reward-workflow-code";
import runtime from "./public-runtime.json";
import official from "@/lib/revamp/__tests__/fixtures/qa-udt-official-code.json";
import {AMOUNT, BATCH, CELL_CKB, FAUCET_CODE, FEE} from "./faucet-config";
import {faucetRole, prepareFaucet, readConfirmation, readFaucet, submitFaucet} from "./faucet-model";

jest.mock("./faucet-config", () => ({
  ...jest.requireActual("./faucet-config"),
  FAUCET_CODE:{outPoint:{txHash:"0x",index:0},dataHash:"0x",bytes:2},
}));
jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: jest.fn()}));
jest.mock("@/lib/revamp/qa-completion-token", () => ({qaCompletionTokenDependency: jest.fn()}));
jest.mock("@/lib/revamp/qa-achievements-claim-transactions", () => ({verifyQaAchievementClaimSignature: jest.fn()}));
const blockHash = ccc.hashCkb("0x01");
const point = (p: ccc.OutPointLike) => ccc.hexFrom(ccc.OutPoint.from(p).toBytes());
const CKB = 100000000n;
const deposit = BigInt(BATCH) * AMOUNT;
const storage = CELL_CKB * CKB;
const tokenData = (amount: bigint) => ccc.hexFrom(ccc.numLeToBytes(amount, 16));

function fixture() {
  jest.clearAllMocks();
  jest.mocked(getIsolatedRuntime).mockReturnValue(runtime as unknown as ReturnType<typeof getIsolatedRuntime>);
  jest.mocked(qaCompletionTokenDependency).mockResolvedValue({outPoint: QA_UDT_CODE_PIN.outPoint, depType: "code"});
  const live = new Map<string, ccc.Cell>();
  const parents = new Map<ccc.Hex, ccc.Transaction>();
  const rpc = {
    addressPrefix: "ckt", url: runtime.rpcUrl,
    getTransactionNoCache: jest.fn(async (hash: ccc.Hex) => parents.has(hash) ?
      {status: "committed", blockNumber: 1n, blockHash, transaction: parents.get(hash)!} : undefined),
    getTipHeader: jest.fn(async () => ({number: 6n})),
    getHeaderByNumberNoCache: jest.fn(async () => ({number: 1n, hash: blockHash})),
    getCellLiveNoCache: jest.fn(async (p: ccc.OutPointLike) => live.get(point(p))),
    findCellsPagedNoCache: jest.fn(async () => ({cells: Array.from(live.values())})),
    estimateCycles: jest.fn(async () => 1n),
    sendTransaction: jest.fn(async (tx: ccc.Transaction) => tx.hash()),
  };
  const client = rpc as unknown as ccc.Client;
  const owner = workflowOperatorLock();
  const add = (capacity: bigint, type?: ccc.ScriptLike, outputData: ccc.Hex = "0x", lock = owner) => {
    const tx = ccc.Transaction.from({
      inputs: [{previousOutput: {txHash: blockHash, index: parents.size}}],
      outputs: [{capacity, lock, type}], outputsData: [outputData],
    });
    const cell = ccc.Cell.from({outPoint: {txHash: tx.hash(), index: 0}, cellOutput: tx.outputs[0], outputData});
    live.set(point(cell.outPoint), cell);
    parents.set(tx.hash(), tx);
    return cell;
  };
  const cells = [[288n,658n],[269n,5n],[154n,100n],[154n,100n]].map(([capacity, amount]) =>
    add(capacity * CKB, QA_UDT_TYPE_SCRIPT, tokenData(amount)));
  const code = add(7000n * CKB, undefined,"0x0102");
  Object.assign(FAUCET_CODE,{outPoint:code.outPoint,dataHash:ccc.hashCkb(code.outputData)});
  const lock = ccc.Script.from({codeHash:FAUCET_CODE.dataHash, hashType:"data2", args:"0x"});
  const clearFunds = () => { live.clear(); live.set(point(code.outPoint),code); };
  const protocol = ccc.Cell.from({outPoint: {txHash: ccc.hashCkb("0x03"), index: 0},
    cellOutput: {capacity: 10000n * CKB, type: runtime.protocol.typeScript as ccc.ScriptLike, lock: owner},
    outputData: official.protocolTemplate.outputData as ccc.Hex});
  const wallet = {
    client, getRecommendedAddressObj: jest.fn(async () => new ccc.Address(owner, "ckt")),
    prepareTransaction: jest.fn(async (tx: ccc.Transaction) => tx),
    signOnlyTransaction: jest.fn(async (tx: ccc.Transaction) => tx),
  };
  const signer = wallet as unknown as ccc.Signer;
  return {rpc, client, cells, live, parents, add, wallet, signer, protocol, owner, code, lock, clearFunds};
}

it("deposits existing QAUDT in one reusable contract cell and returns all change to Account 1", async () => {
  const {client, cells, signer, protocol, rpc, wallet, owner, parents, clearFunds, lock, add} = fixture();
  const destination = ccc.Address.fromScript(lock, client);
  expect(faucetRole(destination)).toBe("other");
  expect(faucetRole(new ccc.Address(owner, "ckt"))).toBe("owner");
  expect(faucetRole(new ccc.Address(owner, "ckb"))).toBe("other");
  add(500n * CKB);
  const review = await prepareFaucet(signer, protocol);
  expect(review).toMatchObject({fee: FEE, changeAmount:863n-deposit, changeCapacity:(865n-144n)*CKB-storage-FEE});
  expect(wallet.signOnlyTransaction).not.toHaveBeenCalled();
  const phases = jest.fn();
  const broadcast = jest.fn();
  await expect(submitFaucet(signer,protocol,review,()=>true,phases,broadcast)).resolves.toBe(review.hash);
  expect(phases.mock.calls).toEqual([["wallet"],["submit"]]);
  expect(broadcast).toHaveBeenCalledWith(review.hash);
  expect(broadcast.mock.invocationCallOrder[0]).toBeLessThan(rpc.sendTransaction.mock.invocationCallOrder[0]);
  const tx = rpc.sendTransaction.mock.calls[0][0];
  expect(tx.inputs.map(i => point(i.previousOutput))).toEqual(cells.map(c => point(c.outPoint)));
  expect(tx.outputs).toHaveLength(3);
  expect(tx.outputsData).toEqual([tokenData(deposit),tokenData(863n-deposit),"0x"]);
  expect(tx.outputs.slice(0,2).every(o => o.type?.eq(QA_UDT_TYPE_SCRIPT))).toBe(true);
  expect(tx.outputs[0].lock.eq(destination.script) && tx.outputs[0].capacity === storage).toBe(true);
  expect(tx.outputs.slice(1).every(o=>o.lock.eq(owner))).toBe(true);
  expect(tx.outputs[2].type).toBeUndefined();
  expect(tx.getOutputsCapacity()+review.fee).toBe(865n*CKB);
  expect(qaCompletionTokenDependency).toHaveBeenCalledTimes(2);
  expect(verifyQaAchievementClaimSignature).toHaveBeenCalledWith(tx, cells, owner, 0);
  await expect(submitFaucet(signer,protocol,review,()=>true,jest.fn())).rejects.toThrow(/expired/);
  expect(rpc.sendTransaction).toHaveBeenCalledTimes(1);

  parents.set(tx.hash(), tx);
  expect(await readConfirmation(client, review.hash)).toBe(6);
  clearFunds();
  add(storage + 200n * CKB, QA_UDT_TYPE_SCRIPT, tokenData(deposit + 10n));
  const next = await prepareFaucet(signer, protocol);
  expect(next.hash).not.toBe(review.hash);
  expect(next.changeAmount).toBe(10n);
});

it("uses plain cells only if needed and returns plain change for an exact token balance", async () => {
  const {signer, protocol, rpc, clearFunds, add, owner} = fixture();
  clearFunds();
  const source = add(154n * CKB, QA_UDT_TYPE_SCRIPT, tokenData(deposit));
  const plain = add(storage);
  const review = await prepareFaucet(signer,protocol);
  expect(review.changeAmount).toBe(0n);
  await submitFaucet(signer,protocol,review,()=>true,jest.fn());
  const tx = rpc.sendTransaction.mock.calls[0][0];
  expect(tx.inputs.map(i => point(i.previousOutput))).toEqual([point(source.outPoint),point(plain.outPoint)]);
  expect(tx.outputs[1].type).toBeUndefined();
  expect(tx.outputs[1].lock.eq(owner)).toBe(true);
  expect(tx.outputsData[1]).toBe("0x");
  expect(tx.outputs[1].capacity).toBe(154n * CKB - FEE);
});

it("neither mints nor spends other assets, wallets, or data-bearing cells", async () => {
  const {signer, protocol, clearFunds, add, owner, wallet} = fixture();
  clearFunds();
  add(900n * CKB, {...QA_UDT_TYPE_SCRIPT,args:"0x11"}, tokenData(deposit));
  add(900n * CKB, QA_UDT_TYPE_SCRIPT, "0x01");
  add(900n * CKB, QA_UDT_TYPE_SCRIPT, tokenData(deposit), ccc.Script.from({...owner,args:"0x11"}));
  add(900n * CKB, undefined, "0x01");
  await expect(prepareFaucet(signer,protocol)).rejects.toThrow(/existing QAUDT/);
  add(storage + 30n*CKB, QA_UDT_TYPE_SCRIPT, tokenData(deposit));
  await expect(prepareFaucet(signer,protocol)).rejects.toThrow(/Insufficient tCKB/);
  expect(wallet.prepareTransaction).not.toHaveBeenCalled();
});

it("fails closed outside QA or on another wallet", async () => {
  const {client, rpc, wallet, signer, protocol} = fixture();
  rpc.addressPrefix = "ckb";
  await expect(readConfirmation(client,blockHash)).rejects.toThrow(/Testnet/);
  await expect(prepareFaucet(signer,protocol)).rejects.toThrow(/Testnet/);
  expect(rpc.getTransactionNoCache).not.toHaveBeenCalled();
  rpc.addressPrefix = "ckt";
  wallet.getRecommendedAddressObj.mockResolvedValueOnce(new ccc.Address(ccc.Script.from({...workflowOperatorLock(),args:"0x00"}),"ckt"));
  await expect(prepareFaucet(signer,protocol)).rejects.toThrow(/Account 1/);
  expect(rpc.findCellsPagedNoCache).not.toHaveBeenCalled();
});

it("verifies the canonical block and requires six confirmations before spending", async () => {
  const {client, rpc, signer, protocol, cells} = fixture();
  expect(await readConfirmation(client,blockHash)).toBe(0);
  rpc.getTipHeader.mockResolvedValue({number:5n});
  expect(await readConfirmation(client,cells[0].outPoint.txHash)).toBe(5);
  await expect(prepareFaucet(signer,protocol)).rejects.toThrow(/confirmations/);
  rpc.getHeaderByNumberNoCache.mockResolvedValue({number:1n,hash:ccc.hashCkb("0xff")});
  await expect(readConfirmation(client,cells[0].outPoint.txHash)).rejects.toThrow(/block/);
});

it.each(["changed recipient","canceled","stale session","expired input","code changed","invalid signature","simulation failed","receipt not saved"])(
  "does not submit after %s", async failure => {
    const {rpc, signer, wallet, protocol, cells, live, owner} = fixture();
    const review = await prepareFaucet(signer,protocol);
    if (failure === "changed recipient") wallet.signOnlyTransaction.mockImplementationOnce(async tx => {
      tx.outputs[0].lock = owner; return tx;
    });
    if (failure === "canceled") wallet.signOnlyTransaction.mockRejectedValueOnce(Error("Declined"));
    if (failure === "expired input") live.delete(point(cells[0].outPoint));
    if (failure === "code changed") jest.mocked(qaCompletionTokenDependency).mockResolvedValueOnce(null);
    if (failure === "invalid signature") jest.mocked(verifyQaAchievementClaimSignature).mockRejectedValueOnce(Error("Bad signature"));
    if (failure === "simulation failed") rpc.estimateCycles.mockRejectedValueOnce(Error("Simulation rejected"));
    let current = true;
    await expect(submitFaucet(signer,protocol,review,()=>current,() => {if(failure === "stale session") current=false;},
      () => {if (failure === "receipt not saved") throw new Error("storage unavailable");})).rejects.toThrow();
    expect(rpc.sendTransaction).not.toHaveBeenCalled();
  });

it("checks actual executable bytes before wallet approval",async () => {
  const {code,signer,protocol,wallet} = fixture();
  code.outputData = "0xabcd";
  await expect(prepareFaucet(signer,protocol)).rejects.toThrow(/contract/);
  expect(wallet.signOnlyTransaction).not.toHaveBeenCalled();
});

it("ignores lookalike cells, tracks valid balance and blocks duplicate deposits",async () => {
  const {lock,add,client,signer,protocol} = fixture();
  add(storage+1n,QA_UDT_TYPE_SCRIPT,tokenData(deposit),lock);
  add(storage,QA_UDT_TYPE_SCRIPT,tokenData(26n),lock);
  add(storage,QA_UDT_TYPE_SCRIPT,tokenData(825n),lock);
  add(storage,QA_UDT_TYPE_SCRIPT,"0x12",lock);
  add(storage,undefined,tokenData(25n),lock);
  expect((await readFaucet(client)).available).toBe(0n);
  const pool = add(storage,QA_UDT_TYPE_SCRIPT,tokenData(deposit),lock);
  expect(await readFaucet(client)).toEqual({pool,available:deposit,confirmations:6});
  await expect(prepareFaucet(signer,protocol,"fund")).rejects.toThrow(/already funded/);
});

it("builds a wallet claim and rejects a conflicting faucet spend after review", async () => {
  const {lock,add,signer,protocol,live,rpc,wallet} = fixture();
  await expect(prepareFaucet(signer,protocol,"claim")).rejects.toThrow(/empty/);
  const pool = add(storage,QA_UDT_TYPE_SCRIPT,tokenData(deposit),lock);
  add(400n*CKB);
  const claim = await prepareFaucet(signer,protocol,"claim");
  expect(claim).toMatchObject({action:"claim",storage:144n*CKB,fee:FEE});
  expect(wallet.prepareTransaction.mock.calls[0][0].outputsData).toEqual([tokenData(25n),"0x",tokenData(775n)]);
  live.delete(point(pool.outPoint));
  await expect(submitFaucet(signer,protocol,claim,()=>true,jest.fn())).rejects.toThrow(/spent/);
  expect(rpc.sendTransaction).not.toHaveBeenCalled();
});
