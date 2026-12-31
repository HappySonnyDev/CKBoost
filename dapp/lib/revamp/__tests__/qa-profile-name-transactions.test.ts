/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "http://localhost:9014"}
 */
import {ccc} from "@ckb-ccc/connector-react";
import {ConnectedTypeID, ProtocolData, TransactionRecipe, UserData} from "ssri-ckboost/types";
import publicQa from "@/config/qa/ckboost-testnet-admin-v4.json";
import {adminUsersFixture, userHash} from "./admin-users-fixtures";
import {verifyQaAchievementClaimSignature} from "../qa-achievements-claim-transactions";

import { createDisplayNameRecord } from "@/lib/profile/profile-data";
import {
  prepareQaName, signQaNameOperator, signQaNameAdmin, submitQaName, verifyQaNamePlan, confirmQaName,
  readQaNameReceipt, type QaNamePlan,
} from "../qa-profile-name-transactions";

jest.mock("@ckb-ccc/connector-react", () => {
  const original = jest.requireActual("@ckb-ccc/core");
  return {ccc: {...original, hashCkb: (data: string) => data === "0xab" ?
    "0x76dbd826aa15708eee36d857fde53b92eb7904bfd0e6fe0ccf6d16c263bc4382" : original.hashCkb(data)}};
});
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: () => jest.requireActual("@/config/qa/ckboost-testnet-admin-v4.json")}));
jest.mock("../qa-achievements-claim-transactions", () => ({verifyQaAchievementClaimSignature: jest.fn()}));
jest.mock("../qa-telegram", () => ({qaTelegramEnabled: () => true}));

const code = publicQa.current.testnet.ckboostUserType;

const admin = ccc.Script.from({
  codeHash: "0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb",
  hashType: "type", args: "0x1270de01d042a23bfab1dc06375138b48ea03d006900",
});
const member = ccc.Script.from({...admin, args: "0x1298a7d8efdabd15c93705384295ffc81e62b4dda800"});
const connected = (type_id: ccc.Hex) => ConnectedTypeID.encode({type_id, connected_key: publicQa.protocol.typeHash});

const ok = () => true;
const genesis = "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606";
const recipe = ccc.hexFrom(TransactionRecipe.encode({
  method_path: ccc.hexFrom(ccc.bytesFrom("CKBoostUser.update_verification_data", "utf8")),
  arguments: [{arg_type:2, data: ccc.numToBytes(0,4)}], cell_deps:null, header_deps:null,
}));

function fixture(mode: "create" | "rename" = "create") {
  const {protocol} = adminUsersFixture();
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

  const adminCell = cell(admin), memberCell = cell(member);
  const old = {
    total_points_earned: 0n, last_bonus_streak_at: 0n, last_activity_timestamp: 0n,
    submission_records: [], verification_data: {telegram_personal_chat_id: 0n, identity_verification_data: "0x"},
    profile_data: [createDisplayNameRecord("Yuqi")],
  };
  const oldBytes = ccc.hexFrom(UserData.encode(old));
  const user = output(ccc.Transaction.from({outputs: [
    ccc.CellOutput.from({lock:member,type:{codeHash:code.typeHash,hashType:"type",args:connected(userHash("9"))}},oldBytes)
  ],outputsData:[oldBytes]}));
  const executable = ccc.Cell.from({
    outPoint: {txHash: code.transactionHash, index: code.index}, outputData: "0xab",
    cellOutput: {lock: admin, capacity: 100_000_000_000n, type: {...code.typeScript, hashType: "type"}},
  });
  const users = mode === "rename" ? [user] : [];
  const live = [protocolCell, adminCell, memberCell, executable];
  const header = {number: 20n, hash: userHash("8")};
  const getTipHeader = jest.fn(async () => ({number: 25n}));
  const send = jest.fn(async (tx: ccc.Transaction) => tx.hash());
  const estimate = jest.fn(async () => 1n);
  const rpc = {
    addressPrefix: "ckt", url: "https://testnet.ckbapp.dev/",
    findCellsPaged: async () => ({cells:users}),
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
    getHeaderByNumberNoCache: async (n: number | bigint) => Number(n) === 0 ? {hash:genesis} : {...header},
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

  const first = mode === "create" ? memberCell : user;
  const input = ccc.CellInput.from({previousOutput:first.outPoint,since:0});
  const data = mode === "create" ? old : {...old, profile_data:[...old.profile_data,createDisplayNameRecord("QA Operator")],
    last_activity_timestamp:BigInt(Date.now())};
  const draft = ccc.Transaction.from({
    inputs:[input], cellDeps:[executable,protocolCell].map(c=>({outPoint:c.outPoint,depType:"code"})),
    outputs:[{lock:member,type:mode==="rename"?user.cellOutput.type:{
      codeHash:code.typeHash,hashType:"type",args:connected(ccc.hashTypeId(input,0))},capacity:0n}],
    outputsData:[ccc.hexFrom(UserData.encode(data))],
    witnesses:[ccc.WitnessArgs.from({outputType:recipe}).toBytes()],
  });
  const review = () => prepareQaName(client,mode,draft);
  const plan = async () => signQaNameOperator(b.signer,await review(),ok);
  return {a,b,client,review,plan,users,output,user,memberCell,adminCell,live,rpc,send,estimate,getTipHeader,draft,old};
}

beforeEach(()=>{
  window.localStorage.clear();
  jest.clearAllMocks();
  Object.assign(process.env,{NODE_ENV:"development"});
});
afterEach(()=>{Object.assign(process.env,{NODE_ENV:"test"});});

it.each(["create","rename"] as const)("checks both signatures, storage and refund for %s", async mode=>{
  const f=fixture(mode);
  const plan=await f.plan();
  const tx=ccc.Transaction.fromBytes(plan.transactionHex);
  expect(tx.outputs[1].eq(f.adminCell.cellOutput)).toBe(true);
  expect(f.memberCell.cellOutput.capacity-tx.outputs[2].capacity).toBe(BigInt(plan.storageShannons)+BigInt(plan.feeShannons));
  expect(tx.outputs[0].capacity).toBe(BigInt(plan.storageShannons)+(mode==="create"?0n:f.user.cellOutput.capacity));
  expect(tx.outputs[0].lock.eq(member)).toBe(true);
  if(mode==="rename") expect(tx.outputs[0].type?.eq(f.user.cellOutput.type!)).toBe(true);
  const receipt=await signQaNameAdmin(f.a.signer,plan,ok);
  expect(readQaNameReceipt(plan)).toEqual(receipt);
  expect(f.send).not.toHaveBeenCalled();
  expect(f.a.sign).toHaveBeenCalledTimes(1);
  expect(f.b.sign).toHaveBeenCalledTimes(1);
  expect(verifyQaAchievementClaimSignature).toHaveBeenCalledWith(expect.anything(),expect.anything(),admin,1);
  expect(verifyQaAchievementClaimSignature).toHaveBeenCalledWith(expect.anything(),expect.anything(),member,0);
  await expect(signQaNameAdmin(f.a.signer,plan,ok)).rejects.toThrow();
  const sent=await submitQaName(f.a.signer,receipt,ok);
  expect(f.send).toHaveBeenCalledTimes(1);
  await expect(submitQaName(f.a.signer,sent,ok)).rejects.toThrow();
  expect(f.send).toHaveBeenCalledTimes(1);
  expect((await confirmQaName(f.client,sent)).status).toBe("unknown");
  const paid=f.output(ccc.Transaction.fromBytes(sent.transactionHex));
  f.getTipHeader.mockResolvedValueOnce({number:24n});
  expect((await confirmQaName(f.client,sent)).status).toBe("pending");
  f.users.splice(0,f.users.length,paid);
  expect((await confirmQaName(f.client,sent)).status).toBe("confirmed");
});

test("rejects a mismatched account, changed wallet preparation and invalid prior signature",async()=>{
  const f=fixture();
  const plan=await f.plan();
  await expect(signQaNameAdmin(f.b.signer,plan,ok)).rejects.toThrow();
  f.a.prepare.mockImplementationOnce(async tx=>{tx.witnesses[0]="0x";return tx;});
  await expect(signQaNameAdmin(f.a.signer,plan,ok)).rejects.toThrow();
  jest.mocked(verifyQaAchievementClaimSignature).mockRejectedValueOnce(Error("wrong digest"));
  await expect(signQaNameAdmin(f.a.signer,plan,ok)).rejects.toThrow("wrong digest");
  expect(f.a.sign).not.toHaveBeenCalled();
});

test("refuses a second profile, a stale input and an unrelated network",async()=>{
  const f=fixture();
  const plan=await f.plan();
  f.users.push(f.user);
  await expect(verifyQaNamePlan(f.client,plan)).rejects.toThrow();
  f.users.pop();
  f.live.splice(f.live.indexOf(f.adminCell),1);
  await expect(verifyQaNamePlan(f.client,plan)).rejects.toThrow();
  f.rpc.url="https://mainnet.ckb.dev/";
  await expect(verifyQaNamePlan(f.client,plan)).rejects.toThrow();
  expect(f.a.sign).not.toHaveBeenCalled();
});

test("does not trust modified metadata, refund, fee, recipient or user data",async()=>{
  const f=fixture("rename");
  const plan=await f.plan();
  await expect(verifyQaNamePlan(f.client,{...plan,name:"Someone else"})).rejects.toThrow();
  const changed=(edit:(tx:ccc.Transaction)=>void):QaNamePlan=>{
    const tx=ccc.Transaction.fromBytes(plan.transactionHex);
    edit(tx);
    return {...plan,transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes())};
  };
  for (const altered of [
    changed(tx=>{tx.outputs[1].capacity-=1n;}),
    changed(tx=>{tx.outputs[2].capacity-=1n;}),
    changed(tx=>{tx.outputs[0].lock=admin;}),
    changed(tx=>{const data=UserData.decode(tx.outputsData[0]); data.total_points_earned=1n; tx.outputsData[0]=ccc.hexFrom(UserData.encode(data));}),
    changed(tx=>{const data=UserData.decode(tx.outputsData[0]); data.profile_data.shift(); tx.outputsData[0]=ccc.hexFrom(UserData.encode(data));}),
  ]) await expect(verifyQaNamePlan(f.client,altered)).rejects.toThrow();
});

test("does not retry a lost submission response and never sends without a successful dry run",async()=>{
  const f=fixture();
  const plan=await f.plan();
  const receipt=await signQaNameAdmin(f.a.signer,plan,ok);
  f.estimate.mockRejectedValueOnce(new Error("simulation failed"));
  await expect(submitQaName(f.a.signer,receipt,ok)).rejects.toThrow();
  expect(f.send).not.toHaveBeenCalled();
  f.send.mockRejectedValueOnce(Error("lost response"));
  await expect(submitQaName(f.a.signer,receipt,ok)).rejects.toThrow("lost response");
  expect(readQaNameReceipt(plan)?.phase).toBe("broadcast-attempted");
  await expect(submitQaName(f.a.signer,receipt,ok)).rejects.toThrow();
  expect(f.send).toHaveBeenCalledTimes(1);
});

test("waits while a pending spend hides the creation output before the indexer updates", async () => {
  const f = fixture();
  const receipt = await signQaNameAdmin(f.a.signer, await f.plan(), ok);
  const created = f.output(ccc.Transaction.fromBytes(receipt.transactionHex));
  f.users.push(created);
  const readLive = f.rpc.getCellLiveNoCache;
  f.rpc.getCellLiveNoCache = async point => created.outPoint.eq(point) ? undefined : readLive(point);
  await expect(confirmQaName(f.client, receipt)).resolves.toMatchObject({
    status: "pending", message: expect.stringMatching(/index/),
  });
  expect(f.send).not.toHaveBeenCalled();
});

test("the creation receipt remains verifiable only for the exact direct rename", async () => {
  const f = fixture();
  const receipt = await signQaNameAdmin(f.a.signer, await f.plan(), ok);
  const created = f.output(ccc.Transaction.fromBytes(receipt.transactionHex));
  f.users.push(created);
  expect((await confirmQaName(f.client, receipt)).status).toBe("confirmed");
  const data = UserData.decode(created.outputData);
  data.profile_data.push(ccc.hexFrom(createDisplayNameRecord("QA Operator")));
  data.last_activity_timestamp = BigInt(Date.now());
  const bytes = ccc.hexFrom(UserData.encode(data));
  const rename = ccc.Transaction.from({
    inputs: [{previousOutput: created.outPoint, since: 0}],
    outputs: [ccc.CellOutput.from({lock:member, type:created.cellOutput.type}, bytes)],
    outputsData: [bytes],
  });
  const renamed = f.output(rename);
  f.users.splice(0, 1, renamed);
  const read = f.rpc.getTransactionNoCache;
  f.rpc.getTransactionNoCache = async hash => {
    const original = await read(hash);
    if (!original || hash === created.outPoint.txHash) return original;
    return {...original, blockNumber:21n};
  };
  expect((await confirmQaName(f.client, receipt)).status).toBe("pending");
  f.getTipHeader.mockResolvedValue({number:26n});
  await expect(confirmQaName(f.client, receipt)).resolves.toMatchObject({
    status:"confirmed", message:expect.stringMatching(/Yuqi.*QA Operator/),
  });
  const unrelated = rename.clone();
  unrelated.inputs[0].previousOutput = f.memberCell.outPoint;
  f.users.splice(0, 1, f.output(unrelated));
  await expect(confirmQaName(f.client, receipt)).rejects.toThrow(/link/);
});
