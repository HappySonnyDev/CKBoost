import {ccc} from "@ckb-ccc/connector-react";
import {encodeClaimablePoolData} from "ckb-claimable-pool-lock";
import {AchievementDataVec, ConnectedTypeID, ProtocolData, UserData} from "ssri-ckboost/types";
import {h, rewardQaFixture} from "./reward-qa.fixture";
import {assertQaFirstWinEligibility, readQaFirstWinEligibility, verifyQaFirstWinBadge} from "../qa-first-win-eligibility";
import {readQaFirstSubmissionEligibility} from "../qa-achievements-reader";
import {qaFirstSubmissionEligibility, QA_ACHIEVEMENTS_OWNER, QA_ACHIEVEMENTS_PROTOCOL} from "../qa-achievements-model";
import {QA_D05_WIN_ADDRESS, QA_D05_WIN_LOCK, QA_FIRST_WIN_ADDRESS, QA_FIRST_WIN_LOCK} from "../qa-achievements-pins";
import type {ProfileReadScope} from "../profile-model";
import type {ProfileBadgeResult} from "../profile-badges";

jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
let mockRuntime: unknown;
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: () => mockRuntime}));
jest.mock("@/lib/ckb/protocol-cells", () => ({fetchProtocolCell: jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells", () => ({fetchCampaignByTypeId: jest.fn()}));
jest.mock("@/lib/pending-transactions", () => ({registerPendingTransaction: jest.fn()}));
jest.mock("../qa-achievements-reader", () => ({readQaFirstSubmissionEligibility: jest.fn()}));

// Testnet R54, block 23424130. Public approval with the operator signature
// removed. Only the canonical approve_completion recipe witness is retained.
const approval = (
  "0x2a0900000c000000290800001d0800001c000000200000004c01000050010000d8010000d2030000000000000800000055d9616be2b3" +
  "8a4b120a3463cd0c7e312279a0daa58a1d457548f899cd24741c01000000005b0cb77c856420c24ba84070b9b0baeed5d63a23148c0dc0" +
  "652e09155de03c880000000000d006b31cfd6a5360f607ac067590a88b10847ecea84ccde11788493b7eeb3e3f000000000096194f05b7" +
  "c341fbe0d865129f8f3a2f50c62981afd9fac698d58237d710d6c000000000004f2a52c1a83b956c8bfa04b5216fb2b70831547f68ad6f" +
  "9e3d929c8d36e380cd02000000004f2a52c1a83b956c8bfa04b5216fb2b70831547f68ad6f9e3d929c8d36e380cd0000000000f8de3bb4" +
  "7d055cdf460d93a2a6e1b05f7432f9777c8c474abf4eec1d4aee5d370000000001ec18bf0d857c981c3d1f4e17999b9b90c484b303378e" +
  "94de1a57b0872f5d4602000000000000000000030000000000000000000000db088a6c85dd711795c9512a02683d78ecf3cd370b658af1" +
  "a70d12d616a6e5ef000000000000000000000000ee6f14ae4cc2d4835fec9c0f4eaba6bc1836d56fcf10ffe1b0a5b333a363e1ac000000" +
  "000000000000000000ee6f14ae4cc2d4835fec9c0f4eaba6bc1836d56fcf10ffe1b0a5b333a363e1ac01000000fa010000100000002a01" +
  "0000970100001a01000010000000180000009900000000fd4e7f1b00000081000000100000003000000031000000e91b5a78463c293318" +
  "331c21d372e031eb9ffad87b379fbe0563222fcdd28815014c0000004c0000000c0000002c000000fe1b4fb7a8166ec88a374f8ce32ee8" +
  "41251d993e294c1769b8742f29162923354eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034810000001000" +
  "000030000000310000009004d12f500e558df19c14e08907e014dbfc50ae249500bb5c389f883a1487d2014c0000004c0000000c000000" +
  "2c000000168986c48725dedba0318f36b507369cabd99b366c55c1d41d48e57ef1e1ec3e4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116" +
  "484e9b478b0a104a872316e0346d00000010000000180000006d00000000adb6b60d00000055000000100000003000000031000000458c" +
  "acb13a3c40e6d046468e7fe3f5c2c93f0581062e269dc9ffec4858346cb60120000000fe1b4fb7a8166ec88a374f8ce32ee841251d993e" +
  "294c1769b8742f2916292335630000001000000018000000630000000239293e6c0000004b000000100000003000000031000000f329ef" +
  "fd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb01160000001298a7d8efdabd15c93705384295ffc81e62b4dda8" +
  "004b04000010000000cf03000047040000bb030000bb0300003000000050000000540000005c000000640000006c000000880000002402" +
  "000025020000b3030000b7030000fe1b4fb7a8166ec88a374f8ce32ee841251d993e294c1769b8742f291629233500000000d1ae246b00" +
  "00000094ae246b0000000014e92d6b000000001c00000008000000100000005141206163636f756e7473206f6e6c799c01000028000000" +
  "540000008b00000039010000750100007a01000082010000970100009801000028000000434b426f6f737420514120c2b7204430352066" +
  "756e64696e672073686f727466616c6c2031323138330000005265766965772074776f20726573706f6e7365732077697468206e6f2075" +
  "7066726f6e74207265776172642066756e64696e67aa000000496e646570656e64656e74205141206f6e6c792e20526576696577207468" +
  "652073686f727466616c6c2c20746f7020757020616e6420636865636b2072656d61696e696e67207265776172647320617420636c6f73" +
  "7572652e0a3c212d2d636b626f6f73742d63616d706169676e2d73657474696e67733a76313a25374225323274696d655a6f6e65253232" +
  "253341253232417369612532465368616e676861692532322537442d2d3e3c000000140000002400000034000000380000000000000000" +
  "00000000000000000000000000000000000000000000000000000004000000040000000100000000d1ae246b0000000015000000080000" +
  "0009000000456475636174696f6e0100000000008e0100000800000086010000280000002c000000dd00000021010000650100006d0100" +
  "006e010000720100008201000001000000b10000001c0000003800000070000000a8000000ac000000ad00000018000000436865636b20" +
  "746865207265776172642062616c616e6365340000005375626d697420612073686f727420746578742064657363726962696e67207468" +
  "6520646973706c61796564207265776172642e340000005375626d697420612073686f727420746578742064657363726962696e672074" +
  "686520646973706c61796564207265776172642e00000000011e00000044000000080000003c0000001400000024000000340000003800" +
  "00000000000000000000000000000000000000c817a8040000000000000000000000040000000400000002000000d6ea96930252bb6b8d" +
  "f227848fae5a243812d18fcaa2bd182e2f580effb54e171ebb0f39fe72115ae97077300f5d03d71b11661fcd11cf62cfc0189df0ebb3d6" +
  "14e92d6b000000000004000000000000000000000000000000000000000200000002000000020000007400000000902f50090000000000" +
  "00000000000002000000a8f9f2571e2e5880225907b2ea1b03a2a74d062f10c3922f768d6a2c92ee6f3800c817a8040000000000000000" +
  "0000003cbd9e0faea4ee297be2cf5290196ca2526fd9eeea812cd495246d757bb3cb5e00c817a804000000000000000000000000000000" +
  "0101000014000000180000001c00000020000000000000000000000000000000dd000000dd000000100000001000000010000000c90000" +
  "00c9000000140000003a000000c9000000c900000022000000434b426f6f737443616d706169676e2e617070726f76655f636f6d706c65" +
  "74696f6e8f00000010000000250000003a000000150000000c0000000d000000020400000000000000150000000c0000000d0000000004" +
  "00000001000000550000000c0000000d000000004400000002000000d6ea96930252bb6b8df227848fae5a243812d18fcaa2bd182e2f58" +
  "0effb54e171ebb0f39fe72115ae97077300f5d03d71b11661fcd11cf62cfc0189df0ebb3d6"
) as ccc.Hex;
const publicationTxHash = "0x8a4dae59d903504e4fd3cb85bdcda9f93d778fb54d3f458c72834573e4b3eee3";
const blockHash = "0xc1280ac93272acfc6296fa695561b92db14a8cf16e0408e770b63a7ef3cbb9c4";
const blockNumber = 23_424_130n, timestamp = 1_797_569_336_669n;
const campaignTypeId = "0x168986c48725dedba0318f36b507369cabd99b366c55c1d41d48e57ef1e1ec3e";
const userTypeId = "0x1ebb0f39fe72115ae97077300f5d03d71b11661fcd11cf62cfc0189df0ebb3d6";
const connected = (type_id: ccc.Hex) => ccc.hexFrom(ConnectedTypeID.encode({type_id, connected_key:QA_ACHIEVEMENTS_PROTOCOL}));

function fixture() {
  const f = rewardQaFixture();
  const {client, protocolCell, runtime, lives, point} = f;
  mockRuntime = runtime;
  const transaction = ccc.Transaction.fromBytes(approval);
  expect(transaction.hash()).toBe(publicationTxHash);
  const campaign = ccc.Cell.from({outPoint:{txHash:publicationTxHash,index:0},
    cellOutput:transaction.outputs[0].clone(), outputData:transaction.outputsData[0]});
  const protocol = f.snapshot.protocolData;
  protocol.campaigns_approved = [campaignTypeId];
  protocol.protocol_config.admin_lock_hash_vec = [QA_ACHIEVEMENTS_OWNER];
  protocol.protocol_config.script_code_hashes.ckb_boost_achievement_type_code_hash =
    ccc.hexFrom(runtime.current.testnet.ckboostAchievementType!.typeHash);
  protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(protocol));
  const lock = ccc.Script.from({codeHash:"0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb",
    hashType:"type", args:"0x1235411d04b68b64ef6ab702c0e2bafaa24ba191d000"});
  const user = ccc.Cell.from({outPoint:{txHash:h(40), index:0}, cellOutput:{capacity:100_000_000_000n, lock, type:{
    codeHash:runtime.current.testnet.ckboostUserType!.typeHash, hashType:"type", args:connected(userTypeId),
  }}, outputData:ccc.hexFrom(UserData.encode({
    verification_data:{telegram_personal_chat_id:0, identity_verification_data:"0x"},
    total_points_earned:0, last_activity_timestamp:1_797_568_444_595, profile_data:[], last_bonus_streak_at:0,
    submission_records:[{campaign_type_id:campaignTypeId, quest_id:1, submission_timestamp:1_797_568_444_595,
      submission_content:"Quest 1 offers 200 tCKB for an approved response."}],
  }))});
  const scope: ProfileReadScope = {client, protocolCell, protocol:ProtocolData.decode(protocolCell.outputData),
    protocolHash:QA_ACHIEVEMENTS_PROTOCOL, walletLock:lock, lockHash:lock.hash(), network:"testnet",
    address:ccc.Address.fromScript(lock, client).toString()};
  expect(scope.address).toBe(QA_D05_WIN_ADDRESS);
  expect(scope.lockHash).toBe(QA_D05_WIN_LOCK);
  // No live pool. Both payouts can be spent before a badge claim.
  for (const cell of [user, campaign]) lives.set(point(cell.outPoint), cell);
  const users = [user], campaigns = [campaign];
  const header = {number:blockNumber, hash:blockHash, timestamp};
  const tip = {number:blockNumber + 5n};
  const publication = {status:"committed", blockHash, blockNumber, transaction};
  const readTx = jest.fn(async() => publication);
  Object.assign(client, {
    url:"https://testnet.ckb.dev", getTransactionNoCache:readTx,
    getHeaderByNumberNoCache:jest.fn(async()=>header), getTipHeader:jest.fn(async()=>tip),
    findCellsPagedNoCache:jest.fn(async ({script}:{script:ccc.Script}) => ({
      cells:script.eq(user.cellOutput.type!) ? users : campaigns,
    })),
  });
  return {scope, user, users, client, header, publication, tip, campaign, campaigns, readTx, f,
    read:(guard?:()=>boolean) => readQaFirstWinEligibility(scope,user,guard)};
}

describe("isolated D05 First Quest Win", () => {
  it("uses the original public approval and both allocations, even when the pool has been spent", async () => {
    const {read, user, client, f} = fixture();
    const value = await read();
    expect(value).toEqual({eligible:true, earnedAt:Number(timestamp), campaignTypeId, publicationTxHash,
      stateTypeHash:"0x69a6874fca96519168ec80be9a80105f5aa8a7434c76dea1669d300feeac7109", userTypeId, lockHash:QA_D05_WIN_LOCK});
    expect(client.getTransactionNoCache).toHaveBeenCalledWith(publicationTxHash);
    expect(client.getHeaderByNumberNoCache).toHaveBeenCalledWith(blockNumber);
    expect(() => assertQaFirstWinEligibility(value,user)).not.toThrow();
    for (const changed of [{eligible:false},{earnedAt:Number(timestamp) + 1},{userTypeId:h(1)},{lockHash:QA_FIRST_WIN_LOCK},
      {stateTypeHash:h(1)},{publicationTxHash:h(1)},{campaignTypeId:h(1)}] as const) {
      expect(() => assertQaFirstWinEligibility({...value,...changed},user)).toThrow();
    }
    expect(f.rawSend).not.toHaveBeenCalled();
    expect(f.signOnly).not.toHaveBeenCalled();
  });

  it("rejects foreign scopes, stale requests and mismatched contributors", async () => {
    const {read, scope, user, readTx, f} = fixture();
    scope.network = "mainnet";
    await expect(read()).rejects.toThrow(/isolated QA/);
    scope.network = "testnet";
    user.cellOutput.type!.args = connected(h(123));
    await expect(read()).rejects.toThrow(/User and wallet/);
    user.cellOutput.type!.args = connected(userTypeId);
    user.cellOutput.lock = f.actor;
    await expect(read()).rejects.toThrow(/User and wallet/);
    user.cellOutput.lock = scope.walletLock;
    expect(readTx).not.toHaveBeenCalled();
    await expect(read(() => readTx.mock.calls.length === 0)).rejects.toThrow(/no longer current/);
  });

  it("requires the unique D05 submission, indexed User, campaign and live source cells", async () => {
    const {read, scope, user, users, campaign, campaigns, f} = fixture();
    users.push(user);
    await expect(read()).rejects.toThrow(/ambiguous/);
    users.pop();
    campaigns.push(campaign);
    await expect(read()).rejects.toThrow(/ambiguous/);
    campaigns.pop();
    const original = user.outputData, data = UserData.decode(original);
    const record = data.submission_records[0];
    for (const records of [[],[record,record],[{...record,quest_id:2}],[{...record,submission_timestamp:timestamp+1n}]]) {
      user.outputData = ccc.hexFrom(UserData.encode({...data,submission_records:records}));
      await expect(read()).rejects.toThrow(/submission/);
    }
    user.outputData = original;
    for (const cell of [user, campaign, scope.protocolCell]) {
      f.lives.delete(f.point(cell.outPoint));
      await expect(read()).rejects.toThrow(/no longer live/);
      f.lives.set(f.point(cell.outPoint), cell);
    }
    campaign.outPoint.txHash = h(9);
    await expect(read()).rejects.toThrow(/approval output/);
  });

  it("requires the exact committed block, timestamp, transaction, six confirmations and an unambiguous recipe", async () => {
    const {read, publication, header, tip} = fixture();
    publication.status = "pending";
    await expect(read()).rejects.toThrow(/six canonical/);
    publication.status = "committed";
    header.hash = h(9);
    await expect(read()).rejects.toThrow(/six canonical/);
    header.hash = blockHash;
    header.timestamp++;
    await expect(read()).rejects.toThrow(/six canonical/);
    header.timestamp--;
    tip.number--;
    await expect(read()).rejects.toThrow(/six canonical/);
    tip.number++;
    const tx = publication.transaction;
    for (const index of [0, 1, 2]) {
      tx.witnesses[index] = tx.witnesses[3];
      expect(tx.hash()).toBe(publicationTxHash);
      await expect(read()).rejects.toThrow(/recipe/);
      tx.witnesses[index] = "0x";
    }
    tx.witnesses[3] = ccc.hexFrom(ccc.WitnessArgs.from({outputType:h(1)}).toBytes());
    await expect(read()).rejects.toThrow(/recipe/);
    tx.outputs[1].capacity--;
    await expect(read()).rejects.toThrow(/approval output/);
  });

  it("checks the exact recipients and amounts independently of the reported transaction hash", async () => {
    const {read, publication, scope} = fixture();
    const tx = publication.transaction;
    jest.spyOn(tx, "hash").mockReturnValue(publicationTxHash);
    const original = tx.outputsData[1];
    const first = {claimantLockHash:QA_FIRST_WIN_LOCK, amount:20_000_000_000n};
    const second = {claimantLockHash:QA_D05_WIN_LOCK, amount:first.amount};
    for (const entries of [[first, first], [second, first], [{...first,amount:first.amount-1n},{...second,amount:second.amount+1n}]]) {
      tx.outputsData[1] = encodeClaimablePoolData(entries);
      await expect(read()).rejects.toThrow(/both original allocations/);
    }
    tx.outputsData[1] = original;
    scope.protocol.campaigns_approved.push(campaignTypeId);
    scope.protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(scope.protocol));
    await expect(read()).rejects.toThrow(/accepted contributors/);
  });

  it.each([false, true])("shows the reviewed badge only for the matching current registry (claimed=%s)", async claimed => {
    const {scope, user, client, f} = fixture();
    const type = ccc.Script.from({codeHash:scope.protocol.protocol_config.script_code_hashes.ckb_boost_achievement_type_code_hash,
      hashType:"type", args:connected("0x53cc7286f311fb5f4ad7b100309286411acdf765879cc8db40a365058f0741cb")});
    const titles = ["First Submission", "First Quest Win", "Telegram Verification"];
    const granted = Number(timestamp) + 60_000;
    const definitionCell = ccc.Cell.from({outPoint:{txHash:h(73),index:0},
      cellOutput:{capacity:ccc.fixedPointFrom(1000), lock:scope.protocolCell.cellOutput.lock, type},
      outputData:ccc.hexFrom(AchievementDataVec.encode(titles.map((title,i) => ({
        achievement_title:title, achievement_metadata:"", receiver_user_record_vec:i === 1 && claimed ?
          [{receiver_user_type_hash:user.cellOutput.type!.hash(), granted_at:granted}] : [],
      }))))});
    f.lives.set(f.point(definitionCell.outPoint), definitionCell);
    scope.protocol.protocol_config.achievement_type_hashes = [type.hash()];
    scope.protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(scope.protocol));
    const proof = jest.mocked(readQaFirstSubmissionEligibility);
    proof.mockReset().mockResolvedValue({scope, definitionCell, userCell:user,
      eligibility:qaFirstSubmissionEligibility(scope,definitionCell,user)});
    const classes = ["first-submission","first-quest-win","telegram-verification"] as const;
    const source: ProfileBadgeResult = {definitionsStatus:"ready", eligibilityUnavailableReason:"Not verified",
      badges:titles.map((title,i) => ({id:`${type.hash()}:${i}`, title, classification:classes[i], metadataNeventId:"",
        description:null, image:{kind:"none"}, claimed:i === 1 && claimed, claimedAt:i === 1 && claimed ? granted : null,
        claimable:i === 1 && claimed ? false : null}))};
    const target = {address:scope.address,lockHash:scope.lockHash};
    const verify = () => verifyQaFirstWinBadge(source, client, scope.protocolCell, target, new AbortController().signal);
    target.address = QA_FIRST_WIN_ADDRESS;
    await expect(verify()).resolves.toBe(source);
    expect(proof).not.toHaveBeenCalled();
    target.address = scope.address;
    const result = await verify();
    expect(result.badges[1]).toMatchObject({claimed,claimable:!claimed,earnedAt:Number(timestamp)});
    expect(result.badges[0]).toBe(source.badges[0]);
    expect(result.badges[2]).toBe(source.badges[2]);
    f.lives.delete(f.point(definitionCell.outPoint));
    await expect(verify()).resolves.toBe(source);
  });
});
