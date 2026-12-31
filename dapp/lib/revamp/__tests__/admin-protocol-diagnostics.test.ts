/** @jest-environment-options {"url":"https://ckboost-revamp-qa.netlify.app/"} */
import { logProtocolCheck } from "../admin-protocol-diagnostics";

const key = "ckboost:qa:protocol-checks:v1";
const check = {
  flow: "tipping", stage: "parent", endpoint: "https://testnet.ckb.dev/",
  result: "missing", protocolTx: "0x" + "a".repeat(64), index: 0n, blockNumber: "0x2a",
} as const;
beforeEach(() => {
  window.sessionStorage.clear();
  jest.spyOn(console, "info").mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

test("keeps the most recent 40 QA protocol reads across refreshes as JSON", () => {
  window.sessionStorage.setItem(key, "broken");
  for (let attempt = 1; attempt <= 42; attempt++) logProtocolCheck({...check, attempt});
  const entries = JSON.parse(window.sessionStorage.getItem(key)!);
  expect(entries).toHaveLength(40);
  expect(entries[0]).toMatchObject({...check, attempt: 3, index: "0", blockNumber: "42"});
  expect(entries[39].attempt).toBe(42);
});

test("does not include extraneous input, query strings, exceptions or raw response content", () => {
  const invalid = {...check, endpoint: check.endpoint + "?token=private", reason: "Error: private",
    protocolTx: "private", outputData: "private", blockNumber: "private"};
  logProtocolCheck(invalid);
  expect(console.info).toHaveBeenCalledTimes(1);
  expect(JSON.stringify((console.info as jest.Mock).mock.calls)).not.toContain("private");
  expect(window.sessionStorage.getItem(key)).not.toContain("private");
});

test("denied session storage has no effect on a check", () => {
  jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Quota exceeded"); });
  expect(() => logProtocolCheck(check)).not.toThrow();
  expect(console.info).toHaveBeenCalledTimes(1);
});
