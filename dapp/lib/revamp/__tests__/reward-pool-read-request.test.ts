import type {PoolGuard, PoolScope} from "../reward-pool-model";
import {withPoolRead} from "../reward-pool-read-request";
import {DiscoveryTimeoutError} from "../discovery-loader";

const scope = {actor: "wallet", signer: {client: {addressPrefix: "ckt", url: "https://rpc.invalid/"}}} as PoolScope;
beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

it("invalidates old guards before retrying and never restarts after account change", async () => {
  let active = true;
  const read = jest.fn(async (_guard: PoolGuard) => { throw new DiscoveryTimeoutError(); });
  const result = withPoolRead(scope, () => active, read);
  const failed = expect(result).rejects.toThrow(/No signature/);
  await jest.advanceTimersByTimeAsync(1);
  expect(read.mock.calls[0][0]()).toBe(false);
  active = false;
  await jest.advanceTimersByTimeAsync(1_000);
  await failed;
  expect(read).toHaveBeenCalledTimes(1);
});

it("does not start another transport call if its timeout would exceed the original budget", async () => {
  const read = jest.fn(async () => {
    await new Promise(resolve => setTimeout(resolve, 50_000));
    throw new DOMException("network timeout", "TimeoutError");
  });
  const failed = expect(withPoolRead(scope, () => true, read)).rejects.toThrow(/No signature/);
  await jest.advanceTimersByTimeAsync(60_000);
  await failed;
  expect(read).toHaveBeenCalledTimes(1);
});

it("shares the deadline between attempts and invalidates a late retry", async () => {
  const read = jest.fn(async (_guard: PoolGuard) => {
    await new Promise(resolve => setTimeout(resolve, 40_000));
    throw new DiscoveryTimeoutError();
  });
  const failed = expect(withPoolRead(scope, () => true, read)).rejects.toThrow(/No signature/);
  await jest.advanceTimersByTimeAsync(60_000);
  await failed;
  expect(read).toHaveBeenCalledTimes(2);
  expect(read.mock.calls[1][0]()).toBe(false);
});
