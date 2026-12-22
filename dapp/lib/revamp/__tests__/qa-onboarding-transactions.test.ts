/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "http://localhost:9014"}
 */
import { createHash, generateKeyPairSync, randomBytes, sign, webcrypto } from "node:crypto";
import { ccc } from "@ckb-ccc/connector-react";
import { ConnectedTypeID, ProtocolData, UserData } from "ssri-ckboost/types";
import publicQa from "@/config/qa/ckboost-testnet-admin-v4.json";
import { adminUsersFixture, userHash } from "./admin-users-fixtures";
import { verifyQaAchievementClaimSignature } from "../qa-achievements-claim-transactions";
import { joyIdDeps, JOY_ID_EMPTY } from "../qa-joyid";

import { createDisplayNameRecord } from "@/lib/profile/profile-data";
import {
  prepareQaOnboarding,
  prepareQaTelegramBinding,
  signQaOnboarding,
  cosignQaOnboarding,
  cosignQaTelegramBinding,
  submitQaOnboarding,
  verifyQaOnboarding,
  restoreQaOnboarding,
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
const serviceLock = ccc.Script.from({ ...admin, args: "0x12" + "56".repeat(20) + "00" });
const connected = (type_id: ccc.Hex) => ConnectedTypeID.encode({ type_id, connected_key: publicQa.protocol.typeHash });

const ok = () => true;
const genesis = "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606";
function fixture(mode: "create" | "update" = "create", self = false, memberScript = member, service?: ccc.Script) {
  const owner = self ? admin : memberScript;
  const { protocol } = adminUsersFixture();
  protocol.protocol_config.admin_lock_hash_vec = [admin.hash(), ...(service ? [service.hash()] : [])];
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
    memberCell = cell(memberScript);
  const serviceCell = service && cell(service);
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
  const live = [protocolCell, adminCell, memberCell, executable, ...(serviceCell ? [serviceCell] : [])];
  const header = { number: 20n, hash: userHash("8") };
  const getTipHeader = jest.fn(async () => ({ number: 25n }));
  const send = jest.fn(async (tx: ccc.Transaction) => tx.hash());
  const estimate = jest.fn(async () => 1n);
  const rpc = {
    findTransactionsPaged: jest.fn(async (): Promise<{transactions: {txHash: string; cells: {isInput: boolean}[]}[]}> => ({transactions: []})),
    addressPrefix: "ckt",
    url: "https://testnet.ckbapp.dev/",
    findCellsPaged: async () => ({ cells: users }),
    findCellsPagedNoCache: async (key: ccc.ClientIndexerSearchKeyLike) => {
      const script = ccc.Script.from(key.script);
      if (key.scriptType === "type") return { cells: script.hash() === publicQa.protocol.typeHash ? [protocolCell] : users };
      if (key.filter?.script) return { cells: users.filter(c => c.cellOutput.lock.eq(script)) };
      return { cells: live.filter(c => !c.cellOutput.type && c.cellOutput.lock.eq(script)) };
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
    service: service && wallet(service, 1),
    serviceCell,
    protocolCell,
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

it.each(["create", "update"] as const)("restores a JoyID %s receipt and verifies the member before admin approval", async mode => {
  if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis.crypto, "subtle", { value: webcrypto.subtle });
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const { x, y } = publicKey.export({ format: "jwk" });
  const pub = Buffer.concat([Buffer.from(x!, "base64url"), Buffer.from(y!, "base64url")]);
  const owner = ccc.Script.from({
    codeHash: "0xd23761b364210735c19c60561d213fb3beae2fd6172743719eff6920e020baac",
    hashType: "type",
    args: `0x0001${ccc.hashCkb(pub).slice(2, 42)}`,
  });
  const f = fixture(mode, false, owner);
  Object.assign(f.b.signer, {
    signType: ccc.SignerSignType.JoyId,
    getIdentity: async () => JSON.stringify({ keyType: "main_key", publicKey: pub.toString("hex") }),
  });
  f.b.sign.mockImplementationOnce(async tx => {
    const first = tx.getWitnessArgsAt(0)!;
    expect(first.lock).toBe(JOY_ID_EMPTY);
    expect(first.outputType).toBeTruthy();
    expect(tx.cellDeps.slice(-5).every((dep, i) => dep.eq(joyIdDeps()[i]))).toBe(true);
    first.lock = ccc.hexFrom(new Uint8Array(129));
    tx.setWitnessArgsAt(0, first);
    // getSignHashInfo uses the actual reviewed inputs attached by the app.
    const digest = await tx.getSignHashInfo(owner, f.client);
    const challenge = Buffer.from(digest!.message.slice(2)).toString("base64url");
    const client = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin: "https://testnet.joyid.dev", crossOrigin: false }));
    const auth = Buffer.concat([createHash("sha256").update("testnet.joyid.dev").digest(), Buffer.from([5, 0, 0, 0, 1])]);
    const payload = Buffer.concat([auth, createHash("sha256").update(client).digest()]);
    const signature = sign("sha256", payload, { key: privateKey, dsaEncoding: "ieee-p1363" });
    first.lock = ccc.hexFrom(Buffer.concat([Buffer.from([1]), pub, signature, auth, client]));
    tx.setWitnessArgsAt(0, first);
    return ccc.Transaction.fromBytes(tx.toBytes());
  });

  const preview = await f.review();
  expect(preview).toMatchObject({ mode, requiresAdmin: true, phase: "preview", previousName: mode === "update" ? "Yuqi" : null });
  const saved = await signQaOnboarding(f.b.signer, preview, ok);
  expect(saved.phase).toBe("owner-signed");
  const restored: QaOnboardingPlan = JSON.parse(JSON.stringify(saved));
  await expect(restoreQaOnboarding(f.client, restored)).resolves.toBeUndefined();
  expect(verifyQaAchievementClaimSignature).not.toHaveBeenCalled();

  const altered = ccc.Transaction.fromBytes(restored.transactionHex);
  const witness = altered.getWitnessArgsAt(0)!;
  const bytes = ccc.bytesFrom(witness.lock!);
  bytes[65] ^= 1;
  altered.setWitnessArgsAt(0, { ...witness, lock: ccc.hexFrom(bytes) });
  const forged = { ...restored, transactionHex: ccc.hexFrom(altered.toBytes()) };
  await expect(restoreQaOnboarding(f.client, forged)).rejects.toThrow(/JoyID signature/);
  await expect(signQaOnboarding(f.a.signer, forged, ok)).rejects.toThrow(/JoyID signature/);
  expect(f.a.sign).not.toHaveBeenCalled();

  const approved = await signQaOnboarding(f.a.signer, restored, ok);
  expect(approved.phase).toBe("signed");
  const finalTx = ccc.Transaction.fromBytes(approved.transactionHex);
  expect(finalTx.witnesses[0]).toBe(ccc.Transaction.fromBytes(restored.transactionHex).witnesses[0]);
  expect(finalTx.outputs[0].lock.eq(owner)).toBe(true);
  expect(UserData.decode(finalTx.outputsData[0]).total_points_earned).toBe(mode === "update" ? 42n : 0n);
  expect(verifyQaAchievementClaimSignature).toHaveBeenCalledWith(expect.anything(), expect.anything(), admin, 1);
  expect(f.b.sign).toHaveBeenCalledTimes(1);
  expect(f.a.sign).toHaveBeenCalledTimes(1);
  expect(f.send).not.toHaveBeenCalled();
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

it("recovers a remote co-signature before classifying consumed inputs and rejects a replaced member witness", async () => {
  const f = fixture("update");
  const owner = await f.own();
  const full = await signQaOnboarding(f.a.signer, owner, ok);
  const tx = ccc.Transaction.fromBytes(full.transactionHex);
  f.live.splice(1, 2);
  f.users.length = 0;
  f.output(tx);
  expect(await restoreQaOnboarding(f.client, owner)).toEqual({submitted: {...full, phase:"broadcast-attempted"}});
  await expect(verifyQaOnboarding(f.client, owner)).rejects.toThrow(/already known/);
  const w = ccc.WitnessArgs.fromBytes(tx.witnesses[0]);
  w.lock = ccc.hexFrom(new Uint8Array(85).fill(3));
  tx.witnesses[0] = ccc.hexFrom(w.toBytes());
  await expect(restoreQaOnboarding(f.client, owner)).rejects.toThrow(/differs/);
  expect(f.rpc.findTransactionsPaged).not.toHaveBeenCalled();
  expect(f.send).not.toHaveBeenCalled();
});

it("does not retire a receipt when the input is locked in the pool and still live in its block", async () => {
  const f = fixture();
  const owner = await f.own();
  const original = f.client.getCellLiveNoCache;
  jest.spyOn(f.client, "getCellLiveNoCache").mockImplementation(async (p, data, pool) =>
    pool && f.adminCell.outPoint.eq(p) ? undefined : original(p, data, pool));
  await expect(restoreQaOnboarding(f.client, owner)).rejects.toThrow(/temporarily unavailable/);
  expect(f.rpc.findTransactionsPaged).not.toHaveBeenCalled();
  expect(f.send).not.toHaveBeenCalled();
});

it("only offers recovery for a competing spend proven six blocks deep, never a pool miss or an unrelated transfer", async () => {
  const f = fixture();
  const owner = await f.own();
  f.live.splice(1, 1);
  await expect(restoreQaOnboarding(f.client, owner)).rejects.toThrow(/administrator input is temporarily unavailable/);
  const spend = ccc.Transaction.from({
    inputs:[{previousOutput:f.adminCell.outPoint, since:0}],
    outputs:[f.adminCell.cellOutput], outputsData:["0x"],
  });
  f.output(spend);
  const entry = (txHash: string) => ({txHash, cells:[{isInput:true}]});
  f.rpc.findTransactionsPaged.mockResolvedValue({transactions:[entry(f.memberCell.outPoint.txHash),entry(spend.hash())]});
  f.getTipHeader.mockResolvedValueOnce({number:24n});
  await expect(restoreQaOnboarding(f.client, owner)).rejects.toThrow(/temporarily unavailable/);
  expect(await restoreQaOnboarding(f.client, owner)).toEqual({conflict:spend.hash(),role:"QA administrator input"});
  await expect(signQaOnboarding(f.a.signer, owner, ok)).rejects.toThrow(/unavailable/);
  expect(f.a.sign).not.toHaveBeenCalled();
  expect(f.send).not.toHaveBeenCalled();
});

describe("hosted QA profile service", () => {
  const servicePath = "/api/qa/profile-signer";
  const telegramSigner = ccc.Script.from({ ...admin, args: "0x12774369f64a7d5c9c8df5ed098e6d308ddfbbf71d00" });
  const tag = "4611686018427387904";
  const originalFetch = global.fetch;
  const timeout = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");
  const response = (data: unknown, ok = true) => ({ ok, json: async () => data } as Response);
  const http = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>(async () => response({args:serviceLock.args}));

  beforeEach(() => {
    jest.replaceProperty(process, "env", {...process.env, NEXT_PUBLIC_QA_PROFILE_AUTO: "1"});
    if (!timeout) Object.defineProperty(AbortSignal, "timeout", {
      configurable:true, value: () => new AbortController().signal,
    });
    global.fetch = http;
  });
  afterEach(() => {
    global.fetch = originalFetch;
    if (!timeout) Reflect.deleteProperty(AbortSignal, "timeout");
    jest.restoreAllMocks();
  });

  it.each([
    ["create", false], ["update", false], ["create", true], ["update", true],
  ] as const)("binds Telegram on %s for an admin %s only through the dedicated service", async (mode, self) => {
    const f = fixture(mode, self, member, telegramSigner);
    http.mockResolvedValueOnce(response({args:telegramSigner.args}));
    const draft = await prepareQaTelegramBinding(f.b.signer, tag, ok);
    expect(draft).toMatchObject({
      mode, phase:"preview", requiresAdmin:true, telegramTag:tag, name:"", avatar:"", previousName:null,
      lockHash: (self ? admin : member).hash(), adminRefundShannons:String(f.serviceCell!.cellOutput.capacity),
    });
    const preview = ccc.Transaction.fromBytes(draft.transactionHex);
    const data = UserData.decode(preview.outputsData[0]);
    expect(data.verification_data.telegram_personal_chat_id).toBe(BigInt(tag));
    if (mode === "create") {
      expect(data.profile_data).toEqual([]);
      expect(data.last_activity_timestamp).toBe(0n);
      expect(BigInt(draft.storageShannons)).toBe(preview.outputs[0].capacity);
    } else {
      expect(draft.storageShannons).toBe("0");
      expect(preview.outputs[0].eq(f.user.cellOutput)).toBe(true);
      data.verification_data.telegram_personal_chat_id = 0n;
      expect(ccc.hexFrom(UserData.encode(data))).toBe(f.user.outputData);
    }
    expect(preview.outputs[1].eq(f.serviceCell!.cellOutput)).toBe(true);
    const owner = await signQaOnboarding(f.b.signer, draft, ok);
    expect(owner.phase).toBe("owner-signed");
    await expect(restoreQaOnboarding(f.client, owner)).resolves.toBeUndefined();
    await expect(cosignQaOnboarding(f.b.signer, owner, ok)).rejects.toThrow(/login proof/);
    await expect(cosignQaTelegramBinding(f.b.signer, owner, "", ok)).rejects.toThrow(/login proof/);
    expect(http).toHaveBeenCalledTimes(1);
    http.mockResolvedValueOnce(response({}, false));
    await expect(cosignQaTelegramBinding(f.b.signer, owner, "expired", ok)).rejects.toThrow(/signature is saved/);
    http.mockImplementationOnce(async (_url, request) => {
      const {plan,proof} = JSON.parse(String(request?.body));
      expect(proof).toBe("fresh-login");
      expect(plan).toEqual(owner);
      const signed = await signQaOnboarding(f.service!.signer, plan, ok);
      return response({witness:ccc.Transaction.fromBytes(signed.transactionHex).witnesses[1]});
    });
    const signed = await cosignQaTelegramBinding(f.b.signer, owner, "fresh-login", ok);
    expect(http).toHaveBeenLastCalledWith("/api/qa/telegram/sign", expect.objectContaining({
      method:"POST", mode:"same-origin", credentials:"omit", redirect:"error",
    }));
    expect(JSON.stringify(signed)).not.toContain("fresh-login");
    expect(f.b.sign).toHaveBeenCalledTimes(1);
    expect(f.service!.sign).toHaveBeenCalledTimes(1);
    const save = jest.fn();
    const sent = await submitQaOnboarding(f.b.signer, signed, ok, save);
    expect(save).toHaveBeenCalledWith(sent);
    expect(f.send).toHaveBeenCalledTimes(1);
    f.users.splice(0, f.users.length, f.output(ccc.Transaction.fromBytes(sent.transactionHex)));
    await expect(restoreQaOnboarding(f.client, owner)).resolves.toEqual({submitted:sent});
    f.getTipHeader.mockResolvedValueOnce({number:24n});
    expect((await confirmQaOnboarding(f.client, sent)).status).toBe("pending");
    expect((await confirmQaOnboarding(f.client, sent)).status).toBe("confirmed");
    http.mockResolvedValueOnce(response({args:telegramSigner.args}));
    await expect(prepareQaTelegramBinding(f.b.signer, String(BigInt(tag)+1n), ok)).rejects.toThrow(/already/);
    if (!self) http.mockResolvedValueOnce(response({args:telegramSigner.args}));
    const edit = await f.review();
    expect(UserData.decode(ccc.Transaction.fromBytes(edit.transactionHex).outputsData[0])
      .verification_data.telegram_personal_chat_id).toBe(BigInt(tag));
  });

  it("checks a real offline CKB owner signature and blocks tampering before Telegram co-signing", async () => {
    const key = new ccc.SignerCkbPrivateKey(new ccc.ClientPublicTestnet({url:"http://127.0.0.1:1", fallbacks:[]}), randomBytes(32));
    const f = fixture("update", false, (await key.getRecommendedAddressObj()).script, telegramSigner);
    f.b.prepare.mockImplementationOnce(tx => key.prepareTransaction(tx));
    f.b.sign.mockImplementationOnce(tx => key.signOnlyTransaction(tx));
    http.mockResolvedValueOnce(response({args:telegramSigner.args}));
    const preview = await prepareQaTelegramBinding(f.b.signer, "9223372036854775807", ok);
    const receipt = await signQaOnboarding(f.b.signer, preview, ok);
    const forged = ccc.Transaction.fromBytes(receipt.transactionHex);
    const witness = forged.getWitnessArgsAt(0)!;
    const bytes = ccc.bytesFrom(witness.lock!);
    bytes[0] ^= 1;
    forged.setWitnessArgsAt(0, {...witness, lock:ccc.hexFrom(bytes)});
    await expect(signQaOnboarding(f.service!.signer, {
      ...receipt, transactionHex:ccc.hexFrom(forged.toBytes()),
    }, ok)).rejects.toThrow(/CKB signature/);
    expect(f.service!.sign).not.toHaveBeenCalled();
    const signed = await signQaOnboarding(f.service!.signer, receipt, ok);
    expect(signed.phase).toBe("signed");
    expect(f.service!.sign).toHaveBeenCalledTimes(1);
    expect(f.send).not.toHaveBeenCalled();
  });

  it("fails closed on incorrect verification limits, service identity or an attempted self-verification", async () => {
    const f = fixture("update", false, member, serviceLock);
    for (const invalid of ["12345", "", "4611686018427387903", "9223372036854775808", "0000000000000000000"]) {
      await expect(prepareQaTelegramBinding(f.b.signer, invalid, ok)).rejects.toThrow(/tag/);
    }
    const ownService = fixture("create", false, telegramSigner, telegramSigner);
    await expect(prepareQaTelegramBinding(ownService.b.signer, tag, ok)).rejects.toThrow(/personal/);
    expect(http).not.toHaveBeenCalled();
    await expect(prepareQaTelegramBinding(f.b.signer, tag, ok)).rejects.toThrow(/signer/);
    const ordinary = await f.own();
    await expect(cosignQaTelegramBinding(f.b.signer, ordinary, "fake", ok)).rejects.toThrow(/proof/);
    process.env.NEXT_PUBLIC_QA_PROFILE_AUTO = "0";
    await expect(prepareQaTelegramBinding(f.b.signer, tag, ok)).rejects.toThrow(/tag/);
    expect(f.service!.sign).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
  });

  it("rejects forged review fields, injected profile edits and attempts to add a tag through normal profile signing", async () => {
    const f = fixture("update", false, member, telegramSigner);
    http.mockResolvedValueOnce(response({args:telegramSigner.args}));
    const draft = await prepareQaTelegramBinding(f.b.signer, tag, ok);
    const signed = await signQaOnboarding(f.b.signer, draft, ok);
    for (const patch of [
      {name:"name"}, {avatar:"kai"}, {previousName:"someone"}, {requiresAdmin:false},
      {telegramTag:undefined}, {telegramTag:String(BigInt(tag)+1n)}, {lockHash:admin.hash()},
    ]) await expect(signQaOnboarding(f.service!.signer, {...signed, ...patch}, ok)).rejects.toThrow();
    http.mockResolvedValueOnce(response({args:telegramSigner.args}));
    const edit = await f.own();
    const both = ccc.Transaction.fromBytes(edit.transactionHex);
    const data = UserData.decode(both.outputsData[0]);
    data.verification_data.telegram_personal_chat_id = BigInt(tag);
    both.outputsData[0] = ccc.hexFrom(UserData.encode(data));
    for (const plan of [edit, signed]) {
      await expect(signQaOnboarding(f.service!.signer, {
        ...plan, transactionHash:both.hash(), transactionHex:ccc.hexFrom(both.toBytes()),
      }, ok)).rejects.toThrow(/reviewed/);
    }
    expect(f.service!.sign).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
  });

  it.each(["create","update"] as const)("co-signs %s in the service and submits only from the member", async mode => {
    const f = fixture(mode, false, member, serviceLock);
    const owner = await f.own();
    const first = ccc.Transaction.fromBytes(owner.transactionHex);
    expect(http).toHaveBeenCalledWith(servicePath, expect.objectContaining({method:"GET", mode:"same-origin", redirect:"error"}));
    expect(first.inputs[1].previousOutput.eq(f.serviceCell!.outPoint)).toBe(true);
    expect(first.outputs[1].eq(f.serviceCell!.cellOutput)).toBe(true);
    expect(owner.phase).toBe("owner-signed");
    await expect(restoreQaOnboarding(f.client, owner)).resolves.toBeUndefined();
    expect(http).toHaveBeenCalledTimes(1);
    http.mockImplementationOnce(async (_url, request) => {
      const signed = await signQaOnboarding(f.service!.signer, JSON.parse(String(request?.body)), ok);
      return response({witness:ccc.Transaction.fromBytes(signed.transactionHex).witnesses[1]});
    });
    const full = await cosignQaOnboarding(f.b.signer, owner, ok);
    expect(http).toHaveBeenLastCalledWith(servicePath, expect.objectContaining({
      method:"POST", mode:"same-origin", credentials:"omit", redirect:"error", body:JSON.stringify(owner),
    }));
    expect(full.phase).toBe("signed");
    const final = ccc.Transaction.fromBytes(full.transactionHex);
    expect(final.hash()).toBe(first.hash());
    expect(final.witnesses[0]).toBe(first.witnesses[0]);
    expect(final.witnesses[1]).not.toBe(first.witnesses[1]);
    expect(verifyQaAchievementClaimSignature).toHaveBeenLastCalledWith(expect.anything(),expect.anything(),serviceLock,1);
    expect(f.a.sign).not.toHaveBeenCalled();
    expect(f.b.sign).toHaveBeenCalledTimes(1);
    expect(f.service!.sign).toHaveBeenCalledTimes(1);
    const save = jest.fn();
    await expect(submitQaOnboarding(f.service!.signer, full, ok, save)).rejects.toThrow();
    expect(save).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
    const sent = await submitQaOnboarding(f.b.signer, full, ok, save);
    expect(save).toHaveBeenCalledWith(sent);
    expect(f.send).toHaveBeenCalledTimes(1);
    f.users.splice(0, f.users.length, f.output(final));
    expect((await confirmQaOnboarding(f.client, sent)).status).toBe("confirmed");
    expect(http).toHaveBeenCalledTimes(2);
  });

  it("does not call the service when the editor already has admin rights", async () => {
    const f = fixture("update", true, member, serviceLock);
    const plan = await f.own();
    await submitQaOnboarding(f.b.signer, plan, ok, jest.fn());
    expect(f.b.sign).toHaveBeenCalledTimes(1);
    expect(http).not.toHaveBeenCalled();
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it.each([admin.args, serviceLock.args, "0x12"])("requires an authorized, dedicated co-signer before signing (%s)", async args => {
    const f = fixture();
    http.mockResolvedValueOnce(response({args}));
    await expect(f.review()).rejects.toThrow(/signer|authorization/i);
    expect(f.b.sign).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
  });

  it("never relays an unsigned, changed or cross-account receipt", async () => {
    const f = fixture("create", false, member, serviceLock);
    const preview = await f.review();
    const owner = await signQaOnboarding(f.b.signer, preview, ok);
    await expect(cosignQaOnboarding(f.b.signer, preview, ok)).rejects.toThrow();
    await expect(cosignQaOnboarding(f.b.signer, {...owner, name:"Different"}, ok)).rejects.toThrow();
    await expect(cosignQaOnboarding(f.a.signer, owner, ok)).rejects.toThrow();
    await expect(cosignQaOnboarding(f.b.signer, owner, () => false)).rejects.toThrow();
    await expect(signQaOnboarding(f.a.signer, owner, ok)).rejects.toThrow();
    jest.mocked(verifyQaAchievementClaimSignature).mockRejectedValueOnce(Error("wrong member signature"));
    await expect(signQaOnboarding(f.service!.signer, owner, ok)).rejects.toThrow("wrong member signature");
    expect(f.service!.sign).not.toHaveBeenCalled();
    expect(f.a.sign).not.toHaveBeenCalled();
    expect(http).toHaveBeenCalledTimes(1);
    expect(f.send).not.toHaveBeenCalled();
  });

  it("preserves the member signature through failed requests, invalid witnesses and a wallet switch", async () => {
    const f = fixture("update", false, member, serviceLock);
    const owner = await f.own();
    const snapshot = {...owner};
    const full = await signQaOnboarding(f.service!.signer, owner, ok);
    const witness = ccc.Transaction.fromBytes(full.transactionHex).witnesses[1];
    const retry = () => cosignQaOnboarding(f.b.signer, owner, ok);
    http.mockRejectedValueOnce(Error("timeout"));
    await expect(retry()).rejects.toThrow(/signature is saved/);
    http.mockResolvedValueOnce(response({}, false));
    await expect(retry()).rejects.toThrow(/signature is saved/);
    http.mockResolvedValueOnce(response({witness:"0x00"}));
    await expect(retry()).rejects.toThrow(/witness/i);
    http.mockResolvedValueOnce(response({witness:ccc.Transaction.fromBytes(owner.transactionHex).witnesses[1]}));
    await expect(retry()).rejects.toThrow(/witness/i);
    http.mockImplementationOnce(async () => {
      jest.mocked(verifyQaAchievementClaimSignature).mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(Error("wrong service signature"));
      return response({witness});
    });
    await expect(retry()).rejects.toThrow("wrong service signature");
    let active = true;
    http.mockImplementationOnce(async () => {active = false; return response({witness});});
    await expect(cosignQaOnboarding(f.b.signer, owner, () => active)).rejects.toThrow(/wallet/i);
    http.mockResolvedValueOnce(response({witness}));
    await expect(retry()).resolves.toEqual(full);
    expect(owner).toEqual(snapshot);
    expect(f.b.sign).toHaveBeenCalledTimes(1);
    expect(f.send).not.toHaveBeenCalled();
  });

  it("keeps a legacy receipt under its original lock until a confirmed protocol replacement", async () => {
    process.env.NEXT_PUBLIC_QA_PROFILE_AUTO = "0";
    const f = fixture();
    const owner = await f.own();
    process.env.NEXT_PUBLIC_QA_PROFILE_AUTO = "1";
    await expect(restoreQaOnboarding(f.client, owner)).rejects.toThrow(/previous QA/);
    await expect(cosignQaOnboarding(f.b.signer, owner, ok)).rejects.toThrow(/previous QA/);
    f.live.splice(f.live.indexOf(f.protocolCell), 1);
    const upgrade = ccc.Transaction.from({
      inputs:[{previousOutput:f.protocolCell.outPoint, since:0}],
      outputs:[f.protocolCell.cellOutput], outputsData:[f.protocolCell.outputData],
    });
    f.output(upgrade);
    f.rpc.findTransactionsPaged.mockResolvedValue({transactions:[{txHash:upgrade.hash(), cells:[{isInput:true}]}]});
    await expect(restoreQaOnboarding(f.client, owner)).resolves.toEqual({conflict:upgrade.hash(),role:"QA protocol reference"});
    expect(http).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
  });
});

describe("QA preview reads", () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("allows healthy sequential Testnet rounds to finish beyond the old shared 45s deadline", async () => {
    jest.useFakeTimers();
    const f = fixture();
    const delay = () => new Promise(resolve => setTimeout(resolve, 10_000));
    const rpc = { ...f.rpc };
    f.rpc.findCellsPagedNoCache = async key => { await delay(); return rpc.findCellsPagedNoCache(key); };
    f.rpc.getCellLiveNoCache = async point => { await delay(); return rpc.getCellLiveNoCache(point); };
    f.rpc.getTransactionNoCache = async hash => { await delay(); return rpc.getTransactionNoCache(hash); };
    f.rpc.getHeaderByNumberNoCache = async n => { await delay(); return rpc.getHeaderByNumberNoCache(n); };
    const review = expect(f.review()).resolves.toMatchObject({ name: "Yuqi", phase: "preview" });
    await jest.advanceTimersByTimeAsync(51_000);
    await review;
    expect(f.b.sign).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
  });

  it("rebuilds the whole preview on one bounded backup after a late transport abort, keeping the wallet client", async () => {
    const f = fixture("update");
    const alternate = {
      ...f.rpc, url: "https://testnet.ckb.dev/",
      findCellsPagedNoCache: jest.fn(f.rpc.findCellsPagedNoCache),
      getHeaderByNumberNoCache: jest.fn(f.rpc.getHeaderByNumberNoCache),
    };
    const backup = jest.spyOn(ccc, "ClientPublicTestnet").mockImplementation(() => alternate as unknown as ccc.ClientPublicTestnet);
    jest.spyOn(f.rpc, "getHeaderByNumberNoCache").mockRejectedValueOnce(new DOMException("Aborted", "AbortError"));
    const account = jest.spyOn(f.b.signer, "getRecommendedAddressObj");
    await expect(f.review()).resolves.toMatchObject({ phase: "preview", mode: "update" });
    expect(backup).toHaveBeenCalledTimes(1);
    expect(backup).toHaveBeenCalledWith({ url: alternate.url, fallbacks: [], timeout: 12_000 });
    expect(alternate.findCellsPagedNoCache.mock.calls[0][0].scriptType).toBe("type");
    expect(alternate.getHeaderByNumberNoCache).toHaveBeenCalledWith(0);
    expect(account).toHaveBeenCalledTimes(2);
    expect(f.b.signer.client).toBe(f.client);
    expect(f.b.sign).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
  });

  it("stops after the second failed read, with a specific pre-signature error", async () => {
    const f = fixture();
    jest.spyOn(f.rpc, "findCellsPagedNoCache").mockRejectedValue(new TypeError("Failed to fetch"));
    const backup = jest.spyOn(ccc, "ClientPublicTestnet").mockImplementation(() =>
      ({ ...f.rpc, url: "https://testnet.ckb.dev/" }) as unknown as ccc.ClientPublicTestnet);
    await expect(f.review()).rejects.toThrow(/Testnet profile check.*No signature was requested/);
    expect(backup).toHaveBeenCalledTimes(1);
    expect(f.b.sign).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
  });

  it("never retries a stalled wallet or switches RPCs on invalid data", async () => {
    jest.useFakeTimers();
    const f = fixture();
    const backup = jest.spyOn(ccc, "ClientPublicTestnet").mockImplementation(() => { throw Error("Unexpected backup"); });
    const account = jest.spyOn(f.b.signer, "getRecommendedAddressObj").mockImplementationOnce(() => new Promise(() => {}));
    const review = expect(f.review()).rejects.toThrow(/wallet did not return.*No signature was requested/);
    await jest.advanceTimersByTimeAsync(15_000);
    await review;
    expect(account).toHaveBeenCalledTimes(1);
    jest.spyOn(f.rpc, "getHeaderByNumberNoCache").mockResolvedValueOnce({ hash: userHash("4") });
    await expect(f.review()).rejects.toThrow("The QA chain or UserType changed.");
    expect(backup).not.toHaveBeenCalled();
    expect(f.b.sign).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
  });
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
