import { ccc } from "@ckb-ccc/connector-react";
import { ConnectedTypeID, UserData } from "ssri-ckboost/types";
import { UserService } from "@/lib/services/user-service";
import { createDisplayNameRecord, getLatestDisplayName } from "@/lib/profile/profile-data";
import { fetchUserByLockHash, fetchUserByTypeId } from "@/lib/ckb/user-cells";
import { injectProxyAuthenticationCell } from "@/lib/utils/api";

const mockRunScript = jest.fn();
jest.mock("@ckb-ccc/connector-react", () => ({
  ccc: jest.requireActual("@ckb-ccc/core").ccc,
  ssri: { ExecutorJsonRpc: class { runScript = mockRunScript; } },
}));
jest.mock("../../../../packages/ssri-ckboost/src/logging/index", () => ({
  createScopedLogger: () => ({ info: jest.fn(), error: jest.fn() }),
}));
jest.mock("../../../../packages/ssri-ckboost/dist/index.js", () => ({
  ckboost: {
    User: jest.requireActual("../../../../packages/ssri-ckboost/src/user").User,
    types: jest.requireActual("ssri-ckboost/types"),
  },
  createScopedLogger: () => ({ log: jest.fn(), warn: jest.fn(), error: jest.fn() }),
}));
jest.mock("@/lib/ckb/deployment-manager", () => ({
  deploymentManager: {
    getCurrentNetwork: () => "testnet",
    getCurrentDeployment: () => ({}),
    getContractOutPoint: () => ({ txHash: "0x" + "01".repeat(32), index: 0 }),
  },
}));
jest.mock("@/lib/ckb/user-cells", () => ({
  fetchUserByLockHash: jest.fn(),
  fetchUserByTypeId: jest.fn(),
  extractTypeIdFromUserCell: () => "0x" + "02".repeat(32),
  parseUserData: (cell: ccc.Cell) => UserData.decode(cell.outputData),
}));
jest.mock("@/lib/ckb/protocol-cells", () => ({
  fetchProtocolCell: async () => ({ outPoint: { txHash: "0x" + "03".repeat(32), index: 0 } }),
}));
jest.mock("@/lib/ckb/transaction-wrapper", () => ({}));
jest.mock("@/lib/ckb/claimable-pool", () => ({}));
jest.mock("@/lib/utils/api", () => ({ injectProxyAuthenticationCell: jest.fn() }));

const hash = (byte: string): ccc.Hex => `0x${byte.repeat(32)}`;
const protocol = hash("04");
const lock = ccc.Script.from({ codeHash: hash("05"), hashType: "type", args: "0xab" });
const userCode = hash("06");
const typeArgs = (key: ccc.Hex) => ccc.hexFrom(ConnectedTypeID.encode({ type_id: hash("02"), connected_key: key }));
const record = {
  verification_data: { telegram_personal_chat_id: 0n, identity_verification_data: "0x" },
  last_activity_timestamp: 1n, last_bonus_streak_at: 1n, total_points_earned: 31n,
  submission_records: [], profile_data: [createDisplayNameRecord("Old"), "0x1234"],
};
const signer = { getRecommendedAddressObj: async () => ({ script: lock }), sendTransaction: jest.fn() };
function setup(existingArgs?: ccc.Hex) {
  const existing = existingArgs && ccc.Cell.from({
    outPoint: { txHash: hash("07"), index: 0 },
    cellOutput: { capacity: 1000_00000000n, lock, type: { codeHash: userCode, hashType: "type", args: existingArgs } },
    outputData: ccc.hexFrom(UserData.encode(record)),
  });
  jest.mocked(fetchUserByLockHash).mockResolvedValue(existing);
  jest.mocked(fetchUserByTypeId).mockResolvedValue(existing);
  jest.spyOn(ccc.Transaction.prototype, "completeInputsAtLeastOne").mockImplementation(async function (this: ccc.Transaction) {
    this.addInput({ previousOutput: { txHash: hash("08"), index: 0 } });
    return 1;
  });
  // Simulate only the remote builder. Use the actual SDK, wire codecs and service.
  mockRunScript.mockImplementation((_code, _method, [raw, data], { script }) => {
    const tx = ccc.Transaction.fromBytes(raw);
    const args = script.args === "0x" ? typeArgs(hash("00")) : script.args;
    tx.addOutput({ lock, type: { codeHash: userCode, hashType: "type", args } }, data);
    return { map: (decode: (raw: ccc.Hex) => unknown) => ({ res: decode(ccc.hexFrom(tx.toBytes())) }) };
  });
  jest.mocked(injectProxyAuthenticationCell).mockRejectedValue(new Error("Stopped before authentication"));
  return new UserService(signer as unknown as ConstructorParameters<typeof UserService>[0], userCode, protocol);
}

afterEach(() => { jest.restoreAllMocks(); jest.clearAllMocks(); });

it.each(["A", "Yuqi", "余", "x".repeat(80)])("creates a first profile for %s without decoding empty script args", async name => {
  const service = setup();
  await expect(service.updateProfileDisplayName(` ${name} `)).rejects.toThrow("Stopped before authentication");
  expect(mockRunScript).toHaveBeenCalledTimes(1);
  const [, method, [raw], { script }] = mockRunScript.mock.calls[0];
  expect(method).toBe("CKBoostUser.update_verification_data");
  expect(script.args).toBe("0x");
  expect(ccc.Transaction.fromBytes(raw).inputs).toHaveLength(1);
  const draft = jest.mocked(injectProxyAuthenticationCell).mock.calls[0][1];
  expect(draft.outputs[0].type?.args).toBe(typeArgs(protocol));
  expect(getLatestDisplayName(UserData.decode(draft.outputsData[0]).profile_data)).toBe(name);
  expect(signer.sendTransaction).not.toHaveBeenCalled();
});

it("retains the connected id, existing profile records and points when renaming", async () => {
  const service = setup(typeArgs(protocol));
  await expect(service.updateProfileDisplayName("Yuqi")).rejects.toThrow("Stopped before authentication");
  const [, , [raw, bytes], { script }] = mockRunScript.mock.calls[0];
  expect(script.args).toBe(typeArgs(protocol));
  expect(ccc.Transaction.fromBytes(raw).inputs).toHaveLength(0);
  const updated = UserData.decode(bytes);
  expect(updated.profile_data.slice(0, 2).map(entry => ccc.hexFrom(entry))).toEqual(record.profile_data);
  expect(getLatestDisplayName(updated.profile_data)).toBe("Yuqi");
  expect(updated.total_points_earned).toBe(31n);
  expect(updated.last_bonus_streak_at).toBe(1n);
});

it("rejects malformed nonempty args instead of creating another profile", async () => {
  await expect(setup("0x01").updateProfileDisplayName("Yuqi")).rejects.toThrow(/too short buffer/);
  expect(mockRunScript).not.toHaveBeenCalled();
  expect(injectProxyAuthenticationCell).not.toHaveBeenCalled();
});
