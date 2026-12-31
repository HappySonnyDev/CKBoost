import React from "react";
import {act, renderHook, waitFor} from "@testing-library/react";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {ccc} from "@ckb-ccc/connector-react";
import {ProtocolData} from "ssri-ckboost/types";
import {useAdminUsers} from "../use-admin-users";
import {AdminListSession} from "../admin-list-session";
import {createContributorSigner} from "../contributor-transaction";
import {readDiscoveryProtocol} from "../discovery-cells";
import {adminUserFromCell, readAdminUser, readAdminUserJoinDates, readAdminUsers, type AdminUserRecord, type AdminUsersRegistryAdapter} from "../admin-users-model";
import {readProfileCampaigns, readProfilePoints, readProfileRewards} from "../profile-model";
import {readProfileBadges} from "../profile-badges";
import {adminUsersFixture, userHash as h} from "./admin-users-fixtures";

let mockFixture: ReturnType<typeof adminUsersFixture>, mockSigner: ccc.Signer | undefined, mockSignerInfo: object | undefined, mockProtocolCell: ccc.Cell, mockLatestCell: ccc.Cell;
let mockWalletClient: ccc.Client, mockProtocolLoading: boolean;
let mockRow: AdminUserRecord;
let mockQaRuntime: {network: string;protocol: {typeHash: string}} | null;
let mockWallet = {name: "Test wallet", icon: ""};
const mockRefresh = jest.fn().mockResolvedValue(undefined), mockOpen = jest.fn(), mockUpdate = jest.fn(), mockGetProtocolCell = jest.fn();
jest.mock("next/navigation", () => ({usePathname: () => "/revamp/admin/users"}));
jest.mock("../use-admin-overview", () => ({useAdminOverview: () => null}));
jest.mock("@ckb-ccc/connector-react", () => ({ccc: {...jest.requireActual("@ckb-ccc/core"), ClientPublicTestnet:jest.fn(), useSigner: () => mockSigner, useCcc: () => ({client: mockWalletClient, wallet: mockSigner && mockWallet, signerInfo: mockSignerInfo, open: mockOpen})}}));
jest.mock("@/lib/providers/protocol-provider", () => ({useProtocol: () => ({protocolCell: mockProtocolLoading ? null : mockProtocolCell, isLoading: mockProtocolLoading, error: null, refreshProtocolData: mockRefresh})}));
jest.mock("@/lib/providers/pending-transaction-provider", () => ({usePendingTransactions: () => ({confirmationTarget: 0})}));
jest.mock("@/lib/ckb/current-deployment", () => ({currentDeployment: {getCurrentNetwork: () => "testnet"}}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: () => mockQaRuntime}));
jest.mock("../discovery-read-client", () => ({getDiscoveryReadClient: () => mockFixture.client}));
jest.mock("../discovery-cells", () => ({...jest.requireActual("../discovery-cells"), readDiscoveryProtocol: jest.fn(async () => mockLatestCell)}));
jest.mock("../admin-users-model", () => ({...jest.requireActual("../admin-users-model"), readAdminUsers: jest.fn(), readAdminUser: jest.fn(), readAdminUserJoinDates: jest.fn()}));
jest.mock("../profile-model", () => ({...jest.requireActual("../profile-model"), readProfileCampaigns: jest.fn(), readProfilePoints: jest.fn(), readProfileRewards: jest.fn()}));
jest.mock("../profile-badges", () => ({readProfileBadges: jest.fn()}));
jest.mock("@/lib/services/protocol-service", () => ({ProtocolService: jest.fn().mockImplementation((signer:ccc.Signer) => ({getProtocolCell: mockGetProtocolCell, updateProtocol: (data:unknown) => mockUpdate(data,signer)}))}));
function deferred<T>() {let resolve!: (value: T) => void; const promise = new Promise<T>(yes => {resolve = yes;}); return {promise, resolve};}
function setup(options: Parameters<typeof useAdminUsers>[0] = {}, withListSession = false) {
  const client = new QueryClient({defaultOptions: {queries: {retry: false, retryDelay: 0, gcTime: 0}}});
  const wrapper = ({children}: {children: React.ReactNode}) => (
    <QueryClientProvider client={client}>
      {withListSession ? <AdminListSession>{children}</AdminListSession> : children}
    </QueryClientProvider>
  );
  return renderHook(() => useAdminUsers(options), {wrapper});
}
beforeEach(() => {
  jest.clearAllMocks(); mockFixture = adminUsersFixture(); mockProtocolCell = mockFixture.protocolCell; mockLatestCell = mockProtocolCell;
  mockWalletClient = mockFixture.client; mockProtocolLoading = false;
  mockSigner = {client: {...mockFixture.client, waitTransaction: jest.fn().mockResolvedValue({})}, getRecommendedAddressObj: jest.fn().mockResolvedValue(mockFixture.address)} as unknown as ccc.Signer; mockSignerInfo = {name: "CKB", signer: mockSigner};
  mockRow = adminUserFromCell(mockFixture.scope, mockFixture.userCell());
  mockQaRuntime = {network: "testnet", protocol: {typeHash: mockFixture.scope.protocolHash}};
  jest.mocked(readAdminUsers).mockResolvedValue([mockRow]); jest.mocked(readAdminUser).mockResolvedValue(mockRow); jest.mocked(readAdminUserJoinDates).mockResolvedValue({[mockRow.id]: {at: null, error: "No verified birth"}});
  jest.mocked(readProfilePoints).mockResolvedValue(3n); jest.mocked(readProfileCampaigns).mockResolvedValue({participated: [], created: [], activities: [], reviewerAssigned: false, approvedPoints: 0n}); jest.mocked(readProfileRewards).mockResolvedValue([]); jest.mocked(readProfileBadges).mockResolvedValue({definitionsStatus:"not-configured", badges: [], eligibilityUnavailableReason: null});
  mockGetProtocolCell.mockImplementation(async () => mockLatestCell); mockUpdate.mockImplementation(async data => {mockLatestCell = ccc.Cell.from({...mockProtocolCell, outPoint: {txHash: h("d"), index: 0}, outputData: ccc.hexFrom(ProtocolData.encode(data))}); return h("d");});
});
describe("Admin Users access and query scope", () => {
  it("reads nothing while disconnected or when the actual wallet is not an Admin", async () => {
    mockSigner = undefined; mockSignerInfo = undefined; const first = setup(); expect(first.result.current.access).toBe("disconnected"); expect(readAdminUsers).not.toHaveBeenCalled(); first.unmount();
    mockSigner = {getRecommendedAddressObj: jest.fn().mockResolvedValue(ccc.Address.fromScript({...mockFixture.lock, args: "0x99"}, mockFixture.client))} as unknown as ccc.Signer; mockSignerInfo = {signer: mockSigner};
    const second = setup(); await waitFor(() => expect(second.result.current.access).toBe("denied")); expect(readAdminUsers).not.toHaveBeenCalled(); expect(readAdminUserJoinDates).not.toHaveBeenCalled();
  });
  it("does not load profile history for the directory and does not block rows on birth proofs", async () => {
    jest.mocked(readAdminUserJoinDates).mockReturnValue(deferred<Awaited<ReturnType<typeof readAdminUserJoinDates>>>().promise);
    const {result} = setup(); await waitFor(() => expect(result.current.visible).toHaveLength(1)); expect(result.current.joined.loading).toBe(true);
    expect(readProfileCampaigns).not.toHaveBeenCalled(); expect(readProfileRewards).not.toHaveBeenCalled(); expect(readProfilePoints).not.toHaveBeenCalled();
  });
  it("sorts the entire filtered directory before pagination, batching proofs only on explicit join sorting", async () => {
    const rows = Array.from({length: 23}, (_, i) => ({...mockRow, id: (`0x${i.toString(16).padStart(64, "0")}` as ccc.Hex), displayName: i === 22 ? "Excluded" : "Team " + i,
      recordedPoints: BigInt(i), lastActiveAt: 100 - i}));
    jest.mocked(readAdminUsers).mockResolvedValue(rows);
    const dates = jest.mocked(readAdminUserJoinDates).mockImplementation(async (_, records) =>
      Object.fromEntries(records.map(row => [row.id, {at: Number(row.recordedPoints), error: null}])));
    const {result} = setup();
    await waitFor(() => expect(result.current.joined.data).not.toBeNull());
    expect(dates.mock.calls[0][1]).toHaveLength(20);
    act(() => result.current.onSearch("team"));
    act(() => result.current.onPage(1));
    expect(result.current.page).toBe(1);
    act(() => result.current.onSort("points"));
    expect(result.current.page).toBe(0);
    expect(result.current.visible[0].id).toBe(rows[21].id);
    act(() => result.current.onSort("points"));
    expect(result.current.visible[0].id).toBe(rows[0].id);
    await waitFor(() => expect(result.current.joined.data).not.toBeNull());
    dates.mockClear();
    act(() => result.current.onSort("joined"));
    await waitFor(() => expect(result.current.visible[0]?.id).toBe(rows[21].id));
    expect(dates.mock.calls.map(call => call[1].length)).toEqual([20, 2]);
    expect(dates.mock.calls.flatMap(call => call[1].map(row => row.id))).toEqual(rows.slice(0, 22).map(row => row.id));
    act(() => result.current.onPage(1));
    expect(result.current.visible.map(row => row.id)).toEqual([rows[1].id, rows[0].id]);
    act(() => result.current.onSort("joined"));
    expect(result.current.page).toBe(0);
    expect(result.current.visible[0].id).toBe(rows[0].id);
    expect(dates).toHaveBeenCalledTimes(2);
    expect(mockUpdate).not.toHaveBeenCalled();
  });
  it("reads the exact target once and loads Rewards only on demand for that target", async () => {
    const {result} = setup({userId: mockRow.id}); await waitFor(() => expect(result.current.points.data).toBe(3n)); expect(readAdminUser).toHaveBeenCalledTimes(1); expect(readAdminUsers).not.toHaveBeenCalled(); expect(readProfileRewards).not.toHaveBeenCalled();
    expect(jest.mocked(readProfilePoints).mock.calls[0][0].lockHash).toBe(mockRow.lockHash);
    act(() => result.current.onTabChange("rewards")); await waitFor(() => expect(result.current.rewards.data).toEqual([])); expect(jest.mocked(readProfileRewards).mock.calls[0][0].address).toBe(mockRow.address);
  });
  it("clears old pending results when the same Signer changes its account", async () => {
    const old = deferred<AdminUserRecord[]>(); jest.mocked(readAdminUsers).mockReturnValue(old.promise); const {result} = setup(); await waitFor(() => expect(readAdminUsers).toHaveBeenCalledTimes(1));
    jest.mocked(mockSigner!.getRecommendedAddressObj).mockResolvedValue(ccc.Address.fromScript({...mockFixture.lock, args: "0x99"}, mockFixture.client));
    await act(async () => old.resolve([mockRow])); await waitFor(() => expect(result.current.access).toBe("denied")); expect(result.current.visible).toEqual([]); expect(result.current.users.data).toBeNull(); expect(readAdminUserJoinDates).not.toHaveBeenCalled();
  });
  it("keeps manual status unknown until a protocol-matching registry is available", async () => {
    const adapter: AdminUsersRegistryAdapter = {read: jest.fn().mockResolvedValue({protocolTypeHash: h("f"), available: true, unavailableReason: null, attestations: []}), save: jest.fn()};
    const {result} = setup({registry: adapter}); await waitFor(() => expect(result.current.users.error).toMatch(/another protocol/)); expect(result.current.users.data).toBeNull(); expect(adapter.save).not.toHaveBeenCalled();
  });
  it("uses the same isolated client from the verification preview through the registry handoff", async () => {
    const reader = {addressPrefix:"ckt", getTipHeader:jest.fn().mockResolvedValue({number:42n})} as unknown as ccc.ClientPublicTestnet;
    jest.mocked(ccc.ClientPublicTestnet).mockImplementationOnce(() => reader);
    const adapter: AdminUsersRegistryAdapter = {
      read:jest.fn().mockResolvedValue({protocolTypeHash:mockFixture.scope.protocolHash, available:true, unavailableReason:null, attestations:[]}),
      save:jest.fn().mockResolvedValue({transactionHash:h("e")}),
    };
    const {result} = setup({registry:adapter});
    await waitFor(() => expect(result.current.manualAvailable).toBe(true));
    await act(async () => result.current.verifyIdentity(mockRow));
    expect(jest.mocked(readDiscoveryProtocol).mock.calls[0][0]).toBe(reader);
    expect(jest.mocked(readAdminUser).mock.calls[0][0].client).toBe(reader);
    expect(jest.mocked(adapter.save).mock.calls[0][0].client).toBe(reader);
    expect(result.current.operation?.phase).toBe("confirmed");
  });
  it("blocks manual saves on an unavailable deployment and never calls legacy User mutation", async () => {
    const {result} = setup(); await waitFor(() => expect(result.current.visible).toHaveLength(1)); expect(result.current.visible[0].manual).toBeNull();
    await expect(result.current.verifyIdentity(mockRow)).rejects.toThrow(/not ready yet/); expect(mockUpdate).not.toHaveBeenCalled();
  });
});
describe.each(["list", "detail"])("manual verification from the Users %s", view => {
  const list = view === "list";
  async function openVerification() {
    // The reported case is an Admin verifying their own Telegram-verified profile.
    mockRow = adminUserFromCell(mockFixture.scope, mockFixture.userCell(h("b"), mockFixture.lock));
    jest.mocked(readAdminUsers).mockResolvedValue([mockRow]);
    jest.mocked(readAdminUser).mockResolvedValue(mockRow);
    jest.mocked(ccc.ClientPublicTestnet).mockImplementationOnce(() => ({
      addressPrefix: "ckt", getTipHeader: jest.fn().mockResolvedValue({number: 42n}),
    }) as unknown as ccc.ClientPublicTestnet);
    const listeners = new Set<() => void>();
    const signature = deferred<void>();
    const broadcast = jest.fn().mockResolvedValue(h("e"));
    mockSigner!.client.sendTransaction = broadcast;
    const prompt = jest.fn(async function (this: ccc.Signer, tx: ccc.TransactionLike) {
      await signature.promise;
      return this.client.sendTransaction(tx);
    });
    Object.assign(mockSigner!, {
      provider: {},
      sendTransaction: prompt,
      onReplaced(listener: () => void) {
        listeners.add(listener);
        return () => {listeners.delete(listener);};
      },
    });
    const registry: AdminUsersRegistryAdapter = {
      read: jest.fn().mockResolvedValue({protocolTypeHash: mockFixture.scope.protocolHash, available: true, unavailableReason: null, attestations: []}),
      async save(_scope, signer, _payload, guard, stage) {
        // Exercise the real check immediately before the client would broadcast.
        const checked = createContributorSigner(signer, guard, () => stage?.("submitting"));
        stage?.("wallet");
        const transactionHash = await checked.sendTransaction(ccc.Transaction.from({}));
        stage?.("confirming");
        return {transactionHash};
      },
    };
    const hook = setup({registry, userId: list ? undefined : mockRow.id}, list);
    await waitFor(() => {
      expect(hook.result.current.manualAvailable).toBe(true);
      expect(hook.result.current.visible[0]?.lockHash).toBe(mockFixture.lock.hash());
    });
    return {...hook, signature, broadcast, prompt, listeners};
  }

  function replaceSigner(address: ccc.Address) {
    mockSigner = Object.assign({}, mockSigner!, {getRecommendedAddressObj: jest.fn().mockResolvedValue(address)});
    mockSignerInfo = {name: "CKB", signer: mockSigner};
  }
  function disconnect() {mockSigner = undefined; mockSignerInfo = undefined;}
  function switchClient() {mockWalletClient = Object.assign({}, mockFixture.client);}
  function replaceOutpoint() {
    mockProtocolCell = ccc.Cell.from({...mockProtocolCell, outPoint: {txHash: h("3"), index: 0}});
  }
  // Both fixture addresses have Admin access. A different Admin cannot finish
  // a signature requested for the first one.
  const changes: {event: string; allow: boolean; restore?: boolean; change: (listeners: Set<() => void>) => void}[] = [
    {event: "signerInfo is rebuilt", allow: true, change: () => {mockSignerInfo = {name: "CKB", signer: mockSigner};}},
    {event: "the same wallet rebuilds its signer", allow: true, change: () => replaceSigner(mockFixture.address)},
    {event: "CCC rebuilds the wallet and signer with the same provider", allow: true, change: () => {
      mockWallet = {...mockWallet};
      replaceSigner(mockFixture.address);
    }},
    {event: "a different provider reports the same wallet name and address", allow: false, change: () => {
      mockWallet = {...mockWallet};
      replaceSigner(mockFixture.address);
      Object.assign(mockSigner!, {provider: {}});
    }},
    {event: "the signer changes accounts in place", allow: false, change: () => {
      jest.mocked(mockSigner!.getRecommendedAddressObj).mockResolvedValue(mockFixture.targetAddress);
    }},
    {event: "the replacement signer has another address", allow: false, change: () => replaceSigner(mockFixture.targetAddress)},
    {event: "the protocol outpoint changes", allow: false, change: replaceOutpoint},
    {event: "a different protocol outpoint is replaced by the original", allow: false, restore: true, change: replaceOutpoint},
    {event: "the protocol data changes at the same outpoint", allow: false, change: () => {
      const data = {...mockFixture.protocol, last_updated: mockFixture.protocol.last_updated + 1};
      mockProtocolCell = ccc.Cell.from({...mockProtocolCell, outputData: ccc.hexFrom(ProtocolData.encode(data))});
    }},
    {event: "the wallet disconnects", allow: false, change: disconnect},
    {event: "the wallet disconnects and reconnects to the same account", allow: false, restore: true, change: disconnect},
    {event: "the connector switches client", allow: false, change: switchClient},
    {event: "the connector switches client and returns", allow: false, restore: true, change: switchClient},
  ];
  if (list) changes.push({event: "onReplaced fires for the same address", allow: true, change: listeners => {
    expect(listeners.size).toBeGreaterThan(0);
    for (const listener of [...listeners]) listener();
  }});

  it.each(changes)("checks the wallet before broadcast when $event", async ({allow, change, restore}) => {
    const {result, rerender, signature, broadcast, prompt, listeners} = await openVerification();
    let done!: Promise<void>;
    await act(async () => {done = result.current.verifyIdentity(mockRow);});
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(result.current.operation?.phase).toBe("signing");
    expect(broadcast).not.toHaveBeenCalled();
    const signer = mockSigner, info = mockSignerInfo;
    act(() => change(listeners));
    rerender();
    if (restore) {
      // Commit the intermediate state before switching back. React must see
      // the disconnect or protocol change while the signature is outstanding.
      mockSigner = signer; mockSignerInfo = info; mockWalletClient = mockFixture.client;
      mockProtocolLoading = false; mockProtocolCell = mockFixture.protocolCell;
      rerender();
    }
    await act(async () => {
      signature.resolve();
      if (allow) await done;
      else await expect(done).rejects.toThrow(/wallet|account|protocol|disconnect|client/i);
    });
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(broadcast).toHaveBeenCalledTimes(allow ? 1 : 0);
    if (allow) {
      await waitFor(() => expect(result.current.operation).toMatchObject({phase: "confirmed", verification: true, transactionHash: h("e")}));
    }
  });

  it("does not overwrite a new Admin's action when the previous signature returns", async () => {
    const {result, rerender, signature, broadcast} = await openVerification();
    let verification!: Promise<void>;
    await act(async () => {verification = result.current.verifyIdentity(mockRow);});
    replaceSigner(mockFixture.targetAddress);
    rerender();
    await waitFor(() => expect(result.current.viewerLockHash).toBe(mockFixture.targetLock.hash()));
    expect(result.current.operation).toBeNull();
    const plan = await result.current.previewAccess(mockRow.address, "member");
    const pending = deferred<ccc.Cell>();
    jest.mocked(readDiscoveryProtocol).mockReturnValueOnce(pending.promise);
    let change!: Promise<void>;
    await act(async () => {change = result.current.changeAccess(plan);});
    const operation = result.current.operation;
    expect(operation?.phase).toBe("preparing");
    await act(async () => {
      signature.resolve();
      await expect(verification).rejects.toThrow(/wallet/i);
    });
    expect(broadcast).not.toHaveBeenCalled();
    expect(result.current.operation).toEqual(operation);
    await act(async () => {
      pending.resolve(ccc.Cell.from({...mockLatestCell, outPoint: {txHash: h("6"), index: 0}}));
      await expect(change).rejects.toThrow(/changed after preview/);
    });
  });

  it("waits for the same protocol to finish reloading if the signature returns first", async () => {
    const {result, rerender, signature, broadcast, prompt} = await openVerification();
    let done!: Promise<void>;
    await act(async () => {done = result.current.verifyIdentity(mockRow);});
    expect(prompt).toHaveBeenCalledTimes(1);
    mockProtocolLoading = true;
    replaceSigner(mockFixture.address);
    rerender();
    expect(result.current.access).toBe("checking");
    await act(async () => {signature.resolve();});
    expect(broadcast).not.toHaveBeenCalled();
    mockProtocolLoading = false;
    mockProtocolCell = ccc.Cell.from({...mockFixture.protocolCell});
    rerender();
    await act(async () => {await done;});
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(broadcast).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(result.current.operation?.phase).toBe("confirmed"));
  });

  it("stops before signing if the fresh protocol no longer grants Admin access", async () => {
    const {result, prompt, broadcast} = await openVerification();
    const protocol = mockFixture.protocol;
    const config = {...protocol.protocol_config, admin_lock_hash_vec: [mockFixture.targetLock.hash()]};
    mockLatestCell = ccc.Cell.from({...mockProtocolCell, outPoint: {txHash: h("4"), index: 0},
      outputData: ccc.hexFrom(ProtocolData.encode({...protocol, protocol_config: config}))});
    await act(async () => {await expect(result.current.verifyIdentity(mockRow)).rejects.toThrow(/Admin access|protocol/i);});
    expect(prompt).not.toHaveBeenCalled();
    expect(broadcast).not.toHaveBeenCalled();
  });

  it("stops before signing when another User cell replaces the previewed outpoint", async () => {
    const {result, prompt, broadcast} = await openVerification();
    const cell = ccc.Cell.from({...mockRow.cell, outPoint: {txHash: h("c"), index: 0}});
    jest.mocked(readAdminUser).mockResolvedValue({...mockRow, cell});
    await act(async () => {await expect(result.current.verifyIdentity(mockRow)).rejects.toThrow(/user changed/i);});
    expect(prompt).not.toHaveBeenCalled();
    expect(broadcast).not.toHaveBeenCalled();
  });
});
describe("explicit confirmed access updates", () => {
  it("still invalidates role updates when the connector replaces signerInfo", async () => {
    const {result, rerender} = setup({}, true);
    await waitFor(() => expect(result.current.access).toBe("allowed"));
    const plan = await result.current.previewAccess(mockRow.address, "member");
    const pending = deferred<ccc.Cell>();
    jest.mocked(readDiscoveryProtocol).mockReturnValueOnce(pending.promise);
    let done!: Promise<void>;
    await act(async () => {done = result.current.changeAccess(plan);});
    mockSignerInfo = {name: "CKB", signer: mockSigner};
    rerender();
    await act(async () => {
      pending.resolve(mockLatestCell);
      await expect(done).rejects.toThrow(/wallet or protocol changed/i);
    });
    expect(mockUpdate).not.toHaveBeenCalled();
  });
  it("blocks role preview and writes outside the exact opt-in QA runtime", async () => {
    const {result} = setup(); await waitFor(() => expect(result.current.access).toBe("allowed"));
    mockQaRuntime = null; await expect(result.current.previewAccess(mockRow.address, "member")).rejects.toThrow(/isolated Testnet QA protocol/);
    mockQaRuntime = {network: "testnet", protocol: {typeHash: h("f")}}; await expect(result.current.previewAccess(mockRow.address, "member")).rejects.toThrow(/isolated Testnet QA protocol/); expect(mockUpdate).not.toHaveBeenCalled();
  });
  it("does not write during preview and resolves only after commitment and exact role readback", async () => {
    const confirmation = deferred<Awaited<ReturnType<ccc.Client["waitTransaction"]>>>(); jest.mocked(mockSigner!.client.waitTransaction).mockReturnValue(confirmation.promise);
    const {result} = setup(); await waitFor(() => expect(result.current.access).toBe("allowed")); const plan = await result.current.previewAccess(mockRow.address, "member"); expect(mockUpdate).not.toHaveBeenCalled(); expect(plan.changes).toEqual(["Revoke Platform admin access"]);
    let save!: Promise<void>; act(() => {save = result.current.changeAccess(plan);}); await waitFor(() => expect(result.current.operation?.phase).toBe("confirming")); expect(mockRefresh).not.toHaveBeenCalled();
    await act(async () => {confirmation.resolve({} as Awaited<ReturnType<ccc.Client["waitTransaction"]>>); await save;}); expect(mockUpdate).toHaveBeenCalledTimes(1); expect(mockRefresh).toHaveBeenCalledTimes(1); expect(result.current.operation?.phase).toBe("confirmed");
  });
  it("rejects an obsolete protocol preview before requesting a signature", async () => {
    const {result} = setup(); await waitFor(() => expect(result.current.access).toBe("allowed")); const plan = await result.current.previewAccess(mockRow.address, "member"); mockLatestCell = ccc.Cell.from({...mockProtocolCell, outPoint: {txHash: h("e"), index: 0}});
    await act(async () => {await expect(result.current.changeAccess(plan)).rejects.toThrow(/changed after preview/);}); expect(mockUpdate).not.toHaveBeenCalled();
  });
  it("retries confirmation of a pending transaction without sending another role update", async () => {
    jest.mocked(mockSigner!.client.waitTransaction).mockResolvedValueOnce(undefined).mockResolvedValueOnce({} as Awaited<ReturnType<ccc.Client["waitTransaction"]>>);
    const {result} = setup(); await waitFor(() => expect(result.current.access).toBe("allowed")); const plan = await result.current.previewAccess(mockRow.address, "member");
    await act(async () => {await expect(result.current.changeAccess(plan)).rejects.toThrow(/not confirmed/);});
    await act(async () => {await result.current.changeAccess(plan);}); expect(mockUpdate).toHaveBeenCalledTimes(1); expect(mockSigner!.client.waitTransaction).toHaveBeenCalledTimes(2);
  });
  it("keeps the exact access transaction attempt when the network loses its acknowledgement", async () => {
    const native=ccc.Cell.from({outPoint:{txHash:h("c"),index:0},cellOutput:{capacity:10000000000n,lock:mockFixture.lock},outputData:"0x"});let actual:ccc.Transaction|null=null;
    mockSigner!.client.getCell=jest.fn(async point=>ccc.OutPoint.from(point).eq(native.outPoint)?native:mockProtocolCell);
    mockSigner!.client.sendTransaction=jest.fn(async tx=>{actual=ccc.Transaction.from(tx);mockLatestCell=ccc.Cell.from({outPoint:{txHash:actual.hash(),index:0},cellOutput:actual.outputs[0],outputData:actual.outputsData[0]});throw Error("Acknowledgement lost");});
    mockSigner!.sendTransaction=jest.fn(async function(this:ccc.Signer,tx:ccc.TransactionLike){return this.client.sendTransaction(tx);});
    mockUpdate.mockImplementation(async(data,safe:ccc.Signer)=>safe.sendTransaction(ccc.Transaction.from({inputs:[{previousOutput:mockProtocolCell.outPoint},{previousOutput:native.outPoint}],outputs:[mockProtocolCell.cellOutput,{capacity:9900000000n,lock:mockFixture.lock}],outputsData:[ccc.hexFrom(ProtocolData.encode(data)),"0x"]})));
    const {result}=setup();await waitFor(()=>expect(result.current.access).toBe("allowed"));const plan=await result.current.previewAccess(mockRow.address,"member");
    await act(async()=>{await expect(result.current.changeAccess(plan)).rejects.toThrow(/Acknowledgement lost.*Pending transaction/);});expect(result.current.operation?.transactionHash).toBe(actual!.hash());
    await act(async()=>{await result.current.changeAccess(plan);});expect(mockUpdate).toHaveBeenCalledTimes(1);expect(mockSigner!.client.sendTransaction).toHaveBeenCalledTimes(1);
  });
});
