import React from "react";
import {act, renderHook, waitFor} from "@testing-library/react";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import type {AdminTippingRecord} from "../admin-overview-model";
import {readPublicTips} from "../admin-tipping-model";
import {readProfileTipGrants, type ProfileTipGrant} from "../profile-tip-grants";
import type {ProfileReadScope} from "../profile-model";
import {useProfileTipGrants} from "../use-profile-tip-grants";
import {adminUsersFixture, userHash as h} from "./admin-users-fixtures";

jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: jest.fn()}));
jest.mock("../admin-tipping-model", () => ({...jest.requireActual("../admin-tipping-model"), readPublicTips: jest.fn()}));
jest.mock("../profile-tip-grants", () => ({readProfileTipGrants: jest.fn()}));

function grant(title: string, transactionHash = h("1")): ProfileTipGrant {
  return {title, transactionHash, at: 1_798_000_123_456, rewards: [
    {asset: {id: "points", kind: "points", symbol: "Points", decimals: 0}, amount: 1n, precisionKnown: true},
    {asset: {id: h("b"), kind: "udt", symbol: "QAUDT", decimals: 0}, amount: 9007199254740993n, precisionKnown: true},
    {asset: {id: "ckb", kind: "ckb", symbol: "CKB", decimals: 8}, amount: 10000000001n, precisionKnown: true},
    {asset: {id: h("c"), kind: "udt", symbol: "Asset 0xcccc…", decimals: 6}, amount: 314159n, precisionKnown: false},
  ]};
}

function setup(initialProps: ProfileReadScope | null) {
  const client = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: Infinity}}});
  const wrapper = ({children}: {children: React.ReactNode}) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook((scope: ProfileReadScope | null) => useProfileTipGrants(scope), {initialProps, wrapper});
}

function runtime(protocolHash: string, authorized = true) {
  jest.mocked(getIsolatedRuntime).mockReturnValue({
    network: "testnet", protocol: {typeHash: protocolHash}, communityAuthorization: authorized ? {} : undefined,
  } as ReturnType<typeof getIsolatedRuntime>);
}

beforeEach(() => {
  jest.resetAllMocks();
  runtime(adminUsersFixture().scope.protocolHash);
  jest.mocked(readPublicTips).mockResolvedValue([]);
  jest.mocked(readProfileTipGrants).mockResolvedValue({grants: [grant("Translation")], incomplete: false});
});

describe("useProfileTipGrants", () => {
  it.each(["activities", "rewards"])("loads lazily on %s and shares the cached results across both tabs", async tab => {
    const {scope} = adminUsersFixture();
    const {result, rerender} = setup(null);
    act(() => result.current.onTabChange("campaigns"));
    rerender(scope);
    expect(result.current.history).toBeUndefined();
    expect(readPublicTips).not.toHaveBeenCalled();
    expect(readProfileTipGrants).not.toHaveBeenCalled();
    act(() => result.current.onTabChange(tab));
    await waitFor(() => expect(result.current.history?.payments).toHaveLength(1));
    expect(result.current.history?.payments[0]).toEqual({
      transactionHash: h("1"), title: "Translation", occurredAt: 1_798_000_123_456,
      explorerUrl: `https://testnet.explorer.nervos.org/transaction/${h("1")}`,
      amounts: [
        {id: "points", kind: "points", label: "1 Point"},
        {id: h("b"), kind: "udt", label: "9007199254740993 QAUDT"},
        {id: "ckb", kind: "ckb", label: "100.00000001 CKB"},
        {id: h("c"), kind: "udt", label: "314159 base units · Asset 0xcccc…"},
      ],
    });
    act(() => result.current.onTabChange(tab === "activities" ? "rewards" : "activities"));
    expect(result.current.history?.payments[0].title).toBe("Translation");
    expect(readPublicTips).toHaveBeenCalledTimes(1);
    expect(readProfileTipGrants).toHaveBeenCalledTimes(1);
    act(() => result.current.onTabChange("campaigns"));
    expect(result.current.history).toBeUndefined();
  });

  it("rechecks the public list on return and re-verifies only after a new proposal transaction", async () => {
    const record = (txHash: string) => ({cell: {outPoint: {txHash}}}) as AdminTippingRecord;
    jest.mocked(readPublicTips)
      .mockResolvedValueOnce([record(h("d"))])
      .mockResolvedValueOnce([record(h("d"))])
      .mockResolvedValueOnce([record(h("e"))]);
    jest.mocked(readProfileTipGrants)
      .mockResolvedValueOnce({grants: [], incomplete: false})
      .mockResolvedValueOnce({grants: [grant("Fresh grant")], incomplete: false});
    const {result} = setup(adminUsersFixture().scope);
    act(() => result.current.onTabChange("activities"));
    await waitFor(() => expect(readProfileTipGrants).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.history?.loading).toBe(false));
    act(() => result.current.onTabChange("campaigns"));
    act(() => result.current.onTabChange("rewards"));
    await waitFor(() => expect(result.current.history?.loading).toBe(false));
    expect(readPublicTips).toHaveBeenCalledTimes(2);
    expect(readProfileTipGrants).toHaveBeenCalledTimes(1);
    act(() => result.current.onTabChange("campaigns"));
    act(() => result.current.onTabChange("activities"));
    await waitFor(() => expect(result.current.history?.payments[0]?.title).toBe("Fresh grant"));
    expect(readPublicTips).toHaveBeenCalledTimes(3);
    expect(readProfileTipGrants).toHaveBeenCalledTimes(2);
  });

  it.each(["mainnet", "public testnet", "old QA release", "another protocol", "missing scope"])(
    "does not read or expose QA records for %s", async mode => {
      const {scope} = adminUsersFixture();
      if (mode === "public testnet") jest.mocked(getIsolatedRuntime).mockReturnValue(null);
      if (mode === "old QA release") runtime(scope.protocolHash, false);
      if (mode === "another protocol") runtime(h("f"));
      const {result} = setup(mode === "missing scope" ? null : mode === "mainnet" ? {...scope, network: "mainnet"} : scope);
      await act(async () => result.current.onTabChange("rewards"));
      expect(result.current.history).toBeUndefined();
      expect(readPublicTips).not.toHaveBeenCalled();
      expect(readProfileTipGrants).not.toHaveBeenCalled();
    },
  );

  it("immediately drops the old wallet and ignores its late retry while reusing public proposals", async () => {
    const {scope, targetLock, targetAddress} = adminUsersFixture();
    const second = {...scope, walletLock: targetLock, lockHash: targetLock.hash(), address: targetAddress.toString()};
    let finish!: (value: Awaited<ReturnType<typeof readProfileTipGrants>>) => void;
    jest.mocked(readProfileTipGrants)
      .mockResolvedValueOnce({grants: [grant("Wallet A")], incomplete: true})
      .mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}))
      .mockResolvedValueOnce({grants: [grant("Wallet B", h("2"))], incomplete: false});
    const {result, rerender} = setup(scope);
    act(() => result.current.onTabChange("activities"));
    await waitFor(() => expect(result.current.history?.payments[0]?.title).toBe("Wallet A"));
    act(() => result.current.history!.retry());
    await waitFor(() => expect(readProfileTipGrants).toHaveBeenCalledTimes(2));
    const oldSignal = jest.mocked(readProfileTipGrants).mock.calls[1][2];
    rerender(second);
    expect(result.current.history?.payments).toEqual([]);
    expect(oldSignal?.aborted).toBe(true);
    await waitFor(() => expect(result.current.history?.payments[0]?.title).toBe("Wallet B"));
    await act(async () => finish({grants: [grant("Stale A")], incomplete: false}));
    expect(result.current.history?.payments.map(row => row.title)).toEqual(["Wallet B"]);
    expect(readProfileTipGrants).toHaveBeenLastCalledWith(second, [], expect.any(AbortSignal));
    expect(readPublicTips).toHaveBeenCalledTimes(1);
    rerender(null);
    expect(result.current.history).toBeUndefined();
  });

  it("keeps verified payments visible and retries only the incomplete evidence", async () => {
    jest.mocked(readProfileTipGrants)
      .mockResolvedValueOnce({grants: [grant("Verified")], incomplete: true})
      .mockResolvedValueOnce({grants: [grant("Verified"), grant("Recovered", h("2"))], incomplete: false});
    const {result} = setup(adminUsersFixture().scope);
    act(() => result.current.onTabChange("rewards"));
    await waitFor(() => expect(result.current.history?.error).toMatch(/some community tips/i));
    expect(result.current.history?.payments[0].title).toBe("Verified");
    act(() => result.current.history!.retry());
    await waitFor(() => expect(result.current.history?.payments.map(row => row.title)).toEqual(["Verified", "Recovered"]));
    expect(result.current.history?.error).toBeNull();
    expect(readPublicTips).toHaveBeenCalledTimes(1);
    expect(readProfileTipGrants).toHaveBeenCalledTimes(2);
  });

  it("retries a failed public list before attempting to verify any payments", async () => {
    jest.mocked(readPublicTips).mockRejectedValueOnce(new Error("Indexer unavailable"));
    const {result} = setup(adminUsersFixture().scope);
    act(() => result.current.onTabChange("activities"));
    await waitFor(() => expect(result.current.history?.error).toMatch(/could not be loaded/i));
    expect(readProfileTipGrants).not.toHaveBeenCalled();
    act(() => result.current.history!.retry());
    await waitFor(() => expect(result.current.history?.payments).toHaveLength(1));
    expect(result.current.history?.error).toBeNull();
    expect(readPublicTips).toHaveBeenCalledTimes(2);
    expect(readProfileTipGrants).toHaveBeenCalledTimes(1);
  });
});
