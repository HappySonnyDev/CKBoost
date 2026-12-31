import React from "react";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ccc } from "@ckb-ccc/connector-react";
import { ConnectedTypeID, TippingData } from "ssri-ckboost/types";
import { adminUsersFixture } from "./admin-users-fixtures";
import { readAdminRegistry } from "../admin-registry-service";
import { readAdminAchievements, type AdminAchievement } from "../admin-rewards-model";
import { readAdminTipCapability } from "../admin-tipping-capability";
import { AdminListSession, useSessionOverview } from "../admin-list-session";
import { useAdminOverview } from "../use-admin-overview";
import { makeProfileReadScope, type ProfileReadScope } from "../profile-model";
import { adminNeedActions, adminRecordedActivity, readAdminCurrentSnapshot, readAdminFunding, readAdminFundingSeries, readAdminOverviewMetrics, type AdminCurrentSnapshot, type AdminOverviewMetrics } from "../admin-overview-model";

let mockPath = "/revamp/admin";
jest.mock("next/navigation", () => ({usePathname: () => mockPath}));
let mockSigner: ccc.Signer | undefined, mockSignerInfo: object | undefined;
let mockWalletClient: object = {}, mockProtocolCell: unknown;
const mockClient = {addressPrefix: "ckt"}, mockOpen = jest.fn(), mockRefresh = jest.fn().mockResolvedValue(undefined);
const h = (letter: string) => `0x${letter.repeat(64)}` as ccc.Hex;
jest.mock("@ckb-ccc/connector-react", () => ({ccc: {...jest.requireActual("@ckb-ccc/core"), useSigner: () => mockSigner, useCcc: () => ({client: mockWalletClient, signerInfo: mockSignerInfo, open: mockOpen})}}));
jest.mock("@/lib/providers/protocol-provider", () => ({useProtocol: () => ({protocolCell: mockProtocolCell, isLoading: false, error: null, isAdmin: true, refreshProtocolData: mockRefresh})}));
jest.mock("@/lib/ckb/current-deployment", () => ({currentDeployment: {getCurrentNetwork: () => "testnet"}}));
jest.mock("../discovery-read-client", () => ({getDiscoveryReadClient: () => mockClient}));
jest.mock("../admin-registry-service", () => ({readAdminRegistry: jest.fn()}));
jest.mock("../admin-rewards-model", () => ({readAdminAchievements: jest.fn()}));
jest.mock("../admin-tipping-capability", () => ({readAdminTipCapability: jest.fn()}));
jest.mock("../profile-model", () => ({...jest.requireActual("../profile-model"), makeProfileReadScope: jest.fn()}));
jest.mock("../admin-overview-model", () => ({...jest.requireActual("../admin-overview-model"), readAdminCurrentSnapshot: jest.fn(), readAdminFunding: jest.fn(), readAdminFundingSeries:jest.fn(), readAdminOverviewMetrics: jest.fn(), adminNeedActions: jest.fn(), adminRecordedActivity: jest.fn()}));
const snapshot = {protocolTypeHash: h("2"), campaigns: [], tippings: []} satisfies AdminCurrentSnapshot;
const metrics = {newUsers: {value: null, deltaPercent: null}, campaignsCreated: {value: 0, deltaPercent: null}, questParticipants: {value: null, deltaPercent: null}, coverageNote: "Current records; not a complete historical ledger."} satisfies AdminOverviewMetrics;
function periods(weekly: AdminOverviewMetrics = metrics) {
  return {weekly, quarterly: {...weekly, coverageNote: "90 days"}, yearly: {...weekly, coverageNote: "365 days"}};
}
function deferred<T>() {let resolve!: (value: T) => void; const promise = new Promise<T>(yes => {resolve = yes;}); return {promise, resolve};}
function signer(letter: string) {return {getRecommendedAddressObj: jest.fn().mockResolvedValue({script: {hash: () => h(letter)}, toString: () => `ckt-${letter}`})} as unknown as ccc.Signer;}
function setup() {
  const client = new QueryClient({defaultOptions: {queries: {retry: false, retryDelay: 0, gcTime: 0}}});
  const wrapper = ({children}: {children: React.ReactNode}) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => useAdminOverview(), {wrapper});
}
beforeEach(() => {
  jest.clearAllMocks(); mockSigner = signer("a"); mockSignerInfo = {signer: mockSigner}; mockWalletClient = {};
  mockProtocolCell = {outPoint: {txHash: h("1"), index: 0}, cellOutput: {type: {hash: () => h("2")}}, outputData: "0x00"};
  jest.mocked(makeProfileReadScope).mockImplementation((_client, protocolCell, address) => ({client: mockClient, protocolCell, walletLock: address.script, lockHash: address.script.hash(), address: address.toString(), protocolHash: h("2"), network: "testnet", protocol: {protocol_config: {admin_lock_hash_vec: [h("a")]}}} as unknown as ProfileReadScope));
  jest.mocked(readAdminCurrentSnapshot).mockResolvedValue(snapshot);
  jest.mocked(readAdminRegistry).mockResolvedValue({available: true, unavailableReason: null, cell: null, transactionHash: null,
    data: {schema: "ckboost-admin-registry/v1", protocolTypeHash: h("2"), revision: "1", attestations: [], periods: [],
      tipping: {expirationSeconds: "4", thresholdsShannons: [], approverLockHashes: []}}});
  jest.mocked(readAdminTipCapability).mockResolvedValue({available: true, unavailableReason: null, manifest: null});
  jest.mocked(adminNeedActions).mockReturnValue([{id: "actual-campaign", type: "campaign", title: "Needs review", description: "Not approved", at: 1700000000000, actionLabel: "Review", href: "/campaign-admin/actual"}]);
  jest.mocked(adminRecordedActivity).mockReturnValue([{id: "actual-record", kind: "campaign", title: "Actual update", description: "Recorded timestamp", at: 1700000000000}]);
  jest.mocked(readAdminFunding).mockResolvedValue({campaignCkbShannons: 0n, tippingCkbShannons: 0n, assets: [], campaignHistory: null, tippingHistory: null, historyUnavailableReason: "History unavailable"});
  jest.mocked(readAdminOverviewMetrics).mockResolvedValue(periods());
});

it("keeps activity links on a failed badge scan, retries just that scan and drops them on disconnect", async () => {
  const build = jest.mocked(makeProfileReadScope).getMockImplementation()!;
  jest.mocked(makeProfileReadScope).mockImplementation((...args) => {
    const scope = build(...args);
    scope.protocol.protocol_config.achievement_type_hashes = [h("d")];
    return scope;
  });
  jest.mocked(readAdminOverviewMetrics).mockResolvedValue(periods({...metrics,
    registrations: [{userId:h("1"),typeHash:h("3"),name:"QA member",at:1700000000001}]}));
  jest.mocked(readAdminAchievements).mockRejectedValueOnce(new Error("unavailable")).mockResolvedValueOnce([
    {title:"First submission",claims:[{id:"claim",receiverTypeHash:h("3"),grantedAt:1700000000002}]} as AdminAchievement,
  ]);
  const {result,rerender} = setup();
  await waitFor(() => expect(result.current.activity.error).toMatch(/badge activity/i));
  expect(result.current.activity.data?.map(item => item.kind)).toEqual(["user", "campaign"]);
  expect(result.current.actions.error).toBeNull();
  act(() => result.current.onRetryActivity());
  await waitFor(() => expect(result.current.activity.data?.[0].kind).toBe("achievement"));
  expect(result.current.activity.error).toBeNull();
  expect(readAdminCurrentSnapshot).toHaveBeenCalledTimes(1);
  expect(readAdminOverviewMetrics).toHaveBeenCalledTimes(1);
  expect(readAdminAchievements).toHaveBeenCalledTimes(2);
  mockSigner = undefined;
  rerender();
  expect(result.current.activity.data).toBeNull();
});

function tipSnapshot(start: number, durations: Array<number | null>) {
  jest.mocked(makeProfileReadScope).mockImplementation(jest.requireActual("../profile-model").makeProfileReadScope);
  const {scope, protocolCell, address, lock} = adminUsersFixture();
  mockProtocolCell = protocolCell;
  jest.mocked(mockSigner!.getRecommendedAddressObj).mockResolvedValue(address);
  const tippings = durations.map((duration, index) => {
    const id = h(String(index + 1));
    const type = ccc.Script.from({codeHash: h("7"), hashType: "type",
      args: ccc.hexFrom(ConnectedTypeID.encode({type_id: id, connected_key: scope.protocolHash}))});
    const outputData = ccc.hexFrom(TippingData.encode({
      target_lock_hash: h("1"), proposer_lock_hash: h("2"), supporter_lock_hashes: index ? [h("e")] : [],
      metadata: {contribution_title: "Tip " + index, short_description: "", long_description: "",
        contribution_type_tags: duration === null ? [] : ["ckboost:expiration-seconds:" + duration], creation_timestamp: start},
      rewards: {ckb_amount: 10n, points_amount: 0n, udt_assets: [], nft_assets: []},
      status: index ? "approved" : "created", granted_at: 0n,
    }));
    const cell = ccc.Cell.from({outPoint: {txHash: id, index: 0}, cellOutput: {capacity: 100000000000n, lock, type}, outputData});
    return {id, cell, data: TippingData.decode(outputData)};
  });
  jest.mocked(readAdminCurrentSnapshot).mockResolvedValue({protocolTypeHash: scope.protocolHash, campaigns: [], tippings});
  jest.mocked(adminNeedActions).mockImplementation(jest.requireActual("../admin-overview-model").adminNeedActions);
  jest.mocked(adminRecordedActivity).mockImplementation(jest.requireActual("../admin-overview-model").adminRecordedActivity);
}

describe("Tipping in Need Action", () => {
  it("expires consecutive local and verified policy deadlines without refetching or deleting history", async () => {
    jest.useFakeTimers();
    try {
      const start = Date.now();
      tipSnapshot(start, [2, null, 0]);
      const {result, unmount} = setup();
      const tips = () => result.current.actions.data?.map(item => item.title);
      await waitFor(() => expect(tips()).toEqual(["Tip 0", "Tip 1", "Tip 2"]));
      act(() => jest.advanceTimersByTime(start + 1999 - Date.now()));
      expect(tips()).toHaveLength(3);
      act(() => jest.advanceTimersByTime(1));
      expect(tips()).toEqual(["Tip 1", "Tip 2"]);
      act(() => jest.advanceTimersByTime(2000));
      expect(tips()).toEqual(["Tip 2"]);
      expect(result.current.activity.data).toHaveLength(3);
      for (const read of [readAdminRegistry, readAdminTipCapability, readAdminCurrentSnapshot, readAdminFunding, readAdminOverviewMetrics])
        expect(read).toHaveBeenCalledTimes(1);
      unmount();
    } finally {jest.useRealTimers();}
  });
  it("uses the protocol lifetime when the registry lacks a paired deployment", async () => {
    tipSnapshot(Date.now() - 10_000, [null]);
    jest.mocked(readAdminTipCapability).mockResolvedValue({available: false, unavailableReason: "No paired code", manifest: null});
    const {result} = setup();
    await waitFor(() => expect(result.current.actions.data).toHaveLength(1));
    expect(readAdminTipCapability).toHaveBeenCalledTimes(1);
  });
  it("isolates failed expiry policy reads and retries without reporting an empty queue", async () => {
    tipSnapshot(Date.now() - 10_000, [null]);
    jest.mocked(readAdminTipCapability).mockRejectedValueOnce(new Error("Policy check failed"));
    const {result} = setup();
    await waitFor(() => expect(result.current.actions.error).toBe("Policy check failed"));
    expect(result.current.actions.data).toBeNull();
    expect(result.current.activity.data).toHaveLength(1);
    expect(result.current.metrics.data).toEqual(metrics);
    expect(result.current.funding.data).not.toBeNull();
    act(() => result.current.onRetryActions());
    await waitFor(() => expect(result.current.actions.data).toEqual([]));
    expect(readAdminCurrentSnapshot).toHaveBeenCalledTimes(1);
  });
  it("removes cached rows immediately on account replacement and avoids policy reads for tagged tips", async () => {
    tipSnapshot(Date.now(), [3600]);
    let replaced!: () => void;
    mockSigner!.onReplaced = jest.fn(callback => {replaced = callback; return () => {};});
    const {result} = setup();
    await waitFor(() => expect(result.current.actions.data).toHaveLength(1));
    expect(readAdminRegistry).not.toHaveBeenCalled();
    const other = ccc.Address.fromScript({codeHash: h("8"), hashType: "type", args: "0xff"}, mockClient as ccc.Client);
    jest.mocked(mockSigner!.getRecommendedAddressObj).mockResolvedValue(other);
    act(() => replaced());
    expect(result.current.actions.data).toBeNull();
    await waitFor(() => expect(result.current.access).toBe("denied"));
    expect(result.current.activity.data).toBeNull();
    expect(readAdminCurrentSnapshot).toHaveBeenCalledTimes(1);
  });
});

describe("Admin overview authorization and independent data", () => {
  it("queries no overview records or historical metrics while disconnected", () => {
    mockSigner = undefined; mockSignerInfo = undefined;
    const {result} = setup(); expect(result.current.access).toBe("disconnected");
    expect(result.current.actions.data).toBeNull(); expect(readAdminCurrentSnapshot).not.toHaveBeenCalled(); expect(readAdminOverviewMetrics).not.toHaveBeenCalled();
  });
  it("ignores a provider role boolean and requires the actual current wallet in protocol Admin facts", async () => {
    mockSigner = signer("b"); mockSignerInfo = {signer: mockSigner};
    const {result} = setup(); await waitFor(() => expect(result.current.access).toBe("denied"));
    expect(readAdminCurrentSnapshot).not.toHaveBeenCalled(); expect(readAdminFunding).not.toHaveBeenCalled(); expect(readAdminOverviewMetrics).not.toHaveBeenCalled();
  });
  it("loads both histories independently and retains current funding when one cannot be verified", async () => {
    const pending = deferred<{at:number; value:bigint}[]>();
    jest.mocked(readAdminFunding).mockResolvedValueOnce({campaignCkbShannons:75n, tippingCkbShannons:8n, assets:[],
      campaignHistory:null, tippingHistory:null, historyUnavailableReason:"", nativeOutpoints:{campaign:["a:0"], tipping:["b:1"]}});
    jest.mocked(readAdminFundingSeries).mockImplementation(async (_scope,_snapshot,_funding,kind) => {
      if (kind === "campaign") return pending.promise;
      throw new Error("Unconfirmed");
    });
    const {result} = setup();
    await waitFor(() => expect(result.current.funding.data?.historyStatus).toEqual({campaign:"pending", tipping:"error"}));
    expect(result.current.funding.data?.tippingCkbShannons).toBe(8n);
    pending.resolve([{at:123, value:75n}]);
    await waitFor(() => expect(result.current.funding.data?.campaignHistory).toEqual([{at:123, value:75n}]));
    expect(result.current.funding.data?.tippingHistory).toBeNull();
    expect(result.current.funding.error).toBeNull();
  });
  it("shows current records and funding before slow historical proof completes", async () => {
    const slow = deferred<ReturnType<typeof periods>>(); jest.mocked(readAdminOverviewMetrics).mockReturnValue(slow.promise);
    const {result} = setup(); await waitFor(() => expect(result.current.funding.data?.campaignCkbShannons).toBe(0n));
    expect(result.current.access).toBe("allowed"); expect(result.current.actions.data).toHaveLength(1); expect(result.current.activity.data).toHaveLength(1);
    expect(result.current.metrics.loading).toBe(true); expect(result.current.metrics.data).toBeNull();
    await act(async () => slow.resolve(periods())); await waitFor(() => expect(result.current.metrics.data).toEqual(metrics));
  });
  it("changes the rolling period locally without reloading any history", async () => {
    const {result} = setup(); await waitFor(() => expect(result.current.metrics.data).toEqual(metrics));
    act(() => result.current.onPeriodChange("quarterly"));
    expect(result.current.metrics.data?.coverageNote).toBe("90 days");
    act(() => result.current.onPeriodChange("yearly"));
    expect(result.current.metrics.data?.coverageNote).toBe("365 days");
    expect(readAdminOverviewMetrics).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(result.current.funding.data?.campaignCkbShannons).toBe(0n));
    expect(readAdminCurrentSnapshot).toHaveBeenCalledTimes(1); expect(readAdminFunding).toHaveBeenCalledTimes(1);
  });
  it("clears Admin data on wallet replacement and discards the old wallet's late records", async () => {
    const old = deferred<AdminCurrentSnapshot>(); jest.mocked(readAdminCurrentSnapshot).mockReturnValue(old.promise);
    const {result, rerender} = setup(); await waitFor(() => expect(readAdminCurrentSnapshot).toHaveBeenCalledTimes(1));
    mockSigner = signer("b"); mockSignerInfo = {signer: mockSigner}; rerender();
    expect(result.current.actions.data).toBeNull(); expect(result.current.funding.data).toBeNull();
    await waitFor(() => expect(result.current.access).toBe("denied"));
    await act(async () => old.resolve(snapshot));
    expect(result.current.access).toBe("denied"); expect(result.current.actions.data).toBeNull(); expect(readAdminFunding).not.toHaveBeenCalled();
    mockSigner = undefined; mockSignerInfo = undefined; rerender(); expect(result.current.access).toBe("disconnected");
  });
  it("discards pending Admin records when the same Signer starts returning another account", async () => {
    const old = deferred<AdminCurrentSnapshot>(); jest.mocked(readAdminCurrentSnapshot).mockReturnValue(old.promise);
    const {result} = setup(); await waitFor(() => expect(readAdminCurrentSnapshot).toHaveBeenCalledTimes(1));
    jest.mocked(mockSigner!.getRecommendedAddressObj).mockResolvedValue({script: {hash: () => h("b")}, toString: () => "ckt-b"} as Awaited<ReturnType<ccc.Signer["getRecommendedAddressObj"]>>);
    await act(async () => old.resolve(snapshot));
    await waitFor(() => expect(result.current.access).toBe("denied"));
    expect(result.current.actions.data).toBeNull(); expect(result.current.funding.data).toBeNull(); expect(result.current.activity.data).toBeNull();
    expect(readAdminFunding).not.toHaveBeenCalled(); expect(readAdminOverviewMetrics).not.toHaveBeenCalled();
  });
  it("scopes cached data to the client and protocol snapshot, including Admin revocation", async () => {
    const {result, rerender} = setup(); await waitFor(() => expect(result.current.metrics.data).toEqual(metrics));
    jest.mocked(makeProfileReadScope).mockImplementation((_client, protocolCell, address) => ({client: mockClient, protocolCell, walletLock: address.script, lockHash: address.script.hash(), protocolHash: h("2"), protocol: {protocol_config: {admin_lock_hash_vec: []}}} as unknown as ProfileReadScope));
    mockWalletClient = {}; mockProtocolCell = {...(mockProtocolCell as object), outputData: "0x01"}; rerender();
    expect(result.current.actions.data).toBeNull(); expect(result.current.metrics.data).toBeNull();
    await waitFor(() => expect(result.current.access).toBe("denied"));
  });
  it("does not replace funding errors with zero or block the other current sections", async () => {
    jest.mocked(readAdminFunding).mockRejectedValue(new Error("Funding indexer unavailable"));
    const {result} = setup(); await waitFor(() => expect(result.current.funding.error).toBe("Funding indexer unavailable"));
    expect(result.current.funding.data).toBeNull(); expect(result.current.actions.data).toHaveLength(1); expect(result.current.metrics.data).toEqual(metrics);
  });
  it("propagates current record failures and never fabricates a zero-action or zero-funding snapshot", async () => {
    jest.mocked(readAdminCurrentSnapshot).mockRejectedValue(new Error("Campaign scope invalid"));
    const {result} = setup(); await waitFor(() => expect(result.current.actions.error).toBe("Campaign scope invalid"));
    expect(result.current.actions.data).toBeNull(); expect(result.current.funding.data).toBeNull(); expect(result.current.metrics.data).toBeNull();
    expect(readAdminFunding).not.toHaveBeenCalled(); expect(readAdminOverviewMetrics).not.toHaveBeenCalled();
  });
});

function tabHarness(initiallyVisible = true) {
  const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
  const latest = React.createRef<ReturnType<typeof useAdminOverview>>();
  function View() {
    const overview = useSessionOverview();
    React.useImperativeHandle(latest, () => overview);
    return null;
  }
  const tree = (visible: boolean) => {
    mockPath = visible ? "/revamp/admin" : "/revamp/admin/users";
    return <QueryClientProvider client={client}>
      <AdminListSession>{visible && <View/>}</AdminListSession>
    </QueryClientProvider>;
  };
  const {rerender, unmount} = render(tree(initiallyVisible));
  return {get current() {return latest.current!;}, show: (visible: boolean) => rerender(tree(visible)), unmount, client};
}

const funded = {campaignCkbShannons:75n, tippingCkbShannons:8n, assets:[],
  campaignHistory:null, tippingHistory:null, historyUnavailableReason:"", nativeOutpoints:{campaign:["a:0"], tipping:["b:1"]}};

it("starts on first visit, finishes dependent reads off-tab and restores the selected period immediately", async () => {
  const records = deferred<AdminCurrentSnapshot>();
  jest.mocked(readAdminCurrentSnapshot).mockReturnValueOnce(records.promise);
  jest.mocked(readAdminFunding).mockResolvedValue(funded);
  jest.mocked(readAdminFundingSeries).mockResolvedValue([]);
  const tab = tabHarness(false);
  await act(async () => {});
  expect(mockSigner!.getRecommendedAddressObj).not.toHaveBeenCalled();
  expect(readAdminCurrentSnapshot).not.toHaveBeenCalled();
  tab.show(true);
  await waitFor(() => expect(readAdminCurrentSnapshot).toHaveBeenCalledTimes(1));
  act(() => tab.current.onPeriodChange("quarterly"));
  tab.show(false);
  await act(async () => records.resolve(snapshot));
  await waitFor(() => expect(readAdminFundingSeries).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(tab.client.isFetching()).toBe(0));
  for (let i = 0; i < 3; i++) {
    tab.show(true);
    expect(tab.current.period).toBe("quarterly");
    expect(tab.current.metrics.data?.coverageNote).toBe("90 days");
    expect(tab.current.funding.data?.historyStatus).toEqual({campaign:"success", tipping:"success"});
    expect(tab.client.isFetching()).toBe(0);
    tab.show(false);
  }
  expect(readAdminOverviewMetrics).toHaveBeenCalledTimes(1);
  expect(readAdminCurrentSnapshot).toHaveBeenCalledTimes(1);
  expect(readAdminFundingSeries).toHaveBeenCalledTimes(2);
});

it("resets the period and avoids preloading a replacement wallet while away", async () => {
  const tab = tabHarness();
  await waitFor(() => expect(tab.current.metrics.data).toEqual(metrics));
  act(() => tab.current.onPeriodChange("yearly"));
  tab.show(false);
  mockSigner = signer("b");
  mockSignerInfo = {signer: mockSigner};
  tab.show(false);
  await act(async () => {});
  expect(mockSigner.getRecommendedAddressObj).not.toHaveBeenCalled();
  tab.show(true);
  expect(tab.current.period).toBe("weekly");
  expect(tab.current.metrics.data).toBeNull();
  await waitFor(() => expect(tab.current.access).toBe("denied"));
  expect(readAdminCurrentSnapshot).toHaveBeenCalledTimes(1);
});

it("reserves the metrics and balances on the first load and finishes a single scan across tab switches", async () => {
  const records = deferred<AdminCurrentSnapshot>();
  const slow = deferred<ReturnType<typeof periods>>();
  jest.mocked(readAdminCurrentSnapshot).mockReturnValueOnce(records.promise);
  jest.mocked(readAdminOverviewMetrics).mockReturnValueOnce(slow.promise);
  const tab = tabHarness();
  await waitFor(() => expect(tab.current.access).toBe("allowed"));
  expect(tab.current.metrics.loading).toBe(true);
  expect(tab.current.funding.loading).toBe(true);
  await act(async () => records.resolve(snapshot));
  await waitFor(() => expect(readAdminOverviewMetrics).toHaveBeenCalledTimes(1));
  tab.show(false);
  const signal = jest.mocked(readAdminOverviewMetrics).mock.calls[0][2];
  expect(signal?.aborted).toBe(false);
  tab.show(true);
  expect(tab.current.access).toBe("allowed");
  await act(async () => slow.resolve(periods()));
  await waitFor(() => expect(tab.current.metrics.data).toEqual(metrics));
  tab.show(false);
  tab.show(true);
  expect(tab.current.metrics.loading).toBe(false);
  expect(tab.current.metrics.data).toEqual(metrics);
  expect(readAdminOverviewMetrics).toHaveBeenCalledTimes(1);
  expect(readAdminCurrentSnapshot).toHaveBeenCalledTimes(1);
  expect(readAdminFunding).toHaveBeenCalledTimes(1);
});

it("cancels the departed session's pending reads when a wallet changes on another tab", async () => {
  let replaced!: () => void;
  mockSigner!.onReplaced = jest.fn(callback => {replaced = callback; return () => {};});
  jest.mocked(readAdminOverviewMetrics).mockReturnValueOnce(deferred<ReturnType<typeof periods>>().promise);
  const tab = tabHarness();
  await waitFor(() => expect(readAdminOverviewMetrics).toHaveBeenCalledTimes(1));
  const signal = jest.mocked(readAdminOverviewMetrics).mock.calls[0][2];
  tab.show(false);
  mockSigner!.getRecommendedAddressObj = signer("b").getRecommendedAddressObj;
  await act(async () => replaced());
  expect(signal?.aborted).toBe(true);
  tab.show(true);
  expect(tab.current.actions.data).toBeNull();
  await waitFor(() => expect(tab.current.access).toBe("denied"));
  expect(readAdminCurrentSnapshot).toHaveBeenCalledTimes(1);
});

it("keeps verified history during a fresh snapshot read and only replays a changed pool", async () => {
  jest.mocked(readAdminFunding).mockResolvedValue(funded);
  jest.mocked(readAdminFundingSeries).mockResolvedValue([]);
  const tab = tabHarness();
  await waitFor(() => expect(tab.current.funding.data?.historyStatus).toEqual({campaign:"success", tipping:"success"}));
  const now = Date.now();
  const clock = jest.spyOn(Date, "now").mockReturnValue(now + 31_000);
  try {
    tab.show(false);
    tab.show(true);
    expect(tab.current.metrics.loading).toBe(false);
    expect(tab.current.funding.loading).toBe(false);
    expect(tab.current.actions.loading).toBe(false);
    await waitFor(() => expect(readAdminCurrentSnapshot).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(tab.client.isFetching()).toBe(0));
    expect(readAdminFunding).toHaveBeenCalledTimes(2);
    expect(readAdminOverviewMetrics).toHaveBeenCalledTimes(1);
    expect(readAdminFundingSeries).toHaveBeenCalledTimes(2);
    jest.mocked(readAdminFunding).mockResolvedValue({...funded,nativeOutpoints:{campaign:["c:0"],tipping:["b:1"]}});
    act(() => tab.current.onRetryFunding());
    await waitFor(() => expect(readAdminFundingSeries).toHaveBeenCalledTimes(3));
    expect(jest.mocked(readAdminFundingSeries).mock.calls[2][3]).toBe("campaign");
    expect(readAdminOverviewMetrics).toHaveBeenCalledTimes(1);
  } finally {clock.mockRestore();}
});

it("recovers both registration metrics and activity with a single targeted retry", async () => {
  jest.mocked(readAdminOverviewMetrics).mockResolvedValueOnce(periods({...metrics,
    newUsers:{value:null, deltaPercent:null, retryable:true, unavailableReason:"The profile request timed out."}}))
    .mockResolvedValueOnce(periods({...metrics, newUsers:{value:1,deltaPercent:null},
      registrations:[{userId:h("1"),typeHash:h("3"),name:"Member",at:1700000000001}]}));
  const {result} = setup();
  await waitFor(() => expect(result.current.activity.error).toMatch(/registration history timed out/i));
  expect(result.current.activity.data?.[0].kind).toBe("campaign");
  act(() => { result.current.onRetryActivity(); result.current.onRetryMetrics(); });
  await waitFor(() => expect(result.current.activity.data?.[0].kind).toBe("user"));
  expect(result.current.activity.error).toBeNull();
  expect(result.current.metrics.data?.newUsers.value).toBe(1);
  expect(readAdminOverviewMetrics).toHaveBeenCalledTimes(2);
  expect(readAdminCurrentSnapshot).toHaveBeenCalledTimes(1);
  expect(readAdminFunding).toHaveBeenCalledTimes(1);
});

it("retries a failed series even when its funding outpoints did not change", async () => {
  jest.mocked(readAdminFunding).mockResolvedValue(funded);
  jest.mocked(readAdminFundingSeries).mockRejectedValueOnce(new Error("Unavailable")).mockResolvedValue([]);
  const {result} = setup();
  await waitFor(() => expect(result.current.funding.data?.historyStatus).toEqual({campaign:"error", tipping:"success"}));
  act(() => result.current.onRetryFunding());
  await waitFor(() => expect(result.current.funding.data?.historyStatus).toEqual({campaign:"success", tipping:"success"}));
  expect(readAdminFundingSeries).toHaveBeenCalledTimes(3);
  expect(readAdminFunding).toHaveBeenCalledTimes(1);
});

it("prioritizes registration over graph replay without holding up balances or blocking charts on failure", async () => {
  const gate = deferred<void>();
  jest.mocked(readAdminOverviewMetrics).mockImplementationOnce(async () => {
    await gate.promise;
    throw new Error("Overview history timed out.");
  });
  jest.mocked(readAdminFunding).mockResolvedValue(funded);
  jest.mocked(readAdminFundingSeries).mockResolvedValue([]);
  const {result} = setup();
  await waitFor(() => expect(result.current.funding.data?.campaignCkbShannons).toBe(75n));
  expect(result.current.funding.data?.historyStatus).toEqual({campaign:"pending",tipping:"pending"});
  expect(readAdminFundingSeries).not.toHaveBeenCalled();
  await act(async () => gate.resolve());
  await waitFor(() => expect(result.current.funding.data?.historyStatus).toEqual({campaign:"success",tipping:"success"}));
  expect(result.current.activity.error).toBe("Registration history timed out.");
  expect(readAdminFundingSeries).toHaveBeenCalledTimes(2);
});
