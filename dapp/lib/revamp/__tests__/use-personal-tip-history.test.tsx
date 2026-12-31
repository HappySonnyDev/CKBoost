import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, renderHook, waitFor} from "@testing-library/react";
import type {ReactNode} from "react";
import {adminUsersFixture} from "./admin-users-fixtures";
import {readPersonalTipHistory, type PersonalTipEvent} from "../personal-tip-transactions";
import {usePersonalTipHistory} from "../use-personal-tip-history";

jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
jest.mock("../personal-tip-transactions", () => ({readPersonalTipHistory: jest.fn()}));

const read = jest.mocked(readPersonalTipHistory);
const events = [{id: "confirmed"}] as PersonalTipEvent[];
beforeEach(() => {read.mockReset();});

function fixture() {
  const {scope, lock, targetLock} = adminUsersFixture();
  const client = new QueryClient({defaultOptions: {queries: {gcTime: Infinity}}});
  const wrapper = ({children}: {children: ReactNode}) =>
    <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const show = () => renderHook((script = lock) =>
    usePersonalTipHistory(scope, {lock: script, lockHash: script.hash()}), {wrapper, initialProps: lock});
  let finish!: (value: PersonalTipEvent[]) => void;
  read.mockReturnValueOnce(new Promise(resolve => {finish = resolve;}));
  return {client, show, finish, targetLock};
}

it("reuses a pending wallet scan when Activities unmounts and quickly reopens", async () => {
  const {show, finish, client} = fixture();
  const first = show();
  first.unmount();
  expect(read.mock.calls[0][2]?.aborted).toBe(false);
  const next = show();
  expect(next.result.current.isFetching).toBe(true);
  expect(read).toHaveBeenCalledTimes(1);
  finish(events);
  await waitFor(() => expect(next.result.current.data).toEqual(events));
  expect(read).toHaveBeenCalledTimes(1);
  next.unmount();
  client.clear();
});

it("keeps a late result out of another wallet and allows a failed read to retry", async () => {
  const {show, finish, client, targetLock} = fixture();
  read.mockRejectedValueOnce(new Error("RPC unavailable")).mockResolvedValueOnce([]);
  const view = show();
  view.rerender(targetLock);
  finish(events);
  await waitFor(() => expect(view.result.current.isError).toBe(true));
  expect(view.result.current.data).toBeUndefined();
  await act(async () => {await view.result.current.refetch();});
  await waitFor(() => expect(view.result.current.data).toEqual([]));
  expect(read).toHaveBeenCalledTimes(3);
  view.unmount();
  client.clear();
});

it("rechecks the index if a payment invalidates the first scan while the tab is closed", async () => {
  const {show, finish, client} = fixture();
  read.mockResolvedValueOnce(events);
  show().unmount();
  await client.invalidateQueries({queryKey: ["profile-personal-tips"]});
  const view = show();
  finish([]);
  await waitFor(() => expect(view.result.current.data).toEqual(events));
  expect(read).toHaveBeenCalledTimes(2);
  view.unmount();
  client.clear();
});

it("aborts a detached scan at its deadline", async () => {
  jest.useFakeTimers();
  const {show, client} = fixture();
  try {
    show().unmount();
    await jest.advanceTimersByTimeAsync(180_001);
    expect(read.mock.calls[0][2]?.aborted).toBe(true);
    expect(client.getQueryCache().getAll()[0].state.status).toBe("error");
  } finally {
    client.clear();
    jest.useRealTimers();
  }
});
