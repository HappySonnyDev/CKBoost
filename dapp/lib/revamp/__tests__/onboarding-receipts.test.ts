/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "http://localhost:9014"}
 */
import { archiveConflictedReceipt, exclusiveProfile, savedOnboarding, saveReceipt, unchanged } from "../onboarding-receipts";
import type { QaOnboardingPlan } from "../qa-onboarding-transactions";
import { QA_ACHIEVEMENTS_OWNER as admin, QA_ACHIEVEMENTS_PROTOCOL as protocol } from "../qa-achievements-pins";

const hash = (n: string) => ("0x" + n.repeat(64)) as `0x${string}`;
const member = hash("1");
const preview: QaOnboardingPlan = {
  mode: "create",
  address: "ckt1member",
  lockHash: member,
  name: "Yuqi",
  previousName: null,
  avatar: "kai",
  requiresAdmin: true,
  transactionHash: hash("2"),
  transactionHex: "0xaa",
  feeShannons: "2123",
  storageShannons: "11000000000",
  adminRefundShannons: "15400000000",
  phase: "preview",
};
const owner: QaOnboardingPlan = { ...preview, phase: "owner-signed", transactionHex: "0xbb" };
const signed: QaOnboardingPlan = { ...owner, phase: "signed", transactionHex: "0xcc" };
const attempt: QaOnboardingPlan = { ...signed, phase: "broadcast-attempted" };
const other = hash("3");
const key = (lock: string) => "ckboost:qa-onboarding:v1:" + protocol + ":" + lock;
const locks = Object.getOwnPropertyDescriptor(navigator, "locks");
beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
});
afterEach(() => {
  jest.restoreAllMocks();
  localStorage.clear();
  if (locks) Object.defineProperty(navigator, "locks", locks);
  else Reflect.deleteProperty(navigator, "locks");
});

it("preserves the original if archiving fails and never retires a broadcast attempt", () => {
  saveReceipt(preview, owner, localStorage);
  const write = jest.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw Error("quota"); });
  expect(() => archiveConflictedReceipt(owner, hash("7"), localStorage)).toThrow("quota");
  expect(savedOnboarding(member, localStorage)).toEqual(owner);
  write.mockRestore();
  saveReceipt(owner, attempt, localStorage);
  expect(() => archiveConflictedReceipt(attempt, hash("7"), localStorage)).toThrow();
  expect(savedOnboarding(member, localStorage)).toEqual(attempt);
});

it("isolates protocol and wallet receipts and keeps the same owner through co-sign and confirmation", () => {
  localStorage.setItem(key(member).replace(protocol, hash("5")), "foreign protocol");
  localStorage.setItem("other-key", "unrelated");
  expect(savedOnboarding(member, localStorage)).toBeUndefined();
  expect(unchanged(preview, localStorage)).toBe(true);
  saveReceipt(preview, owner, localStorage);
  expect(unchanged(preview, localStorage)).toBe(false);
  expect(savedOnboarding(member, localStorage)).toEqual(owner);
  expect(savedOnboarding(other, localStorage)).toBeUndefined();
  expect(savedOnboarding(admin, localStorage)).toEqual(owner);
  saveReceipt(owner, signed, localStorage);
  expect(localStorage.getItem(key(admin))).toBeNull();
  expect(savedOnboarding(admin, localStorage)).toEqual(signed);
  saveReceipt(signed, attempt, localStorage);
  expect(savedOnboarding(member, localStorage)).toEqual(attempt);
  expect(savedOnboarding(admin, localStorage)).toEqual(attempt);
  saveReceipt(attempt, null, localStorage);
  expect(savedOnboarding(admin, localStorage)).toBeUndefined();
  expect(localStorage.length).toBe(2);
});

it("lets Account 1 recover its own receipt after a member handoff and ignores unrelated self-signers", () => {
  const self: QaOnboardingPlan = { ...preview, lockHash: admin, requiresAdmin: false, adminRefundShannons: "0" };
  const selfSigned: QaOnboardingPlan = { ...self, phase: "signed" };
  const external = { ...self, lockHash: other };
  saveReceipt(external, { ...external, phase: "signed" }, localStorage);
  expect(savedOnboarding(admin, localStorage)).toBeUndefined();
  saveReceipt(self, selfSigned, localStorage);
  saveReceipt(preview, owner, localStorage);
  expect(savedOnboarding(admin, localStorage)).toEqual(owner);
  saveReceipt(owner, signed, localStorage);
  saveReceipt(signed, attempt, localStorage);
  saveReceipt(attempt, null, localStorage);
  expect(savedOnboarding(admin, localStorage)).toEqual(selfSigned);
});

it("isolates the hosted administrator from all other accounts' saved receipts and broken data", () => {
  jest.replaceProperty(process, "env", {...process.env, NEXT_PUBLIC_QA_PROFILE_AUTO: "1"});
  saveReceipt(preview, owner, localStorage);
  localStorage.setItem(key(other), "{");
  expect(savedOnboarding(admin, localStorage)).toBeUndefined();
  const self: QaOnboardingPlan = {...preview, lockHash:admin, requiresAdmin:false, adminRefundShannons:"0"};
  const selfSigned = {...self, phase:"signed"} as const;
  saveReceipt(self, selfSigned, localStorage);
  expect(savedOnboarding(admin, localStorage)).toEqual(selfSigned);
  expect(savedOnboarding(member, localStorage)).toEqual(owner);
});

it.each([
  "{",
  "null",
  ...[
    { phase: "preview" },
    { transactionHash: "0x44" },
    { lockHash: other },
    { storageShannons: "-1" },
    { feeShannons: "1.2" },
    { avatar: "data:image/png;base64,aa" },
    { transactionHex: "garbage" },
  ].map((change) => JSON.stringify({ ...owner, ...change })),
])("preserves unreadable receipts instead of offering a new signature (%#)", (raw) => {
  localStorage.setItem(key(member), raw);
  expect(() => savedOnboarding(member, localStorage)).toThrow(/unreadable/);
  expect(localStorage.getItem(key(member))).toBe(raw);
});

it("refuses other owners, transaction substitutions and stale tabs before writes or removal", async () => {
  saveReceipt(preview, owner, localStorage);
  expect(() => saveReceipt(owner, { ...signed, lockHash: other }, localStorage)).toThrow();
  expect(() => saveReceipt(owner, { ...signed, transactionHash: hash("8") }, localStorage)).toThrow();
  saveReceipt(owner, signed, localStorage);
  expect(() => saveReceipt(owner, null, localStorage)).toThrow();
  const run = jest.fn();
  await expect(exclusiveProfile(owner, run)).rejects.toThrow(/another tab/i);
  expect(run).not.toHaveBeenCalled();
  expect(savedOnboarding(member, localStorage)).toEqual(signed);
});

it("reserves storage before signing and stops on quota failure", async () => {
  const run = jest.fn(async () => {
    expect(localStorage.length).toBe(0);
  });
  await exclusiveProfile(preview, run);
  expect(run).toHaveBeenCalledTimes(1);
  const quota = new DOMException("Full", "QuotaExceededError");
  jest.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
    throw quota;
  });
  await expect(exclusiveProfile(preview, run)).rejects.toBe(quota);
  expect(localStorage.length).toBe(0);
  expect(run).toHaveBeenCalledTimes(1);
});

it("refuses a concurrent Web Lock and rechecks the receipt after acquiring the lock", async () => {
  const run = jest.fn();
  const request = jest.fn(async (_key: string, _options: unknown, callback: (lock: unknown) => Promise<void>) => callback(null));
  Object.defineProperty(navigator, "locks", { value: { request }, configurable: true });
  await expect(exclusiveProfile(preview, run)).rejects.toThrow(/another tab/i);
  expect(request).toHaveBeenCalledWith(key(member), { ifAvailable: true }, expect.any(Function));
  request.mockImplementationOnce(async (_key, _options, fn) => {
    saveReceipt(preview, owner, localStorage);
    await fn({});
  });
  await expect(exclusiveProfile(preview, run)).rejects.toThrow(/another tab/i);
  expect(run).not.toHaveBeenCalled();
});

it("does not mistake another tab's temporary storage reservation for a co-signature request", () => {
  localStorage.setItem(key(member) + ":probe", JSON.stringify(preview));
  expect(savedOnboarding(admin, localStorage)).toBeUndefined();
  expect(savedOnboarding(member, localStorage)).toBeUndefined();
});
