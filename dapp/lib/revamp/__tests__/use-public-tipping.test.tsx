import {focusManager, QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, renderHook, waitFor} from "@testing-library/react";
import {usePublicTipping} from "../use-public-tipping";
import {useTipDeadline} from "../use-tip-deadline";
import {readProtocolTip, type AdminTipRow} from "../admin-tipping-model";
import {resolvePublicWallet} from "../public-wallet";
import {readPersonalTipHistory} from "../personal-tip-transactions";

jest.mock("@ckb-ccc/connector-react", () => ({ccc: {hexFrom: String}}));
let mockWallet:string|null=null;
jest.mock("../use-header-account", () => ({
  useHeaderAccount: () => ({isConnected: !!mockWallet,lockHash:mockWallet}),
}));
jest.mock("../use-public-protocol", () => ({
  usePublicProtocol: () => ({
    scope: {network: "testnet", protocolHash: "scope", protocolCell: {outPoint: {txHash: "tx"}},
      protocol:{protocol_config:{admin_lock_hash_vec:["admin"]}}},
    refresh: async () => {},
  }),
}));
jest.mock("../admin-tipping-model", () => ({
  readProtocolTip: jest.fn(async (_scope:unknown,id:string) => [
    {
      id, status:id==="old"?"expired":"endorsing", supporters:["admin"],
      data: {metadata: {}},
      cell: {outPoint: {txHash: "proposal"}},
      recipient: {lockHash: "recipient"},
      proposer: {lockHash: "proposer"},
    },
  ]),
  readProtocolTipHistory: async () => [],
  readProtocolTipPool: async () => null,
  legacyTipSettings: () => ({}),
  buildProtocolTipRows: (_scope: unknown, records: unknown[]) => records,
}));
jest.mock("../admin-registry-service", () => ({readProtocolAdminRegistry: async () => null}));
jest.mock("../public-leaderboard-model", () => ({readPublicContributors: async () => new Map([["proposer", {}]])}));
jest.mock("../personal-tip-transactions", () => ({readPersonalTipHistory: jest.fn(), personalTipAssets: () => []}));
jest.mock("../public-wallet", () => ({resolvePublicWallet: jest.fn()}));
jest.mock("../profile-model", () => ({
  withProfileDeadline: (read: (s: AbortSignal) => unknown, signal: AbortSignal) => read(signal),
}));
jest.mock("../use-tipping-description", () => ({useTippingDescription: () => ({})}));
jest.mock("../qa-telegram", () => ({tippingVerificationHref:()=>null}));

it("refreshes the unresolved recipient before fetching their personal history", async () => {
  const client = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: Infinity}}});
  const lock = {hash: () => "recipient"};
  jest.mocked(readPersonalTipHistory).mockResolvedValue([]);
  jest
    .mocked(resolvePublicWallet)
    .mockRejectedValueOnce(new Error("wallet unavailable"))
    .mockResolvedValue({lockHash: "recipient", lock} as unknown as Awaited<ReturnType<typeof resolvePublicWallet>>);
  const {result} = renderHook(() => usePublicTipping("selected"), {
    wrapper: ({children}) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  await waitFor(() => expect(result.current.peopleError?.message).toBe("wallet unavailable"));
  expect(readPersonalTipHistory).not.toHaveBeenCalled();
  await act(async () => {
    await result.current.refresh();
  });
  await waitFor(() => expect(result.current.personalTips).toEqual([]));
  expect(result.current.peopleError).toBeNull();
  expect(readPersonalTipHistory).toHaveBeenCalledTimes(1);
  expect(readPersonalTipHistory).toHaveBeenCalledWith(result.current.scope, lock, expect.any(AbortSignal));
  expect(
    client
      .getQueryCache()
      .getAll()
      .filter((q) => q.state.status === "error")
  ).toHaveLength(0);
});

it("keeps an expired detail visible to its author and admins only, even after switching wallets",async()=>{
  const client = new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}});
  const {result,rerender}=renderHook(()=>usePublicTipping("old"),{
    wrapper:({children})=><QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  try {
    await waitFor(()=>expect(result.current.rows).toEqual([]));
    for (const [wallet,visible] of [["recipient",false],["proposer",true],["other",false],["admin",true],[null,false]] as const) {
      mockWallet=wallet;
      rerender();
      expect(result.current.selected?.id).toBe(visible?"old":undefined);
      expect(result.current.rows).toHaveLength(visible?1:0);
    }
  } finally {mockWallet=null;}
});

it("rechecks a stale proposal on return from a different tab, but reuses a fresh result", async () => {
  const client = new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}});
  const read = jest.mocked(readProtocolTip);
  read.mockClear();
  const {result, unmount} = renderHook(() => usePublicTipping("shared"), {
    wrapper: ({children}) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  const refocus = () => act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
  try {
    await waitFor(() => expect(result.current.selected?.id).toBe("shared"));
    await refocus();
    expect(read).toHaveBeenCalledTimes(1);
    const records = client.getQueryCache().getAll().find(q => q.queryKey.includes("records"))!;
    act(() => {
      client.setQueryData(records.queryKey, records.state.data, {updatedAt: Date.now() - 31_000});
    });
    read.mockResolvedValueOnce([]);
    await refocus();
    await waitFor(() => expect(result.current.selected).toBeNull());
    expect(read).toHaveBeenCalledTimes(2);
  } finally {
    unmount();
    focusManager.setFocused(undefined);
    client.clear();
  }
});

it.each(["visibilitychange", "pageshow"])("handles a missed deadline once on %s and cleans up on unmount", event => {
  jest.useFakeTimers();
  const notify = jest.fn();
  const deadline = Date.now() + 60_000;
  const wake = () => (event === "pageshow" ? window : document).dispatchEvent(new Event(event));
  const {unmount, rerender} = renderHook((expiresAt: number) =>
    useTipDeadline([{status: "endorsing", expiresAt} as AdminTipRow], notify), {initialProps: deadline});
  try {
    wake();
    expect(notify).not.toHaveBeenCalled();
    jest.setSystemTime(deadline);
    wake();
    wake();
    jest.advanceTimersByTime(65_000);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(deadline);
    rerender(deadline + 70_000);
    unmount();
    jest.setSystemTime(deadline + 70_000);
    wake();
    expect(notify).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});
