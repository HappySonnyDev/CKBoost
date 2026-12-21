/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "http://localhost:9014"}
 */
import { ccc } from "@ckb-ccc/connector-react";
import { ConnectedTypeID, ProtocolData, UserData } from "ssri-ckboost/types";
import publicQa from "@/config/qa/ckboost-testnet-admin-v4.json";
import { adminUsersFixture, userHash } from "./admin-users-fixtures";
import { verifyQaAchievementClaimSignature } from "../qa-achievements-claim-transactions";

import { createDisplayNameRecord } from "@/lib/profile/profile-data";
import {
  prepareQaOnboarding,
  signQaOnboarding,
  submitQaOnboarding,
  verifyQaOnboarding,
  confirmQaOnboarding,
  type QaOnboardingPlan,
} from "../qa-onboarding-transactions";

jest.mock("@ckb-ccc/connector-react", () => {
  const original = jest.requireActual("@ckb-ccc/core");
  return {
    ccc: {
      ...original,
      hashCkb: (data: string) =>
        data === "0xab" ? "0x76dbd826aa15708eee36d857fde53b92eb7904bfd0e6fe0ccf6d16c263bc4382" : original.hashCkb(data),
    },
  };
});
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({
  getIsolatedRuntime: () => jest.requireActual("@/config/qa/ckboost-testnet-admin-v4.json"),
}));
jest.mock("../qa-achievements-claim-transactions", () => ({ verifyQaAchievementClaimSignature: jest.fn() }));
jest.mock("../qa-telegram", () => ({ qaTelegramEnabled: () => true }));

const code = publicQa.current.testnet.ckboostUserType;

const admin = ccc.Script.from({
  codeHash: "0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb",
  hashType: "type",
  args: "0x1270de01d042a23bfab1dc06375138b48ea03d006900",
});
const member = ccc.Script.from({ ...admin, args: "0x1298a7d8efdabd15c93705384295ffc81e62b4dda800" });
const connected = (type_id: ccc.Hex) => ConnectedTypeID.encode({ type_id, connected_key: publicQa.protocol.typeHash });

const ok = () => true;
const genesis = "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606";
function fixture(mode: "create" | "update" = "create", self = false) {
  const owner = self ? admin : member;
  const { protocol } = adminUsersFixture();
  protocol.protocol_config.admin_lock_hash_vec = [admin.hash()];
  protocol.protocol_config.script_code_hashes.ckb_boost_user_type_code_hash = ccc.hexFrom(code.typeHash);
  const transactions = new Map<string, ccc.Transaction>();
  const output = (tx: ccc.Transaction, index = 0) => {
    transactions.set(tx.hash(), tx);
    return ccc.Cell.from({ outPoint: { txHash: tx.hash(), index }, cellOutput: tx.outputs[index], outputData: tx.outputsData[index] });
  };
  const cell = (lock: ccc.ScriptLike, type?: ccc.ScriptLike, payload: ccc.Hex = "0x") =>
    output(ccc.Transaction.from({ outputs: [{ lock, type, capacity: 100_000_000_000n }], outputsData: [payload] }));
  const protocolCell = cell(
    {
      codeHash: "0xe91b5a78463c293318331c21d372e031eb9ffad87b379fbe0563222fcdd28815",
      hashType: "type",
      args: connected(admin.hash()),
    },
    { ...publicQa.protocol.typeScript, hashType: "type" },
    ccc.hexFrom(ProtocolData.encode(protocol))
  );

  const adminCell = cell(admin),
    memberCell = cell(member);
  const old = {
    total_points_earned: 42n,
    last_bonus_streak_at: 0n,
    last_activity_timestamp: 0n,
    submission_records: [],
    verification_data: { telegram_personal_chat_id: 0n, identity_verification_data: "0x" },
    profile_data: [createDisplayNameRecord("Yuqi")],
  };
  const oldBytes = ccc.hexFrom(UserData.encode(old));
  const user = output(
    ccc.Transaction.from({
      outputs: [
        ccc.CellOutput.from(
          { lock: owner, type: { codeHash: code.typeHash, hashType: "type", args: connected(userHash("9")) } },
          oldBytes
        ),
      ],
      outputsData: [oldBytes],
    })
  );
  const executable = ccc.Cell.from({
    outPoint: { txHash: code.transactionHash, index: code.index },
    outputData: "0xab",
    cellOutput: { lock: admin, capacity: 100_000_000_000n, type: { ...code.typeScript, hashType: "type" } },
  });
  const users = mode === "update" ? [user] : [];
  const live = [protocolCell, adminCell, memberCell, executable];
  const header = { number: 20n, hash: userHash("8") };
  const getTipHeader = jest.fn(async () => ({ number: 25n }));
  const send = jest.fn(async (tx: ccc.Transaction) => tx.hash());
  const estimate = jest.fn(async () => 1n);
  const rpc = {
    addressPrefix: "ckt",
    url: "https://testnet.ckbapp.dev/",
    findCellsPaged: async () => ({ cells: users }),
    findCellsPagedNoCache: async (key: ccc.ClientIndexerSearchKeyLike) => {
      const script = ccc.Script.from(key.script);
      if (key.scriptType === "type") return { cells: script.hash() === publicQa.protocol.typeHash ? [protocolCell] : users };
      if (key.filter?.script) return { cells: users };
      return { cells: script.eq(admin) ? [adminCell] : [memberCell] };
    },
    getTransactionNoCache: async (hash: string) => {
      const transaction = transactions.get(hash);
      return transaction ? { transaction, status: "committed", blockHash: header.hash, blockNumber: header.number } : undefined;
    },
    getCellLiveNoCache: async (p: ccc.OutPointLike) => [...users, ...live].find((c) => c.outPoint.eq(p)),
    getHeaderByNumberNoCache: async (n: number | bigint) => (Number(n) === 0 ? { hash: genesis } : { ...header }),
    getTipHeader,
    estimateCycles: estimate,
    sendTransactionNoCache: send,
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
    const signer = {
      client,
      getRecommendedAddressObj: async () => ({ script }),
      prepareTransaction: prepare,
      signOnlyTransaction: sign,
    } as unknown as ccc.Signer;
    return { signer, sign, prepare };
  };
  const a = wallet(admin, 1),
    b = wallet(owner, 0);

  const review = (avatar = "kai") => prepareQaOnboarding(b.signer, mode === "update" ? "QA Operator" : "Yuqi", avatar, ok);
  const own = async () => signQaOnboarding(b.signer, await review(), ok);
  const signed = async () => (self ? own() : signQaOnboarding(a.signer, await own(), ok));
  return {
    a,
    b,
    client,
    review,
    own,
    signed,
    users,
    output,
    user,
    memberCell,
    adminCell,
    live,
    rpc,
    send,
    estimate,
    getTipHeader,
    old,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(process.env, { NODE_ENV: "development" });
});
afterEach(() => {
  Object.assign(process.env, { NODE_ENV: "test" });
});

it.each([
  ["create", false],
  ["create", true],
  ["update", false],
  ["update", true],
] as const)("verifies %s with self-admin %s through exact six-confirmation readback", async (mode, self) => {
  const f = fixture(mode, self);
  const plan = await f.signed();
  expect(plan).toMatchObject({ phase: "signed", mode, requiresAdmin: !self, previousName: mode === "update" ? "Yuqi" : null });
  expect(f.a.sign).toHaveBeenCalledTimes(Number(!self));
  expect(f.b.sign).toHaveBeenCalledTimes(1);
  const tx = ccc.Transaction.fromBytes(plan.transactionHex);
  const ownerFunds = self ? f.adminCell : f.memberCell;
  expect(tx.outputs[0].lock.eq(ownerFunds.cellOutput.lock)).toBe(true);
  if (!self) expect(tx.outputs[1].eq(f.adminCell.cellOutput)).toBe(true);
  expect(ownerFunds.cellOutput.capacity - tx.outputs[tx.outputs.length - 1].capacity).toBe(
    BigInt(plan.storageShannons) + BigInt(plan.feeShannons)
  );
  const data = UserData.decode(tx.outputsData[0]);
  expect(data.total_points_earned).toBe(mode === "update" ? 42n : 0n);
  if (mode === "update") {
    expect(ccc.hexFrom(data.profile_data[0])).toBe(f.old.profile_data[0]);
    expect(tx.outputs[0].type?.eq(f.user.cellOutput.type!)).toBe(true);
  }
  const save = jest.fn();
  const sent = await submitQaOnboarding((self ? f.b : f.a).signer, plan, ok, save);
  expect(save).toHaveBeenCalledWith(sent);
  expect(save.mock.invocationCallOrder[0]).toBeLessThan(f.send.mock.invocationCallOrder[0]);
  expect((await confirmQaOnboarding(f.client, sent)).status).toBe("unknown");
  f.live.splice(1, 2); // consumed profile funding and administrator inputs
  f.users.length = 0;
  f.getTipHeader.mockResolvedValueOnce({ number: 24n });
  const result = f.output(tx);
  await verifyQaOnboarding(f.client, sent);
  expect((await confirmQaOnboarding(f.client, sent)).status).toBe("pending");
  expect((await confirmQaOnboarding(f.client, sent)).status).toBe("pending");
  f.users.push(result);
  expect((await confirmQaOnboarding(f.client, sent)).status).toBe("confirmed");
  await expect(submitQaOnboarding(f.a.signer, sent, ok, save)).rejects.toThrow();
  expect(f.send).toHaveBeenCalledTimes(1);
});

it("binds every review field and the owner's entire transaction before admin approval", async () => {
  const f = fixture("update");
  const plan = await f.own();
  expect(plan.phase).toBe("owner-signed");
  await verifyQaOnboarding(f.client, plan);
  for (const change of [
    { name: "fake" },
    { avatar: "ari" },
    { previousName: "fake" },
    { address: "fake" },
    { adminRefundShannons: "0" },
    { feeShannons: "1" },
    { storageShannons: "1" },
    { requiresAdmin: false },
    { mode: "create" as const },
  ]) {
    await expect(signQaOnboarding(f.a.signer, { ...plan, ...change }, ok)).rejects.toThrow();
  }
  for (const edit of [
    (tx: ccc.Transaction) => {
      tx.outputs[1].capacity--;
    },
    (tx: ccc.Transaction) => {
      tx.outputs[2].lock = admin;
    },
    (tx: ccc.Transaction) => {
      tx.outputsData[0] = ccc.hexFrom(UserData.encode({ ...UserData.decode(tx.outputsData[0]), total_points_earned: 500n }));
    },
    (tx: ccc.Transaction) => {
      tx.witnesses[0] = tx.witnesses[1];
    },
  ]) {
    const tx = ccc.Transaction.fromBytes(plan.transactionHex);
    edit(tx);
    await expect(
      verifyQaOnboarding(f.client, { ...plan, transactionHash: tx.hash(), transactionHex: ccc.hexFrom(tx.toBytes()) })
    ).rejects.toThrow();
  }
  jest.mocked(verifyQaAchievementClaimSignature).mockRejectedValueOnce(Error("wrong signature"));
  await expect(signQaOnboarding(f.a.signer, plan, ok)).rejects.toThrow("wrong signature");
  expect(f.a.sign).not.toHaveBeenCalled();
});
it("fails closed on account, network, stale profile, input or wallet preparation changes", async () => {
  const f = fixture();
  const plan = await f.review();
  await expect(signQaOnboarding(f.a.signer, plan, ok)).rejects.toThrow();
  await expect(signQaOnboarding(f.b.signer, plan, () => false)).rejects.toThrow();
  f.b.prepare.mockImplementationOnce(async (tx) => {
    tx.outputs[0].capacity++;
    return tx;
  });
  await expect(signQaOnboarding(f.b.signer, plan, ok)).rejects.toThrow();
  f.users.push(f.user);
  await expect(signQaOnboarding(f.b.signer, plan, ok)).rejects.toThrow();
  f.users.length = 0;
  f.live.splice(2, 1);
  await expect(signQaOnboarding(f.b.signer, plan, ok)).rejects.toThrow();
  f.rpc.url = "https://mainnet.ckb.dev/";
  await expect(f.review()).rejects.toThrow();
  expect(f.b.sign).not.toHaveBeenCalled();
  expect(f.a.sign).not.toHaveBeenCalled();
});
it("refuses failed dry runs and missing persistence, and only confirms a saved ambiguous attempt", async () => {
  const f = fixture();
  const signed = await f.signed();
  const save = jest.fn();
  f.estimate.mockResolvedValueOnce(0n);
  await expect(submitQaOnboarding(f.a.signer, signed, ok, save)).rejects.toThrow();
  expect(save).not.toHaveBeenCalled();
  await expect(
    submitQaOnboarding(f.a.signer, signed, ok, () => {
      throw Error("quota");
    })
  ).rejects.toThrow("quota");
  expect(f.send).not.toHaveBeenCalled();
  f.send.mockRejectedValueOnce(Error("lost"));
  await expect(submitQaOnboarding(f.a.signer, signed, ok, save)).rejects.toThrow("lost");
  const sent: QaOnboardingPlan = save.mock.calls[0][0];
  expect(sent.phase).toBe("broadcast-attempted");
  await expect(submitQaOnboarding(f.a.signer, sent, ok, save)).rejects.toThrow();
  expect(f.send).toHaveBeenCalledTimes(1);
});
it("accepts only preset IDs or a digest of a local crop", async () => {
  const f = fixture();
  for (const avatar of ["", "http://example.test/a.jpg", "data:image/png;base64,aa", "sha256:abc"]) {
    await expect(f.review(avatar)).rejects.toThrow();
  }
  const digest = "sha256:" + "a".repeat(64);
  expect((await f.review(digest)).avatar).toBe(digest);
});

it.each([true, false])("preserves the reviewed bytes through CCC EVM wallet preparation (self %s)", async (self) => {
  const f = fixture("update", self);
  const plan = await f.review();
  // Only CCC's built-in Testnet script table and the in-memory cells are used.
  const table = Object.create(ccc.ClientPublicTestnet.prototype);
  const client = {
    addressPrefix: "ckt",
    getKnownScript: ccc.ClientPublicTestnet.prototype.getKnownScript.bind(table),
    getCellDeps: ccc.Client.prototype.getCellDeps,
    findSingletonCellByType: async () => undefined,
    getCell: f.rpc.getCellLiveNoCache,
  } as unknown as ccc.Client;
  const prepareOnly = async (script: ccc.Script, p: QaOnboardingPlan) => {
    const wallet = new ccc.SignerEvmAddressReadonly(client, "0x" + script.args.slice(4, -2));
    const prepared = await wallet.prepareTransaction(ccc.Transaction.fromBytes(p.transactionHex));
    expect(ccc.hexFrom(prepared.toBytes())).toBe(p.transactionHex);
  };
  await prepareOnly(self ? admin : member, plan);
  if (!self) await prepareOnly(admin, await signQaOnboarding(f.b.signer, plan, ok));
});
