/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "http://localhost:9004"}
 */
import {ccc} from "@ckb-ccc/connector-react";
import {ConnectedTypeID, ProtocolData, TransactionRecipe, UserData} from "ssri-ckboost/types";
import publicQa from "@/config/qa/ckboost-testnet-admin-v4.json";
import {adminUsersFixture, userHash} from "./admin-users-fixtures";
import {verifyQaAchievementClaimSignature} from "../qa-achievements-claim-transactions";
import {
  prepareQaTelegram, signQaTelegramAdmin, signQaTelegramMember, submitQaTelegram, confirmQaTelegram,
  readQaTelegramReceipt,
} from "../qa-telegram-transactions";

jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: () => mockRuntime}));
jest.mock("../qa-achievements-claim-transactions", () => ({verifyQaAchievementClaimSignature: jest.fn()}));

const code = {...publicQa.current.testnet.ckboostUserType, contractSize: 1, dataHash: ccc.hashCkb("0xab")};
const mockRuntime = {
  ...publicQa, schema: "ckboost-isolated-testnet-runtime/v6",
  revisionHash: "0x0673ed0f54bb51f7f2a0d711e30206707d2d657eabb549d23618972fa00963f7",
  current: {testnet: {ckboostUserType: code}},
};
const admin = ccc.Script.from({
  codeHash: "0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb",
  hashType: "type", args: "0x1270de01d042a23bfab1dc06375138b48ea03d006900",
});
const member = ccc.Script.from({...admin, args: "0x121eed0a14e8cc8d5f81e2a82abc4e8f70bc772d4400"});
const connected = (type_id: ccc.Hex) => ConnectedTypeID.encode({type_id, connected_key: publicQa.protocol.typeHash});
const max = ((1n << 63n) - 1n).toString();
const min = (1n << 62n).toString();
const ok = () => true;
const verify = jest.mocked(verifyQaAchievementClaimSignature);

function fixture() {
  const {protocol, data} = adminUsersFixture();
  data.verification_data.telegram_personal_chat_id = 0;
  protocol.protocol_config.admin_lock_hash_vec = [admin.hash()];
  protocol.protocol_config.script_code_hashes.ckb_boost_user_type_code_hash = ccc.hexFrom(code.typeHash);
  const transactions = new Map<string, ccc.Transaction>();
  const output = (tx: ccc.Transaction, index = 0) => {
    transactions.set(tx.hash(), tx);
    return ccc.Cell.from({outPoint: {txHash: tx.hash(), index}, cellOutput: tx.outputs[index], outputData: tx.outputsData[index]});
  };
  const cell = (lock: ccc.ScriptLike, type?: ccc.ScriptLike, payload: ccc.Hex = "0x") =>
    output(ccc.Transaction.from({outputs: [{lock, type, capacity: 100_000_000_000n}], outputsData: [payload]}));
  const protocolCell = cell({
    codeHash: "0xe91b5a78463c293318331c21d372e031eb9ffad87b379fbe0563222fcdd28815",
    hashType: "type", args: connected(admin.hash()),
  }, {...publicQa.protocol.typeScript, hashType: "type"}, ccc.hexFrom(ProtocolData.encode(protocol)));
  const user = cell(member, {
    codeHash: code.typeHash, hashType: "type", args: connected("0xb79cec80984809b30f771d3367126a234e490346041170c8907da0553761d370"),
  }, ccc.hexFrom(UserData.encode(data)));
  const adminCell = cell(admin), memberCell = cell(member);
  const executable = ccc.Cell.from({
    outPoint: {txHash: code.transactionHash, index: code.index}, outputData: "0xab",
    cellOutput: {lock: admin, capacity: 100_000_000_000n, type: {...code.typeScript, hashType: "type"}},
  });
  const users = [user];
  const live = [protocolCell, adminCell, memberCell, executable];
  const header = {number: 20n, hash: userHash("8")};
  const getTipHeader = jest.fn(async () => ({number: 25n}));
  const send = jest.fn(async (tx: ccc.Transaction) => tx.hash());
  const estimate = jest.fn(async () => 1n);
  const rpc = {
    addressPrefix: "ckt", url: "https://testnet.ckbapp.dev/",
    findCellsPagedNoCache: async (key: ccc.ClientIndexerSearchKeyLike) => {
      const script = ccc.Script.from(key.script);
      if (key.scriptType === "type") return {cells: script.hash() === publicQa.protocol.typeHash ? [protocolCell] : users};
      return {cells: script.eq(admin) ? [adminCell] : [memberCell]};
    },
    getTransactionNoCache: async (hash: string) => {
      const transaction = transactions.get(hash);
      return transaction ? {transaction, status: "committed", blockHash: header.hash, blockNumber: header.number} : undefined;
    },
    getCellLiveNoCache: async (p: ccc.OutPointLike) => [...users, ...live].find(c => c.outPoint.eq(p)),
    getHeaderByNumberNoCache: async () => ({...header}),
    getTipHeader, estimateCycles: estimate, sendTransactionNoCache: send,
  };
  const client = rpc as unknown as ccc.Client;
  const wallet = (script: ccc.Script, index: number) => {
    const sign = jest.fn(async (tx: ccc.Transaction) => {
      const w = ccc.WitnessArgs.fromBytes(tx.witnesses[index]);
      w.lock = ccc.hexFrom(new Uint8Array(85).fill(index + 1));
      tx.witnesses[index] = ccc.hexFrom(w.toBytes());
      return tx;
    });
    const prepare = jest.fn(async (tx: ccc.Transaction) => tx);
    const signer = {client, getRecommendedAddressObj: async () => ({script}), prepareTransaction: prepare,
      signOnlyTransaction: sign} as unknown as ccc.Signer;
    return {signer, sign, prepare};
  };
  const a = wallet(admin, 1), b = wallet(member, 0);
  const review = (tag = min) => prepareQaTelegram(a.signer, tag, ok);
  const first = async () => signQaTelegramAdmin(a.signer, await review(), ok);
  const both = async () => signQaTelegramMember(b.signer, await first(), ok);
  return {a, b, client, review, first, both, users, user, adminCell, memberCell, live, executable,
    protocolCell, output, cell, rpc, send, estimate, getTipHeader};
}

beforeEach(() => {
  window.localStorage.clear();
  verify.mockReset().mockResolvedValue(undefined);
});

test.each([min, max])("preserves every existing field and refunds the Admin exactly for tag %s", async value => {
  const f = fixture();
  const review = await f.review(value);
  const tx = ccc.Transaction.fromBytes(review.transactionHex);
  expect(tx.outputs[0].eq(f.user.cellOutput)).toBe(true);
  expect(tx.outputs[1].eq(f.adminCell.cellOutput)).toBe(true);
  expect(tx.outputs[2].lock.eq(member)).toBe(true);
  expect(f.memberCell.cellOutput.capacity - tx.outputs[2].capacity).toBe(BigInt(review.feeShannons));
  expect(tx.outputsData.slice(1)).toEqual(["0x", "0x"]);
  const after = UserData.decode(tx.outputsData[0]);
  expect(after.verification_data.telegram_personal_chat_id).toBe(BigInt(value));
  after.verification_data.telegram_personal_chat_id = 0n;
  expect(ccc.hexFrom(UserData.encode(after))).toBe(f.user.outputData);
  const recipe = TransactionRecipe.decode(ccc.WitnessArgs.fromBytes(tx.witnesses[0]).outputType!);
  expect(ccc.hexFrom(recipe.method_path)).toBe(ccc.hexFrom(ccc.bytesFrom("CKBoostUser.update_verification_data", "utf8")));
  expect(recipe.arguments).toHaveLength(1);
  expect(f.a.sign).not.toHaveBeenCalled();
  expect(f.send).not.toHaveBeenCalled();
});

test.each(["", "0", "123", "001", "-1", "1e18", " " + min, ((1n << 62n) - 1n).toString(), (1n << 63n).toString()])(
  "rejects a raw ID or invalid pseudonym %s", async input => {
    await expect(fixture().review(input)).rejects.toThrow("tag");
  });

test("requires local v6, the Testnet endpoint, correct wallet and live reviewed executable", async () => {
  const f = fixture();
  const revision = mockRuntime.revisionHash;
  try {
    mockRuntime.revisionHash = userHash("1");
    await expect(f.review()).rejects.toThrow("v6");
  } finally { mockRuntime.revisionHash = revision; }
  f.rpc.url = "https://testnet.ckb.dev.invalid";
  await expect(f.review()).rejects.toThrow("Testnet");
  f.rpc.url = "https://testnet.ckb.dev/";
  await expect(prepareQaTelegram(f.b.signer, min, ok)).rejects.toThrow("Account 1");
  await expect(prepareQaTelegram(f.a.signer, min, () => false)).rejects.toThrow("session");
  f.executable.outputData = "0x00";
  await expect(f.review()).rejects.toThrow("executable");
});

test("rejects duplicate gp89 users, previously verified users and a tag used by another user", async () => {
  const f = fixture();
  f.users.push(f.user);
  await expect(f.review()).rejects.toThrow("exactly one");
  f.users.pop();
  const data = UserData.decode(f.user.outputData);
  data.verification_data.telegram_personal_chat_id = BigInt(min);
  const updated = ccc.hexFrom(UserData.encode(data));
  f.users.push(f.cell(admin, {...f.user.cellOutput.type!, args: connected(userHash("c"))}, updated));
  await expect(f.review()).rejects.toThrow("another wallet");
  f.users.splice(0, 2, f.cell(member, f.user.cellOutput.type, updated));
  await expect(f.review()).rejects.toThrow("already verified");
});

test("rejects a tampered refund even if the transaction hash was recomputed", async () => {
  const f = fixture(), review = await f.review();
  const tx = ccc.Transaction.fromBytes(review.transactionHex);
  tx.outputs[1].capacity -= 1n;
  tx.outputs[2].capacity += 1n;
  await expect(signQaTelegramAdmin(f.a.signer, {...review, transactionHex: ccc.hexFrom(tx.toBytes()),
    transactionHash: tx.hash()}, ok)).rejects.toThrow("refund");
  expect(f.a.sign).not.toHaveBeenCalled();
});

test("guards against signer changes to recipe or previously saved Admin witness", async () => {
  const f = fixture(), review = await f.review();
  f.a.prepare.mockImplementationOnce(async tx => { tx.witnesses[0] = tx.witnesses[1]; return tx; });
  await expect(signQaTelegramAdmin(f.a.signer, review, ok)).rejects.toThrow("preparation");
  expect(f.a.sign).not.toHaveBeenCalled();
  const first = await f.first();
  f.b.sign.mockImplementationOnce(async tx => { tx.witnesses[1] = "0x"; return tx; });
  await expect(signQaTelegramMember(f.b.signer, first, ok)).rejects.toThrow("other signature");
  expect(readQaTelegramReceipt()).toEqual(first);
});

test("verifies each signature at its own witness and refuses invalid or stale authorization", async () => {
  const f = fixture(), first = await f.first();
  expect(verify).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), admin, 1);
  verify.mockRejectedValueOnce(new Error("invalid Admin signature"));
  await expect(signQaTelegramMember(f.b.signer, first, ok)).rejects.toThrow("invalid Admin");
  expect(f.b.sign).not.toHaveBeenCalled();
  await expect(signQaTelegramMember(f.a.signer, first, ok)).rejects.toThrow("gp89");
  f.live.splice(f.live.indexOf(f.memberCell), 1);
  await expect(signQaTelegramMember(f.b.signer, first, ok)).rejects.toThrow("spent");
  expect(readQaTelegramReceipt()).toEqual(first);
});

test("preserves the receipt on a failed dry run or ambiguous send and prevents double submission", async () => {
  const f = fixture(), both = await f.both();
  expect(verify).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), member, 0);
  await expect(f.review()).rejects.toThrow("saved verification");
  f.estimate.mockRejectedValueOnce(new Error("dry run failed"));
  await expect(submitQaTelegram(f.b.signer, both, ok)).rejects.toThrow("dry run");
  expect(f.send).not.toHaveBeenCalled();
  expect(readQaTelegramReceipt()).toEqual(both);
  f.send.mockImplementationOnce(async () => {
    expect(readQaTelegramReceipt()?.phase).toBe("broadcast-attempted");
    throw new Error("transport timeout");
  });
  await expect(submitQaTelegram(f.b.signer, both, ok)).rejects.toThrow("timeout");
  await expect(submitQaTelegram(f.b.signer, both, ok)).rejects.toThrow("saved verification");
  expect(f.send).toHaveBeenCalledTimes(1);
});

test("only confirms exact canonical signed bytes after six confirmations and a current verified gp89 profile", async () => {
  const f = fixture(), both = await f.both();
  const receipt = await submitQaTelegram(f.b.signer, both, ok);
  expect(f.estimate).toHaveBeenCalledTimes(1);
  expect(f.send).toHaveBeenCalledTimes(1);
  expect((await confirmQaTelegram(f.client, receipt)).status).toBe("unknown");
  const tx = ccc.Transaction.fromBytes(receipt.transactionHex);
  const next = f.output(tx);
  f.getTipHeader.mockResolvedValueOnce({number: 24n});
  expect((await confirmQaTelegram(f.client, receipt)).status).toBe("pending");
  await expect(confirmQaTelegram(f.client, receipt)).rejects.toThrow("does not yet show");
  f.users[0] = next;
  expect((await confirmQaTelegram(f.client, receipt)).status).toBe("confirmed");
  tx.witnesses[0] = "0x";
  await expect(confirmQaTelegram(f.client, receipt)).rejects.toThrow("differs");
  expect(f.send).toHaveBeenCalledTimes(1);
});

test("rejects a substitute UserType and removal of Account 1 from the protocol", async () => {
  const x = fixture();
  x.users[0] = x.cell(member, {...x.user.cellOutput.type!, args: connected(userHash("4"))}, x.user.outputData);
  await expect(x.review()).rejects.toThrow("original UserType");
  const y = fixture();
  const protocol = ProtocolData.decode(y.protocolCell.outputData);
  protocol.protocol_config.admin_lock_hash_vec = [];
  y.protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(protocol));
  await expect(y.review()).rejects.toThrow("Admin authorization");
});

test("rejects ordinary funding with attached data and refuses a stale verification preview", async () => {
  const f = fixture();
  f.adminCell.outputData = "0x11";
  await expect(f.review()).rejects.toThrow("ordinary");
  const g = fixture(), preview = await g.review();
  g.users[0] = g.cell(member, g.user.cellOutput.type, ccc.hexFrom(UserData.encode({
    ...UserData.decode(g.user.outputData), total_points_earned: 8,
  })));
  await expect(signQaTelegramAdmin(g.a.signer, preview, ok)).rejects.toThrow(/changed|spent/);
  expect(g.a.sign).not.toHaveBeenCalled();
});

test("cannot send from another wallet or after a session change during preflight", async () => {
  const f = fixture(), both = await f.both();
  await expect(submitQaTelegram(f.a.signer, both, ok)).rejects.toThrow("gp89");
  let active = true;
  f.estimate.mockImplementationOnce(async () => { active = false; return 10n; });
  await expect(submitQaTelegram(f.b.signer, both, () => active)).rejects.toThrow("session");
  expect(f.send).not.toHaveBeenCalled();
  expect(readQaTelegramReceipt()).toEqual(both);
});

test("only one call reaches the wallet or the node even when operations overlap", async () => {
  const f = fixture(), plan = await f.review();
  const first = signQaTelegramAdmin(f.a.signer, plan, ok);
  await expect(signQaTelegramAdmin(f.a.signer, plan, ok)).rejects.toThrow("in progress");
  const both = await signQaTelegramMember(f.b.signer, await first, ok);
  const submission = submitQaTelegram(f.b.signer, both, ok);
  await expect(submitQaTelegram(f.b.signer, both, ok)).rejects.toThrow("in progress");
  await submission;
  expect(f.a.sign).toHaveBeenCalledTimes(1);
  expect(f.send).toHaveBeenCalledTimes(1);
});

test("blocks wallet interaction when there is no space to preserve the signature", async () => {
  const f = fixture(), plan = await f.review();
  const storage = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
  try {
    await expect(signQaTelegramAdmin(f.a.signer, plan, ok)).rejects.toThrow("quota");
    expect(f.a.sign).not.toHaveBeenCalled();
  } finally { storage.mockRestore(); }
});

test("the node's rejected and queued statuses are read-only and never trigger another submission", async () => {
  const f = fixture();
  const receipt = await submitQaTelegram(f.b.signer, await f.both(), ok);
  for (const [status, expected] of [["rejected", "rejected"], ["pending", "pending"], ["proposed", "pending"]]) {
    const client = {...f.rpc, getTransactionNoCache: async () => ({status})} as unknown as ccc.Client;
    expect((await confirmQaTelegram(client, receipt)).status).toBe(expected);
  }
  expect(f.send).toHaveBeenCalledTimes(1);
  expect(readQaTelegramReceipt()).toEqual(receipt);
});
