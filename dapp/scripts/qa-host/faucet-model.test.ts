import {ccc} from "@ckb-ccc/connector-react";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {leaderboardClaimRecipient, verifyLeaderboardClaimCode} from "@/lib/revamp/leaderboard-claims";
import {qaCompletionTokenDependency} from "@/lib/revamp/qa-completion-token";
import {QA_UDT_CODE_PIN, QA_UDT_TYPE_SCRIPT} from "@/lib/revamp/qa-udt-setup";
import {verifyJoyIdSignature} from "@/lib/revamp/qa-joyid";
import {workflowOperatorLock} from "@/lib/revamp/reward-workflow-code";
import runtime from "./public-runtime.json";
import official from "@/lib/revamp/__tests__/fixtures/qa-udt-official-code.json";
import {faucetGrant, faucetRole, prepareFaucet, readFaucet, submitFaucet} from "./faucet-model";

jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: jest.fn()}));
jest.mock("@/lib/revamp/leaderboard-claims", () => ({
  ...jest.requireActual("@/lib/revamp/leaderboard-claims"), verifyLeaderboardClaimCode: jest.fn(),
}));
jest.mock("@/lib/revamp/qa-completion-token", () => ({qaCompletionTokenDependency: jest.fn()}));
jest.mock("@/lib/revamp/qa-achievements-claim-transactions", () => ({verifyQaAchievementClaimSignature: jest.fn()}));
jest.mock("@/lib/revamp/qa-joyid", () => ({
  ...jest.requireActual("@/lib/revamp/qa-joyid"), assertJoyIdOwner: jest.fn(), verifyJoyIdSignature: jest.fn(),
}));
const blockHash = ccc.hashCkb("0x01");
const point = (p: ccc.OutPointLike) => ccc.hexFrom(ccc.OutPoint.from(p).toBytes());
const CKB = 100000000n;

async function fixture() {
  localStorage.clear();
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
    findTransactionsPaged: jest.fn(async () => ({transactions: [] as {isInput: boolean; txHash: ccc.Hex}[]})),
    findCellsPagedNoCache: jest.fn(async () => ({cells: Array.from(live.values())})),
    estimateCycles: jest.fn(async () => 1n),
    sendTransaction: jest.fn(async (tx: ccc.Transaction) => tx.hash()),
  };
  const client = rpc as unknown as ccc.Client;
  const grant = await faucetGrant(client);
  const add = (cell: ccc.Cell) => {
    live.set(point(cell.outPoint), cell);
    const tx = ccc.Transaction.from({});
    tx.outputs[Number(cell.outPoint.index)] = cell.cellOutput;
    tx.outputsData[Number(cell.outPoint.index)] = cell.outputData;
    tx.hash = () => cell.outPoint.txHash;
    parents.set(cell.outPoint.txHash, tx);
  };
  grant.inputs.forEach(add);
  const fund = () => {
    for (const cell of grant.inputs) live.delete(point(cell.outPoint));
    live.set(point(grant.pool.outPoint), grant.pool);
    parents.set(grant.tx.hash(), grant.tx);
  };
  const feeCell = ccc.Cell.from({outPoint: {txHash: ccc.hashCkb("0x02"), index: 0},
    cellOutput: {capacity: 200n * CKB, lock: grant.recipient}, outputData: "0x"});
  add(feeCell);
  const protocol = ccc.Cell.from({outPoint: {txHash: ccc.hashCkb("0x03"), index: 0},
    cellOutput: {capacity: 10000n * CKB, type: runtime.protocol.typeScript as ccc.ScriptLike, lock: workflowOperatorLock()},
    outputData: official.protocolTemplate.outputData as ccc.Hex});
  const wallet = {
    client, getRecommendedAddressObj: jest.fn(async () => new ccc.Address(workflowOperatorLock(), "ckt")),
    prepareTransaction: jest.fn(async (tx: ccc.Transaction) => tx),
    signOnlyTransaction: jest.fn(async (tx: ccc.Transaction) => tx),
  };
  const signer = wallet as unknown as ccc.Signer;
  const asRecipient = () => wallet.getRecommendedAddressObj.mockResolvedValue(new ccc.Address(grant.recipient, "ckt"));
  return {rpc, client, grant, live, parents, fund, wallet, signer, asRecipient, protocol, feeCell};
}

it("binds a single fixed grant and conserves both the issued QAUDT and tCKB", async () => {
  const {client, grant, signer, protocol, rpc, wallet} = await fixture();
  expect(faucetRole(new ccc.Address(grant.recipient,"ckb"))).toBe("other");
  const key = ccc.hashCkb(ccc.bytesFrom("ckboost/qaudt-faucet/v1/" + grant.recipient.hash(), "utf8"));
  expect(leaderboardClaimRecipient(grant.pin,grant.pool.cellOutput.lock,key)?.eq(grant.recipient)).toBe(true);
  // Derived independently from both committed sources and the resolved OmniLock dependencies.
  expect(grant.tx.hash()).toBe("0x0e339bf0aed3e625c5bfb39034c33c334acca1ca63b5114c21e8df3ee3f98312");
  expect(grant.pool.cellOutput.occupiedSize + 16).toBe(269);
  const review = await prepareFaucet(signer, protocol);
  expect(review).toMatchObject({action:"fund", changeAmount:658n, changeCapacity:173n*CKB-5000n, hash:grant.tx.hash()});
  expect(grant.tx.outputsData.map(d => ccc.numLeFromBytes(d))).toEqual([100n,658n]);
  expect(grant.tx.outputs.every(o => o.type?.eq(QA_UDT_TYPE_SCRIPT))).toBe(true);
  expect(grant.tx.outputs[1].lock.eq(workflowOperatorLock())).toBe(true);
  expect(grant.tx.getOutputsCapacity()+review.fee).toBe(442n*CKB);
  expect(wallet.signOnlyTransaction).not.toHaveBeenCalled();
  expect(await readFaucet(client)).toEqual({state:"unfunded"});
  await expect(submitFaucet(signer,protocol,review,()=>true,jest.fn())).resolves.toBe(review.hash);
  await expect(submitFaucet(signer,protocol,review,()=>true,jest.fn())).rejects.toThrow(/expired/);
  expect(rpc.sendTransaction).toHaveBeenCalledTimes(1);
});

it("checks canonical funding, spends only the grant and the payee's plain cell and recovers after reload", async () => {
  const {client, grant, rpc, fund, signer, protocol, asRecipient, feeCell, live, parents} = await fixture();
  fund();
  rpc.getTipHeader.mockResolvedValueOnce({number:5n});
  expect(await readFaucet(client)).toMatchObject({state:"funding",confirmations:5});
  expect(await readFaucet(client)).toMatchObject({state:"ready"});
  await expect(prepareFaucet(signer,protocol)).rejects.toThrow(/changed/);
  asRecipient();
  const review = await prepareFaucet(signer,protocol);
  expect(review.action).toBe("claim");
  await submitFaucet(signer,protocol,review,()=>true,jest.fn());
  const tx = rpc.sendTransaction.mock.calls[0][0];
  expect(tx.inputs.map(i => point(i.previousOutput))).toEqual([point(feeCell.outPoint),point(grant.pool.outPoint)]);
  expect(tx.outputs.every(o => o.lock.eq(grant.recipient))).toBe(true);
  expect(tx.outputs[0].capacity).toBe(269n*CKB);
  expect(tx.outputsData[0]).toBe(grant.pool.outputData);
  expect(tx.outputs[1].capacity).toBe(feeCell.cellOutput.capacity-review.fee);
  parents.set(tx.hash(),tx);
  live.delete(point(grant.pool.outPoint));
  rpc.getTipHeader.mockResolvedValueOnce({number:6n}).mockResolvedValueOnce({number:2n});
  expect(await readFaucet(client)).toMatchObject({state:"claiming",confirmations:2,hash:tx.hash()});
  localStorage.clear();
  rpc.findTransactionsPaged.mockResolvedValue({transactions:[{isInput:true,txHash:feeCell.outPoint.txHash},{isInput:true,txHash:tx.hash()}]});
  expect(await readFaucet(client)).toMatchObject({state:"claimed",hash:tx.hash()});
  await expect(prepareFaucet(signer,protocol)).rejects.toThrow(/changed/);
  expect(rpc.sendTransaction).toHaveBeenCalledTimes(1);
});

it("fails closed outside QA, on another wallet, and with missing source cells", async () => {
  const {client, rpc, wallet, signer, protocol, live} = await fixture();
  rpc.addressPrefix = "ckb";
  await expect(readFaucet(client)).rejects.toThrow(/Testnet/);
  expect(rpc.getTransactionNoCache).not.toHaveBeenCalled();
  rpc.addressPrefix = "ckt";
  wallet.getRecommendedAddressObj.mockResolvedValueOnce(new ccc.Address(ccc.Script.from({...workflowOperatorLock(),args:"0x00"}),"ckt"));
  await expect(prepareFaucet(signer,protocol)).rejects.toThrow(/no QAUDT/);
  live.clear();
  await expect(prepareFaucet(signer,protocol)).rejects.toThrow(/unavailable/);
  expect(wallet.signOnlyTransaction).not.toHaveBeenCalled();
});

it.each(["changed recipient","canceled","stale session","expired input","code changed","invalid signature","simulation failed"])(
  "does not submit after %s", async failure => {
    const {rpc, grant, signer, wallet, protocol, feeCell, live, fund, asRecipient} = await fixture();
    fund(); asRecipient();
    const review = await prepareFaucet(signer,protocol);
    if (failure === "changed recipient") wallet.signOnlyTransaction.mockImplementationOnce(async tx => {
      tx.outputs[0].lock = workflowOperatorLock(); return tx;
    });
    if (failure === "canceled") wallet.signOnlyTransaction.mockRejectedValueOnce(Error("Declined"));
    if (failure === "expired input") live.delete(point(feeCell.outPoint));
    if (failure === "code changed") jest.mocked(verifyLeaderboardClaimCode).mockRejectedValueOnce(Error("Code changed"));
    if (failure === "invalid signature") jest.mocked(verifyJoyIdSignature).mockRejectedValueOnce(Error("Bad signature"));
    if (failure === "simulation failed") rpc.estimateCycles.mockRejectedValueOnce(Error("Simulation rejected"));
    let current = true;
    await expect(submitFaucet(signer,protocol,review,()=>current,() => {if(failure === "stale session") current=false;})).rejects.toThrow();
    expect(grant.pool.cellOutput.capacity).toBe(269n*CKB);
    expect(rpc.sendTransaction).not.toHaveBeenCalled();
  });
