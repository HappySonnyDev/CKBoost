import { ccc } from "@ckb-ccc/connector-react";
import { ConnectedTypeID, ProtocolData, TippingData } from "ssri-ckboost/types";
import qa from "@/config/qa/ckboost-testnet-admin-v4.json";
import { COMMUNITY_RELEASE } from "@/lib/ckb/community-release-pins.mjs";
import { encodeAdminRegistry } from "../admin-registry-model";
import { readProtocolTipHistory } from "../admin-tipping-model";
import { makeProfileReadScope } from "../profile-model";
import { adminUsersFixture, userHash as h } from "./admin-users-fixtures";

jest.mock("@ckb-ccc/connector-react", () => ({ ccc: jest.requireActual("@ckb-ccc/core") }));
jest.mock("@/lib/services/udt-registry", () => ({ udtRegistry: {} }));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({ getIsolatedRuntime: () => mockRuntime }));

const oldCode = qa.current.testnet.ckboostTippingType;
const newCode = { ...oldCode, transactionHash: h("d"), dataHash: COMMUNITY_RELEASE.codes.ckboostTippingType.dataHash };
const mockRuntime = { ...qa, current: { testnet: { ckboostTippingType: newCode } } };

function fixture(options: {
  thresholds?: string[];
  status?: string;
  endorsements?: number;
  protocol?: ccc.Hex;
  lockMismatch?: boolean;
  malformed?: boolean;
  duplicate?: boolean;
  revisedBeforeGrant?: boolean;
  codeHash?: string;
  extraDeps?: ccc.CellDepLike[];
} = {}) {
  const { protocol, client, address, lock, targetLock, protocolCell } = adminUsersFixture();
  protocol.protocol_config.script_code_hashes.ckb_boost_tipping_type_code_hash = oldCode.typeHash as ccc.Hex;
  // Today's policy would only require one endorsement.
  const scope = makeProfileReadScope(client, ccc.Cell.from({
    outPoint: protocolCell.outPoint,
    cellOutput: { ...protocolCell.cellOutput, type: { ...qa.protocol.typeScript, hashType: "type" } },
    outputData: ccc.hexFrom(ProtocolData.encode(protocol)),
  }), address, "testnet");
  const registryType = ccc.Script.from({ ...qa.adminRegistry.typeScript, hashType: "type" });
  const registryData = (revision: string, thresholdsShannons: string[]) => encodeAdminRegistry({
    schema: "ckboost-admin-registry/v1", revision, protocolTypeHash: options.protocol ?? scope.protocolHash,
    tipping: { expirationSeconds: "0", approverLockHashes: [], thresholdsShannons },
    attestations: [], periods: [],
  });
  const registry = ccc.Transaction.from({
    outputs: [
      { lock },
      { type: registryType, lock: options.lockMismatch ? lock : registryType },
    ],
    outputsData: ["0x", options.malformed ? "0xab" : registryData("5", options.thresholds ?? ["10", "20", "21"])],
  });
  const revision = ccc.Transaction.from({
    inputs: [{ previousOutput: { txHash: registry.hash(), index: 1 } }],
    outputs: [registry.outputs[1]], outputsData: [registryData("6", ["15"])],
  });
  const registryDep = { outPoint: { txHash: registry.hash(), index: 1 }, depType: "code" as const };
  const lookup = jest.fn().mockImplementation(async hash => hash === revision.hash()
    ? { transaction: revision, status: "committed", blockNumber: 5n }
    : { transaction: registry, status: "committed", blockNumber: 1n });
  client.getTransactionNoCache = lookup;
  const actors = [lock, targetLock, ccc.Script.from({ ...lock, args: h("f") })];
  const funding = ccc.Transaction.from({
    outputs: [...actors, lock].map(actor => ({ lock: actor, capacity: 100000000000n })),
    outputsData: ["0x", "0x", "0x", "0x"],
  });
  const creation = ccc.CellInput.from({ previousOutput: { txHash: funding.hash(), index: 3 } });
  const id = ccc.hashTypeId(creation, 0);
  const type = ccc.Script.from({
    codeHash: oldCode.typeHash, hashType: "type",
    args: ccc.hexFrom(ConnectedTypeID.encode({ type_id: id, connected_key: scope.protocolHash })),
  });
  const transactions = [funding];
  let cell!: ccc.Cell;
  for (let i = 0; i <= 1 + (options.endorsements ?? 2); i++) {
    const status = i === 0 ? "created" : i === 1 ? "approved" : options.status ?? (i === 3 ? "granted" : "approved");
    const outputData = ccc.hexFrom(TippingData.encode({
      target_lock_hash: h("4"), proposer_lock_hash: lock.hash(),
      supporter_lock_hashes: actors.slice(0, i).map(actor => actor.hash()),
      metadata: { contribution_title: "QA", short_description: "Example", long_description: "",
        contribution_type_tags: [], creation_timestamp: 1795600000000n },
      rewards: { points_amount: 5000n, ckb_amount: 20n, udt_assets: [], nft_assets: [] },
      status, granted_at: status === "granted" ? 1795600010000n : 0n,
    }));
    const tx = ccc.Transaction.from({
      inputs: i ? [{ previousOutput: cell.outPoint }, { previousOutput: { txHash: funding.hash(), index: i - 1 } }] : [creation],
      cellDeps: [
        { outPoint: { txHash: options.codeHash ?? (i === 3 ? newCode : oldCode).transactionHash, index: oldCode.index }, depType: "code" },
        { outPoint: scope.protocolCell.outPoint, depType: "code" },
        i === 3 && options.revisedBeforeGrant ? { outPoint: { txHash: revision.hash(), index: 0 }, depType: "code" } : registryDep,
        ...(options.duplicate ? [registryDep] : []), ...(options.extraDeps ?? []),
      ],
      outputs: [{ lock: protocolCell.cellOutput.lock, type, capacity: 100000000000n }], outputsData: [outputData],
    });
    transactions.push(tx);
    cell = ccc.Cell.from({ outPoint: { txHash: tx.hash(), index: 0 }, cellOutput: tx.outputs[0], outputData });
  }
  client.getTransaction = jest.fn().mockImplementation(async hash => {
    const index = transactions.findIndex(tx => tx.hash() === hash);
    return { transaction: transactions[index], status: "committed", blockNumber: BigInt(index + 2), blockHash: h(String(index)) };
  });
  client.getHeaderByNumber = jest.fn().mockImplementation(async number =>
    ({ hash: h(String(number - 2n)), number, timestamp: 1795600000000n + number }));
  const read = (signal?: AbortSignal) =>
    readProtocolTipHistory(scope, { id, cell, data: TippingData.decode(cell.outputData) }, signal);
  return { read, lookup, registry };
}

it("uses the spent Registry revision at each signed event across code upgrades, once per parent hash", async () => {
  const { read, lookup, registry } = fixture();
  const events = await read();
  expect(events.map(e => [e.kind, e.requiredEndorsements])).toEqual([
    ["created", undefined], ["approved", undefined], ["endorsed", 2], ["endorsed", 2], ["granted", undefined],
  ]);
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(lookup).toHaveBeenCalledWith(registry.hash());
});

it("allows a zero threshold after the administrator changed policy before the last vote", async () => {
  const { read } = fixture({ endorsements: 1, thresholds: [], status: "granted" });
  expect((await read()).find(e => e.kind === "endorsed")?.requiredEndorsements).toBe(0);
});

it("keeps historical denominators separate across policy changes and tolerates one missing parent", async () => {
  const { read, lookup } = fixture({ revisedBeforeGrant: true });
  const thresholds = async () => (await read()).filter(e => e.kind === "endorsed").map(e => e.requiredEndorsements);
  await expect(thresholds()).resolves.toEqual([2, 1]);
  // The lineage is traversed newest first. The older evidence is still usable.
  lookup.mockRejectedValueOnce(new Error("Missing revision"));
  await expect(thresholds()).resolves.toEqual([2, undefined]);
});

it.each([
  { protocol: h("5") }, { malformed: true }, { lockMismatch: true }, { duplicate: true },
  { thresholds: ["20"] }, { status: "granted" },
])("preserves the vote but omits an unverifiable denominator %j", async options => {
  const events = await fixture({ endorsements: 1, ...options }).read();
  expect(events.find(e => e.kind === "endorsed")?.data?.supporter_lock_hashes).toHaveLength(2);
  expect(events.every(e => e.requiredEndorsements === undefined)).toBe(true);
});

it("never touches the registry for approvals or for unknown executables", async () => {
  const extraDeps = [{ outPoint: { txHash: h("f"), index: 1 }, depType: "depGroup" as const }];
  for (const options of [{ endorsements: 0 }, { codeHash: h("8") }, { extraDeps }]) {
    const { read, lookup } = fixture(options);
    expect((await read()).every(e => e.requiredEndorsements === undefined)).toBe(true);
    expect(lookup).not.toHaveBeenCalled();
  }
});

it("respects cancellation during policy lookup", async () => {
  const { read, lookup } = fixture();
  const controller = new AbortController();
  lookup.mockImplementation(() => {
    controller.abort();
    return new Promise(() => {});
  });
  await expect(read(controller.signal)).rejects.toMatchObject({ name: "AbortError" });
});

it("degrades gracefully for unavailable, future, uncommitted or substituted dependencies", async () => {
  const { read, lookup, registry } = fixture();
  lookup.mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ status: "committed", transaction: registry, blockNumber: 77n })
    .mockResolvedValueOnce({ status: "pending", transaction: registry, blockNumber: 1n })
    .mockResolvedValueOnce({ status: "committed", transaction: ccc.Transaction.from({}), blockNumber: 1n });
  for (let i = 0; i < 4; i++) expect((await read()).every(e => e.requiredEndorsements === undefined)).toBe(true);
});

it("bounds optional reads even if a node does not answer", async () => {
  const { read, lookup } = fixture();
  lookup.mockImplementation(() => new Promise(() => {}));
  jest.useFakeTimers();
  try {
    const history = read();
    await jest.advanceTimersByTimeAsync(3100);
    expect((await history).every(e => e.requiredEndorsements === undefined)).toBe(true);
    expect(lookup).toHaveBeenCalledTimes(1);
  } finally { jest.useRealTimers(); }
});
