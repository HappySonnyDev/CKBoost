/** @jest-environment-options {"url": "http://localhost:9014"} */
import { ccc } from "@ckb-ccc/connector-react";
import { AchievementDataVec, ConnectedTypeID, ProtocolData, TransactionRecipe } from "ssri-ckboost/types";
import publicQa from "@/config/qa/ckboost-testnet-admin-v4.json";
import { qaAchievementUpdateTools as tools } from "../qa-achievements-transactions";
import { FIRST_QUEST_WIN_TITLE, FIRST_SUBMISSION_TITLE, QA_ACHIEVEMENTS_OWNER, QA_ACHIEVEMENTS_PROTOCOL } from "../qa-achievements-model";
import {
  prepareQaFirstWinDefinition as prepare, signQaFirstWinDefinition as authorize,
  broadcastQaFirstWinDefinition as submit, readQaFirstWinDefinitionReceipt as read,
  checkQaFirstWinDefinition as check, type QaFirstWinDefinitionPrepared,
  qaFirstWinDefinitionReceiptKey, qaTelegramDefinitionReceiptKey, prepareQaTelegramDefinition,
  signQaTelegramDefinition, broadcastQaTelegramDefinition, checkQaTelegramDefinition, readQaTelegramDefinitionReceipt,
  type QaTelegramDefinitionPrepared,
} from "../qa-first-win-definition";

jest.mock("@ckb-ccc/connector-react", () => ({ ccc: jest.requireActual("@ckb-ccc/core") }));
let mockRelease = true;
jest.mock("../qa-telegram", () => ({ qaTelegramEnabled: () => mockRelease }));
let mockRuntime: unknown = publicQa;
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({ getIsolatedRuntime: () => mockRuntime }));

const h = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as ccc.Hex;
const entries = [{
  achievement_title: FIRST_SUBMISSION_TITLE, achievement_metadata: "",
  receiver_user_record_vec: [1, 2].map(n => ({ receiver_user_type_hash: h(n), granted_at: BigInt(n) })),
}];
const newEntry = { achievement_title: FIRST_QUEST_WIN_TITLE, achievement_metadata: "", receiver_user_record_vec: [] };
const yes = () => true;
const typeHash = "0x93659d32bbee9960bf3449f66c6eb23f8a050262355efbc6733d27242e5d3a1e";
const connect = (type_id: ccc.Hex) => ccc.hexFrom(ConnectedTypeID.encode({ type_id, connected_key: QA_ACHIEVEMENTS_PROTOCOL }));
const owner = tools.owner();
const stateLock = ccc.Script.from({ codeHash: publicQa.current.testnet.ckboostProtocolLock.typeHash, hashType: "type",
  args: connect(QA_ACHIEVEMENTS_OWNER) });
const type = ccc.Script.from({ codeHash: publicQa.current.testnet.ckboostAchievementType.typeHash, hashType: "type",
  args: connect("0x53cc7286f311fb5f4ad7b100309286411acdf765879cc8db40a365058f0741cb") });

function fixture(options: { definitions?: typeof entries; registration?: ccc.Hex[]; spare?: bigint } = {}) {
  let index = 80, tip = 15n;
  const live = new Map<string, ccc.Cell>(), parents = new Map<ccc.Hex, ccc.ClientTransactionResponse>();
  function add(tx: ccc.Transaction, blockNumber = 1n) {
    parents.set(tx.hash(), { transaction: tx, status: "committed", blockNumber, blockHash: h(Number(blockNumber)) } as ccc.ClientTransactionResponse);
    tx.inputs.forEach(i => live.delete(tools.point(i.previousOutput)));
    return tx.outputs.map((cellOutput, i) => {
      const cell = ccc.Cell.from({ cellOutput, outPoint: { txHash: tx.hash(), index: i }, outputData: tx.outputsData[i] });
      live.set(tools.point(cell.outPoint), cell);
      return cell;
    });
  }
  function state(output: ccc.CellOutputLike, data: ccc.Hex) {
    return add(ccc.Transaction.from({ inputs: [{ previousOutput: { txHash: h(++index), index: 0 } }],
      outputs: [output], outputsData: [data] }))[0];
  }
  const protocolData = ProtocolData.decode(publicQa.sources.protocolManifest.protocolDataHex);
  const codes = publicQa.current.testnet;
  Object.assign(protocolData.protocol_config.script_code_hashes, {
    ckb_boost_protocol_type_code_hash: publicQa.protocol.typeScript.codeHash,
    ckb_boost_protocol_lock_code_hash: codes.ckboostProtocolLock.typeHash,
    ckb_boost_user_type_code_hash: codes.ckboostUserType.typeHash,
    ckb_boost_achievement_type_code_hash: codes.ckboostAchievementType.typeHash,
  });
  protocolData.protocol_config.admin_lock_hash_vec = [owner.hash()];
  protocolData.protocol_config.achievement_type_hashes = options.registration ?? [typeHash];
  const protocol = state({ lock: stateLock, type: publicQa.protocol.typeScript as ccc.ScriptLike, capacity: ccc.fixedPointFrom(5000) },
    ccc.hexFrom(ProtocolData.encode(protocolData)));
  const data = ccc.hexFrom(AchievementDataVec.encode(options.definitions ?? entries));
  const output = ccc.CellOutput.from({ lock: stateLock, type }, data);
  output.capacity += options.spare ?? 0n;
  const definition = state(output, data);
  const fund = state({ lock: owner, capacity: ccc.fixedPointFrom(5000) }, "0x");
  // Check real pin identities in the builder. Executable proofs use synthetic
  // parents in qa-achievements-transactions.test.ts and are stubbed only here.
  const code = jest.spyOn(tools.Proofs.prototype, "code").mockResolvedValue(fund);
  const verify = jest.spyOn(ccc.Signer, "verifyMessage").mockResolvedValue(true);
  const transport = jest.fn(async (tx: ccc.TransactionLike) => ccc.Transaction.from(tx).hash());
  const client = {
    addressPrefix: "ckt", url: "https://testnet.ckbapp.dev/",
    getTransactionNoCache: async (hash: ccc.Hex) => parents.get(hash),
    getHeaderByNumberNoCache: async (n: bigint) => ({ hash: h(Number(n)), number: n }),
    getTipHeader: async () => ({ number: tip }),
    getCellLiveNoCache: async (point: ccc.OutPointLike) => live.get(tools.point(point)),
    findCellsPagedNoCache: async (search: { script: ccc.Script; scriptType: string }) => ({
      cells: [...live.values()].filter(c => search.scriptType === "type" ?
        c.cellOutput.type?.eq(search.script) : c.cellOutput.lock.eq(search.script)),
    }),
    estimateCycles: jest.fn(async () => 1n), sendTransactionNoCache: transport,
    async sendTransaction(this: ccc.Client, tx: ccc.TransactionLike) { return this.sendTransactionNoCache(tx); },
  } as unknown as ccc.Client;
  const prepareTransaction = jest.fn(async (tx: ccc.Transaction) => tx);
  const signOnlyTransaction = jest.fn(async (tx: ccc.Transaction) => {
    const bytes = new Uint8Array(85), view = new DataView(bytes.buffer);
    [85, 16, 85, 85, 65].forEach((value, i) => view.setUint32(4 * i, value, true));
    bytes[20] = 1;
    tx.witnesses[1] = ccc.hexFrom(ccc.WitnessArgs.from({ lock: bytes }).toBytes());
    return tx;
  });
  const account = jest.fn(async () => ccc.Address.fromScript(owner, client));
  const signer = { client, getRecommendedAddressObj: account, prepareTransaction, signOnlyTransaction } as unknown as ccc.Signer;
  const values = new Map<string, string>();
  const store = { getItem: (k: string) => values.get(k) ?? null, setItem(k: string, v: string) { values.set(k, v); },
    removeItem(k: string) { values.delete(k); } };
  const review = () => prepare(signer, yes, store);
  const sign = (value: QaFirstWinDefinitionPrepared) => authorize(signer, value, yes, store);
  return { client, signer, review, sign, account, prepareTransaction, signOnlyTransaction, verify, transport, store,
    protocol, definition, fund, live, state, add, code, setTip: (v: bigint) => { tip = v; } };
}

afterEach(() => { mockRuntime = publicQa; jest.restoreAllMocks(); });

it("appends only an empty First Quest Win, preserves both receivers and uses a read-only Protocol dep", async () => {
  const f = fixture(), value = await f.review(), tx = ccc.Transaction.fromBytes(value.transactionHex);
  expect(f.code).toHaveBeenCalledTimes(3);
  expect(value).toMatchObject({ achievementTypeHash: typeHash, previousDefinitionCount: 1, preservedReceiverCount: 2, inputCount: 2 });
  expect(tx.inputs.map(c => tools.point(c.previousOutput))).toEqual([f.definition, f.fund].map(c => tools.point(c.outPoint)));
  expect(tx.cellDeps.some(d => d.outPoint.eq(f.protocol.outPoint))).toBe(true);
  expect(tx.outputs[0].type?.eq(type)).toBe(true);
  expect(tx.outputs[0].lock.eq(stateLock)).toBe(true);
  expect(tx.outputsData).toEqual([ccc.hexFrom(AchievementDataVec.encode([...entries, newEntry])), "0x"]);
  expect(tx.outputs[1].lock.eq(owner)).toBe(true);
  expect(tx.outputs[1].type).toBeUndefined();
  expect(BigInt(value.storageIncreaseShannons)).toBeGreaterThan(0n);
  expect(BigInt(value.feeShannons)).toBe(BigInt(tx.toBytes().length + 4));
  expect(f.fund.cellOutput.capacity - tx.outputs[1].capacity).toEqual(BigInt(value.storageIncreaseShannons) + BigInt(value.feeShannons));
  const recipe = TransactionRecipe.decode(ccc.WitnessArgs.fromBytes(tx.witnesses[0]).outputType!);
  expect(ccc.hexFrom(recipe.method_path)).toBe(ccc.hexFrom(ccc.bytesFrom("CKBoostAchievement.update_achievement", "utf8")));
  expect(recipe.arguments).toHaveLength(1);
  expect(ccc.hexFrom(recipe.arguments[0].data)).toBe("0x00000000");
  expect(f.signOnlyTransaction).not.toHaveBeenCalled();
  expect(f.transport).not.toHaveBeenCalled();
});

it("retains spare definition capacity", async () => {
  const f = fixture({ spare: ccc.fixedPointFrom(500) }), value = await f.review();
  expect(value.storageIncreaseShannons).toBe("0");
  expect(value.outputCapacityShannons).toBe(f.definition.cellOutput.capacity.toString());
});

it.each([
  { registration: [] }, { registration: [h(1)] }, { registration: [typeHash as ccc.Hex, h(2)] },
  { definitions: [newEntry] }, { definitions: [...entries, newEntry] },
  { definitions: [{ ...entries[0], achievement_title: "Other" }] },
])("rejects unregistered, ambiguous, missing or duplicate definitions %#", async options => {
  await expect(fixture(options).review()).rejects.toThrow();
});

it("rejects the wrong owner, revoked actions, untrusted clients and another profile", async () => {
  const f = fixture();
  f.account.mockResolvedValueOnce(ccc.Address.fromScript(stateLock, f.client));
  await expect(f.review()).rejects.toThrow("Account 1");
  await expect(prepare(f.signer, () => false, f.store)).rejects.toThrow("changed");
  mockRuntime = null;
  await expect(f.review()).rejects.toThrow("isolated QA");
  mockRuntime = publicQa;
  Object.assign(f.client, { url: "https://example.org/" });
  await expect(f.review()).rejects.toThrow("Testnet client");
});

it("blocks a stale state, stale pin or tampered storage cost before signing", async () => {
  const f = fixture(), value = await f.review();
  await expect(f.sign({ ...value, storageIncreaseShannons: "0" })).rejects.toThrow("changed");
  f.code.mockRejectedValueOnce(Error("pin changed"));
  await expect(f.sign(value)).rejects.toThrow("pin changed");
  f.live.delete(tools.point(f.definition.outPoint));
  await expect(f.sign(value)).rejects.toThrow("missing or ambiguous");
  expect(f.signOnlyTransaction).not.toHaveBeenCalled();
});

it("verifies the single mock authorization and confirms only canonical history, including after a later claim", async () => {
  const f = fixture(), signed = await f.sign(await f.review());
  expect(f.verify).toHaveBeenCalled();
  expect(f.transport).not.toHaveBeenCalled();
  expect(read(f.store)).toEqual(signed);
  expect((await check(f.client, signed)).status).toBe("unknown");
  const attempted = await submit(f.signer, yes, f.store);
  expect(f.transport).toHaveBeenCalledTimes(1);
  expect(attempted.phase).toBe("broadcast-attempted");
  await expect(submit(f.signer, yes, f.store)).rejects.toThrow("unsubmitted");
  await expect(f.review()).rejects.toThrow("already exists");
  const [published] = f.add(ccc.Transaction.fromBytes(attempted.transactionHex), 10n);
  f.setTip(14n);
  expect(await check(f.client, attempted)).toMatchObject({ status: "pending", confirmations: "5" });
  f.setTip(15n);
  expect(await check(f.client, attempted)).toMatchObject({ status: "confirmed", confirmations: "6" });
  f.live.delete(tools.point(published.outPoint));
  const later = { ...newEntry, receiver_user_record_vec: [{ receiver_user_type_hash: h(77), granted_at: 20n }] };
  const cell = f.state({ lock: stateLock, type, capacity: ccc.fixedPointFrom(5000) },
    ccc.hexFrom(AchievementDataVec.encode([...entries, later])));
  expect((await check(f.client, attempted)).status).toBe("confirmed");
  f.live.delete(tools.point(cell.outPoint));
  f.state({ lock: stateLock, type, capacity: ccc.fixedPointFrom(5000) },
    ccc.hexFrom(AchievementDataVec.encode([{ ...entries[0], receiver_user_record_vec: [] }, later])));
  await expect(check(f.client, attempted)).rejects.toThrow("history");
  expect(f.transport).toHaveBeenCalledTimes(1);
});

it.each(["history", "recipient", "protocol", "fee", "recipe", "change"])(
  "rejects a wallet altering the reviewed %s before authorization", async field => {
    const f = fixture();
    f.prepareTransaction.mockImplementationOnce(async tx => {
      if (field === "history") tx.outputsData[0] = ccc.hexFrom(AchievementDataVec.encode([
        { ...entries[0], receiver_user_record_vec: [] }, newEntry,
      ]));
      if (field === "recipient") tx.outputsData[0] = ccc.hexFrom(AchievementDataVec.encode([
        ...entries, { ...newEntry, receiver_user_record_vec: entries[0].receiver_user_record_vec },
      ]));
      if (field === "protocol") tx.inputs[0].previousOutput = f.protocol.outPoint;
      if (field === "fee") tx.outputs[1].capacity -= 1n;
      if (field === "recipe") tx.witnesses[0] = "0x";
      if (field === "change") tx.outputs[1].lock = stateLock;
      return tx;
    });
    await expect(f.sign(await f.review())).rejects.toThrow("Wallet preparation");
    expect(f.signOnlyTransaction).not.toHaveBeenCalled();
    expect(read(f.store)).toBeNull();
  }
);

it("does not accept an invalid group signature", async () => {
  const f = fixture();
  f.verify.mockResolvedValueOnce(false);
  await expect(f.sign(await f.review())).rejects.toThrow("signature");
  expect(read(f.store)).toBeNull();
  expect(f.transport).not.toHaveBeenCalled();
});

it("rejects post-signature changes outside of the Admin signature and refuses storage failure", async () => {
  const f = fixture(), value = await f.review();
  const valid = f.signOnlyTransaction.getMockImplementation()!;
  f.signOnlyTransaction.mockImplementationOnce(async tx => {
    tx.witnesses[0] = "0x";
    return valid(tx);
  });
  await expect(f.sign(value)).rejects.toThrow("witnesses");
  expect(read(f.store)).toBeNull();
  jest.spyOn(f.store, "setItem").mockImplementation(() => { throw Error("quota"); });
  await expect(f.sign(value)).rejects.toThrow("quota");
  expect(f.signOnlyTransaction).toHaveBeenCalledTimes(1);
});

it("preserves the attempted receipt before dispatch even when the response is lost", async () => {
  const f = fixture(), signed = await f.sign(await f.review());
  f.transport.mockImplementationOnce(async () => {
    expect(read(f.store)).toEqual({ ...signed, phase: "broadcast-attempted" });
    throw Error("lost response");
  });
  await expect(submit(f.signer, yes, f.store)).rejects.toThrow("lost response");
  await expect(submit(f.signer, yes, f.store)).rejects.toThrow("unsubmitted");
  expect(f.transport).toHaveBeenCalledTimes(1);
});

it("revalidates the live funding input after simulation at the transport boundary", async () => {
  const f = fixture(), signed = await f.sign(await f.review());
  Object.assign(f.client, { estimateCycles: async () => { f.live.delete(tools.point(f.fund.outPoint)); return 1n; } });
  await expect(submit(f.signer, yes, f.store)).rejects.toThrow("spent or changed");
  expect(read(f.store)).toEqual(signed);
  expect(f.transport).not.toHaveBeenCalled();
});

describe("isolated Telegram Verification definition", () => {
  const win = { ...newEntry, receiver_user_record_vec: [{receiver_user_type_hash: h(3), granted_at: 21n}] };
  const previous = [...entries, win];
  const telegram = { achievement_title: "Telegram Verification", achievement_metadata: "", receiver_user_record_vec: [] };
  const originalEnv = process.env.NODE_ENV;
  beforeEach(() => {
    mockRelease = true;
    Object.assign(process.env, {NODE_ENV: "development"});
  });
  afterEach(() => { Object.assign(process.env, {NODE_ENV: originalEnv}); });

  it("appends only the empty third definition, preserves both sets of grants and separates signatures and transport", async () => {
    const f = fixture({ definitions: previous });
    const plan = await prepareQaTelegramDefinition(f.signer, yes, f.store);
    const tx = ccc.Transaction.fromBytes(plan.transactionHex);
    expect(plan).toMatchObject({ schema: "ckboost-qa-telegram-definition-prepared/v1", previousDefinitionCount: 2,
      preservedReceiverCount: 3, achievementTypeHash: typeHash });
    expect(tx.outputsData).toEqual([ccc.hexFrom(AchievementDataVec.encode([...previous, telegram])), "0x"]);
    expect(tx.inputs[0].previousOutput.eq(f.definition.outPoint)).toBe(true);
    expect(tx.outputs[0].type?.eq(type)).toBe(true);
    expect(tx.outputs[0].lock.eq(stateLock)).toBe(true);
    expect(tx.outputs[1].lock.eq(owner)).toBe(true);
    expect(f.fund.cellOutput.capacity - tx.outputs[1].capacity).toEqual(BigInt(plan.storageIncreaseShannons) + BigInt(plan.feeShannons));
    expect(f.signOnlyTransaction).not.toHaveBeenCalled();
    const signed = await signQaTelegramDefinition(f.signer, plan, yes, f.store);
    expect(signed.schema).toBe("ckboost-qa-telegram-definition-receipt/v1");
    expect(qaTelegramDefinitionReceiptKey()).not.toBe(qaFirstWinDefinitionReceiptKey());
    expect(read(f.store)).toBeNull();
    expect(readQaTelegramDefinitionReceipt(f.store)).toEqual(signed);
    expect(f.transport).not.toHaveBeenCalled();
    await expect(signQaTelegramDefinition(f.signer, plan, yes, f.store)).rejects.toThrow("replacement");
    expect(f.signOnlyTransaction).toHaveBeenCalledTimes(1);
    const sent = await broadcastQaTelegramDefinition(f.signer, yes, f.store);
    await expect(broadcastQaTelegramDefinition(f.signer, yes, f.store)).rejects.toThrow("unsubmitted");
    expect(f.transport).toHaveBeenCalledTimes(1);
    const [published] = f.add(ccc.Transaction.fromBytes(sent.transactionHex), 10n);
    f.setTip(14n);
    expect(await checkQaTelegramDefinition(f.client, sent)).toMatchObject({status: "pending", confirmations: "5"});
    f.setTip(15n);
    expect(await checkQaTelegramDefinition(f.client, sent)).toMatchObject({status: "confirmed", confirmations: "6"});
    f.live.delete(tools.point(published.outPoint));
    const claimed = {...telegram, receiver_user_record_vec: [{receiver_user_type_hash: h(4), granted_at: 31n}]};
    const after = f.state({lock: stateLock, type, capacity: ccc.fixedPointFrom(5000)},
      ccc.hexFrom(AchievementDataVec.encode([...previous, claimed])));
    expect((await checkQaTelegramDefinition(f.client, sent)).status).toBe("confirmed");
    f.live.delete(tools.point(after.outPoint));
    f.state({lock: stateLock, type, capacity: ccc.fixedPointFrom(5000)},
      ccc.hexFrom(AchievementDataVec.encode([...entries, newEntry, claimed])));
    await expect(checkQaTelegramDefinition(f.client, sent)).rejects.toThrow("history");
  });

  it.each([
    { definitions: entries }, { definitions: [win, ...entries] }, { definitions: [...previous, telegram] },
    { definitions: [...entries, {...win, achievement_metadata: "unexpected"}] },
    { definitions: [...entries, {...win, achievement_title: "other"}] },
    { definitions: previous, registration: [h(1)] }, { definitions: previous, registration: [typeHash as ccc.Hex, h(1)] },
  ])("rejects mismatched registrations and incomplete, changed or duplicate definitions %#", async options => {
    const f = fixture(options);
    await expect(prepareQaTelegramDefinition(f.signer, yes, f.store)).rejects.toThrow();
    expect(f.signOnlyTransaction).not.toHaveBeenCalled();
  });

  it("keeps the original First Quest Win receipt valid after a third definition but rejects a cross-badge replay", async () => {
    const f = fixture();
    const first = await f.review();
    const winReceipt = await f.sign(first);
    const [published] = f.add(ccc.Transaction.fromBytes(winReceipt.transactionHex), 10n);
    f.live.delete(tools.point(published.outPoint));
    f.state({lock: stateLock, type, capacity: ccc.fixedPointFrom(5000)},
      ccc.hexFrom(AchievementDataVec.encode([...previous, telegram])));
    expect((await check(f.client, winReceipt)).status).toBe("confirmed");
    expect(readQaTelegramDefinitionReceipt(f.store)).toBeNull();
    await expect(signQaTelegramDefinition(f.signer, first as unknown as QaTelegramDefinitionPrepared, yes, f.store))
      .rejects.toThrow("fresh unsigned");
    f.store.setItem(qaTelegramDefinitionReceiptKey(), JSON.stringify(winReceipt));
    expect(() => readQaTelegramDefinitionReceipt(f.store)).toThrow("Invalid Telegram Verification receipt");
    expect(f.signOnlyTransaction).toHaveBeenCalledTimes(1);
  });

  it("blocks non-development signatures, wrong releases, changed receiver counts and unreviewed grants", async () => {
    const f = fixture({definitions: previous});
    const plan = await prepareQaTelegramDefinition(f.signer, yes, f.store);
    Object.assign(process.env, {NODE_ENV: "production"});
    const sign = () => signQaTelegramDefinition(f.signer, plan, yes, f.store);
    await expect(sign()).rejects.toThrow("development");
    Object.assign(process.env, {NODE_ENV: "development"});
    mockRelease = false;
    await expect(sign()).rejects.toThrow("development");
    mockRelease = true;
    await expect(signQaTelegramDefinition(f.signer, {...plan, preservedReceiverCount: 0}, yes, f.store)).rejects.toThrow("history");
    f.prepareTransaction.mockImplementationOnce(async tx => {
      tx.outputsData[0] = ccc.hexFrom(AchievementDataVec.encode([...previous, {...telegram, receiver_user_record_vec: win.receiver_user_record_vec}]));
      return tx;
    });
    await expect(sign()).rejects.toThrow("Wallet preparation");
    expect(f.signOnlyTransaction).not.toHaveBeenCalled();
    expect(f.transport).not.toHaveBeenCalled();
  });

  it.each(["quota", "dropped"])("keeps the existing signature if the broadcast marker fails to persist (%s)", async failure => {
    const f = fixture({definitions: previous});
    const plan = await prepareQaTelegramDefinition(f.signer, yes, f.store);
    const signed = await signQaTelegramDefinition(f.signer, plan, yes, f.store);
    const key = qaTelegramDefinitionReceiptKey();
    jest.spyOn(f.store, "setItem").mockImplementationOnce((name, raw) => {
      expect(name).toBe(key);
      expect(JSON.parse(raw)).toEqual({...signed, phase: "broadcast-attempted"});
      if (failure === "quota") throw new DOMException("Storage full", "QuotaExceededError");
    });
    const send = () => broadcastQaTelegramDefinition(f.signer, yes, f.store);
    await expect(send()).rejects.toThrow(failure === "quota" ? "Storage full" : "could not be saved");
    expect(f.transport).not.toHaveBeenCalled();
    expect(f.store.getItem(key)).toBe(JSON.stringify(signed));
    expect(readQaTelegramDefinitionReceipt(f.store)).toEqual(signed);
    await expect(send()).resolves.toEqual({...signed, phase: "broadcast-attempted"});
    await expect(send()).rejects.toThrow("unsubmitted");
    expect(f.signOnlyTransaction).toHaveBeenCalledTimes(1);
    expect(f.transport).toHaveBeenCalledTimes(1);
  });

  it("retains a signature for recovery when storage disappears while the wallet is open", async () => {
    const f = fixture({definitions: previous});
    const plan = await prepareQaTelegramDefinition(f.signer, yes, f.store);
    const sign = f.signOnlyTransaction.getMockImplementation()!;
    f.signOnlyTransaction.mockImplementationOnce(async tx => {
      jest.spyOn(f.store, "getItem").mockImplementation(() => { throw Error("unavailable"); });
      return sign(tx);
    });
    await expect(signQaTelegramDefinition(f.signer, plan, yes, f.store)).rejects.toThrow("unavailable");
    expect(readQaTelegramDefinitionReceipt(f.store)).toMatchObject({phase: "signed", transactionHash: plan.transactionHash});
    await expect(signQaTelegramDefinition(f.signer, plan, yes, f.store)).rejects.toThrow("replacement");
    await expect(broadcastQaTelegramDefinition(f.signer, yes, f.store)).rejects.toThrow("unavailable");
    expect(f.signOnlyTransaction).toHaveBeenCalledTimes(1);
    expect(f.transport).not.toHaveBeenCalled();
  });
});
