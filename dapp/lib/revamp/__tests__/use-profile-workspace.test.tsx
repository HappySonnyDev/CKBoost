import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, focusManager, hashKey } from "@tanstack/react-query";
import { useProfileWorkspace } from "../use-profile-workspace";
import {readTaskClaimHistory} from "../profile-task-history";
import {readWinnerClaimHistory} from "../profile-winner-history";
import { makeProfileReadScope, readProfileCampaigns, readProfileIdentity, readProfilePoints, readProfileRewards, type ProfileIdentity, type ProfileReadScope } from "../profile-model";
import { ccc } from "@ckb-ccc/connector-react";
import { ConnectedTypeID, UserData } from "ssri-ckboost/types";

let mockSigner: ccc.Signer | undefined;
let mockSignerInfo: object | undefined;
let mockWalletClient: object = {};
const mockReadClient = {};
const mockOpen = jest.fn();
const mockRefresh = jest.fn().mockResolvedValue(undefined);
let mockProtocolCell: unknown;
let mockProtocolLoading = false;
const mockUpdateName = jest.fn();
jest.mock("../profile-task-history", () => ({readTaskClaimHistory: jest.fn()}));
jest.mock("../profile-winner-history", () => ({readWinnerClaimHistory: jest.fn()}));
jest.mock("@ckb-ccc/connector-react", () => ({ccc: {...jest.requireActual("@ckb-ccc/core"), useSigner: () => mockSigner, useCcc: () => ({client: mockWalletClient, signerInfo: mockSignerInfo, open: mockOpen})}}));
jest.mock("@/lib/providers/protocol-provider", () => ({useProtocol: () => ({protocolCell: mockProtocolCell, isLoading: mockProtocolLoading, error: null, refreshProtocolData: mockRefresh})}));
jest.mock("@/lib/providers/pending-transaction-provider", () => ({usePendingTransactions: () => ({confirmationTarget: 0})}));
jest.mock("@/lib/ckb/current-deployment", () => ({currentDeployment: {getCurrentNetwork: () => "testnet"}}));
jest.mock("../discovery-read-client", () => ({getDiscoveryReadClient: () => mockReadClient}));
jest.mock("@/lib/services/user-service", () => ({UserService: jest.fn().mockImplementation(() => ({updateProfileDisplayName: mockUpdateName}))}));
jest.mock("../profile-model", () => ({...jest.requireActual("../profile-model"), makeProfileReadScope: jest.fn(), readProfileIdentity: jest.fn(), readProfilePoints: jest.fn(), readProfileCampaigns: jest.fn(), readProfileRewards: jest.fn()}));
const h = (value: string) => `0x${value.repeat(64)}` as ccc.Hex;
function deferred<T>() {let resolve!: (value: T) => void; let reject!: (reason?: unknown) => void; const promise = new Promise<T>((yes, no) => {resolve = yes; reject = no;}); return {promise, resolve, reject};}
function signer(letter: string) {
  const address = {script: {hash: () => h(letter)}, toString: () => `ckt-${letter}`};
  return {getRecommendedAddressObj: jest.fn().mockResolvedValue(address), client: {waitTransaction: jest.fn().mockResolvedValue({transaction: {}})}} as unknown as ccc.Signer;
}
function identity(scope: ProfileReadScope, name = "Old name"): ProfileIdentity {
  return {address: scope.address, lockHash: scope.lockHash, userTypeId: h("d"), displayName: name, lastActiveAt: 1700000000000, verifiedTelegram: false,
    userCell: {outPoint: {txHash: h("e"), index: 0}} as unknown as ccc.Cell, user: {submission_records: []} as unknown as ProfileIdentity["user"]};
}
function actualCellIdentity(scope:ProfileReadScope,index:bigint):ProfileIdentity {
  const user=UserData.decode(UserData.encode({verification_data:{telegram_personal_chat_id:0,identity_verification_data:[]},total_points_earned:0,last_activity_timestamp:1700000000,submission_records:[],profile_data:[],last_bonus_streak_at:0}));
  const userCell=ccc.Cell.from({outPoint:{txHash:h("e"),index},cellOutput:{capacity:100000000000n,lock:scope.walletLock,type:{codeHash:h("6"),hashType:"type",args:ccc.hexFrom(ConnectedTypeID.encode({type_id:h("d"),connected_key:scope.protocolHash}))}},outputData:ccc.hexFrom(UserData.encode(user))});
  return {...identity(scope),user,userCell};
}
function actualAddressSigner(){
  const address=ccc.Address.fromScript({codeHash:h("9"),hashType:"type",args:`0x${"11".repeat(22)}`},{addressPrefix:"ckt"} as ccc.Client),base=signer("a"),sign=jest.fn(),send=jest.fn(),broadcast=jest.fn();
  mockSigner={...base,getRecommendedAddressObj:jest.fn().mockResolvedValue(address),signTransaction:sign,sendTransaction:send,client:{...base.client,sendTransaction:broadcast}} as unknown as ccc.Signer;mockSignerInfo={signer:mockSigner};return {address,sign,send,broadcast};
}
function setup() {
  const client = new QueryClient({defaultOptions: {queries: {retry: false, retryDelay: 0, gcTime: 0}}});
  const wrapper = ({children}: {children: React.ReactNode}) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return {...renderHook(() => useProfileWorkspace(), {wrapper}), client};
}
beforeEach(() => {
  jest.clearAllMocks();
  mockSigner = signer("a"); mockSignerInfo = {signer: mockSigner}; mockWalletClient = {}; mockProtocolLoading = false;
  mockProtocolCell = {outPoint: {txHash: h("1"), index: 0}, cellOutput: {type: {hash: () => h("2")}}, outputData: "0x00"};
  jest.mocked(makeProfileReadScope).mockImplementation((_client, cell, address) => ({client: mockReadClient, protocolCell: cell, address: address.toString(), walletLock: address.script, lockHash: address.script.hash(), protocolHash: h("2"), network: "testnet",
    protocol: {protocol_config: {admin_lock_hash_vec: [], script_code_hashes: {ckb_boost_user_type_code_hash: h("6")}}, endorsers_whitelist: []}} as unknown as ProfileReadScope));
  jest.mocked(readProfileIdentity).mockImplementation(async scope => identity(scope));
  jest.mocked(readProfilePoints).mockResolvedValue(3n);
  jest.mocked(readProfileCampaigns).mockResolvedValue({created: [], participated: [], activities: [], reviewerAssigned: false, approvedPoints: 0n});
  jest.mocked(readProfileRewards).mockResolvedValue([]);
  mockUpdateName.mockResolvedValue(h("f"));
});
afterEach(() => {jest.restoreAllMocks();});

describe("profile refresh timeouts", () => {
  beforeEach(() => { jest.useFakeTimers(); focusManager.setFocused(true); });
  afterEach(() => { focusManager.setFocused(undefined); jest.useRealTimers(); });
  const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
  async function returnToTab() {
    act(() => focusManager.setFocused(false));
    await advance(31_000);
    act(() => focusManager.setFocused(true));
  }
  async function loaded() {
    const wallet = actualAddressSigner();
    const view = setup();
    await waitFor(() => expect(view.result.current.campaigns.data).not.toBeNull());
    const addressRead = jest.mocked(mockSigner!.getRecommendedAddressObj).mockClear();
    return {...view, wallet, addressRead};
  }

  it("keeps the first wallet lookup failure visible without a background retry", async () => {
    const read = jest.mocked(mockSigner!.getRecommendedAddressObj);
    read.mockReturnValueOnce(deferred<ccc.Address>().promise);
    const {result} = setup();
    await advance(15_000);
    expect(result.current.status).toBe("error");
    expect(result.current.error).toMatch(/timed out/);
    expect(result.current.identity).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("reports an initial profile timeout when only the wallet address is known", async () => {
    jest.mocked(readProfileIdentity).mockReturnValueOnce(deferred<ProfileIdentity>().promise);
    const {result} = setup();
    await waitFor(() => expect(readProfileIdentity).toHaveBeenCalledTimes(1));
    await advance(22_000);
    expect(result.current.status).toBe("error");
    expect(result.current.error).toMatch(/timed out/);
    expect(result.current.identity).toBeNull();
    expect(readProfileIdentity).toHaveBeenCalledTimes(1);
  });

  it("silently retries a stale wallet check once without reloading the same profile", async () => {
    const {result, addressRead, wallet} = await loaded();
    const previous = result.current.identity;
    addressRead.mockReturnValueOnce(deferred<ccc.Address>().promise);
    await returnToTab();
    await advance(12_100);
    expect(result.current.error).toBeNull();
    expect(result.current.identity).toBe(previous);
    await advance(2_000);
    expect(addressRead).toHaveBeenCalledTimes(2);
    expect(result.current.scope?.lockHash).toBe(wallet.address.script.hash());
    expect(result.current.status).toBe("ready");
    expect(readProfileIdentity).toHaveBeenCalledTimes(1);
    expect(readProfileCampaigns).toHaveBeenCalledTimes(1);
  });

  it("keeps cached details after both deadlines but still checks the live wallet before writing", async () => {
    const {result, addressRead, wallet} = await loaded();
    addressRead.mockReturnValueOnce(deferred<ccc.Address>().promise).mockReturnValueOnce(deferred<ccc.Address>().promise);
    await returnToTab();
    await advance(60_000);
    expect(addressRead).toHaveBeenCalledTimes(2);
    expect(result.current).toMatchObject({status: "ready", error: null, identity: {displayName: "Old name"}, points: {data: 3n}});
    addressRead.mockResolvedValue(await signer("b").getRecommendedAddressObj());
    await act(async () => { await expect(result.current.onSaveName("New name")).rejects.toThrow(/account changed/); });
    expect(mockUpdateName).not.toHaveBeenCalled();
    expect(wallet.sign).not.toHaveBeenCalled();
    expect(wallet.send).not.toHaveBeenCalled();
    expect(wallet.broadcast).not.toHaveBeenCalled();
  });

  it("discards the previous profile on an in-place account switch during a timed-out recheck", async () => {
    const {address} = actualAddressSigner();
    let replaced!: () => void;
    Object.assign(mockSigner!, {onReplaced: (listener: () => void) => { replaced = listener; return () => {}; }});
    const {result} = setup();
    await waitFor(() => expect(result.current.campaigns.data).not.toBeNull());
    const slow = deferred<ccc.Address>();
    const read = jest.mocked(mockSigner!.getRecommendedAddressObj).mockClear()
      .mockReturnValueOnce(deferred<ccc.Address>().promise).mockReturnValueOnce(slow.promise);
    await returnToTab();
    await advance(12_100);
    expect(read).toHaveBeenCalledTimes(2);
    read.mockResolvedValue(await signer("b").getRecommendedAddressObj());
    act(() => replaced());
    expect(result.current.identity).toBeNull();
    expect(result.current.points.data).toBeNull();
    await waitFor(() => expect(result.current.identity?.lockHash).toBe(h("b")));
    slow.resolve(address);
    await advance(5_000);
    expect(result.current.identity?.lockHash).toBe(h("b"));
    expect(result.current.error).toBeNull();
  });

  it("requires a fresh address when the same connector reconnects", async () => {
    const {result, rerender, addressRead} = await loaded();
    const signerBefore = mockSigner;
    mockSigner = undefined;
    rerender();
    expect(result.current.status).toBe("disconnected");
    mockSigner = signerBefore;
    addressRead.mockReturnValueOnce(deferred<ccc.Address>().promise);
    rerender();
    expect(result.current.identity).toBeNull();
    await advance(13_000);
    expect(result.current.error).toMatch(/timed out/);
    expect(addressRead).toHaveBeenCalledTimes(1);
  });

  it("keeps the previous name during an identity timeout and catches up on the next focus", async () => {
    const {client, result} = await loaded();
    const identity = result.current.identity;
    const query = client.getQueryCache().getAll().find(entry => entry.state.data === identity)!;
    jest.mocked(readProfileIdentity).mockReturnValueOnce(deferred<ProfileIdentity>().promise)
      .mockReturnValueOnce(deferred<ProfileIdentity>().promise)
      .mockResolvedValueOnce({...identity!, displayName: "Updated name"});
    await act(async () => { void client.invalidateQueries({queryKey: query.queryKey, exact: true}); });
    await advance(45_000);
    expect(readProfileIdentity).toHaveBeenCalledTimes(3);
    expect(result.current.identity).toBe(identity);
    expect(result.current.error).toBeNull();
    await returnToTab();
    await waitFor(() => expect(result.current.identity?.displayName).toBe("Updated name"));
    expect(readProfileIdentity).toHaveBeenCalledTimes(4);
  });

  it("does not restore a disconnected wallet's cached profile if its next check times out", async () => {
    const {result, addressRead} = await loaded();
    addressRead.mockRejectedValueOnce(new Error("Wallet disconnected"));
    await returnToTab();
    await advance(2_000);
    expect(result.current.error).toBe("Wallet disconnected");
    expect(result.current.identity).toBeNull();
    addressRead.mockImplementation(() => deferred<ccc.Address>().promise);
    await returnToTab();
    await advance(30_000);
    expect(result.current.error).toBe("Wallet disconnected");
    expect(result.current.identity).toBeNull();
  });
});

describe("scoped profile workspace queries", () => {
  it("keeps a claim review when a focus recheck returns an equivalent CCC address, but drops it on account change", async () => {
    const {address} = actualAddressSigner();
    const {result, client} = setup();
    await waitFor(() => expect(result.current.scope?.lockHash).toBe(address.script.hash()));
    const initial = result.current.scope;
    const query = client.getQueryCache().getAll().find(entry => entry.queryKey.at(-1) === "scope")!;
    const refetch = async (args: string) => {
      const fresh = ccc.Address.fromScript({codeHash:h("9"), hashType:"type", args}, {addressPrefix:"ckt"} as ccc.Client);
      jest.mocked(mockSigner!.getRecommendedAddressObj).mockResolvedValue(fresh);
      await act(async () => { await client.refetchQueries({queryKey:query.queryKey, exact:true}); });
      return fresh;
    };
    const same = await refetch(address.script.args);
    expect(same.script).not.toBe(address.script);
    expect(client.getQueryData(query.queryKey)).toBe(initial);
    const other = await refetch("0x" + "22".repeat(22));
    await waitFor(() => expect(result.current.scope?.lockHash).toBe(other.script.hash()));
    expect(result.current.scope).not.toBe(initial);
  });

  it.each([0n,1n])("loads campaign data with a canonical BigInt CCC outpoint index %s without losing wallet scope",async index=>{
    const wallet=actualAddressSigner(),row={id:h("c"),title:"Existing approved QA campaign",questsSubmitted:1,pointsEarned:1n};
    jest.mocked(readProfileIdentity).mockImplementation(async scope=>actualCellIdentity(scope,index));
    jest.mocked(readProfileCampaigns).mockResolvedValue({participated:[row],created:[],activities:[],reviewerAssigned:false,approvedPoints:1n});
    // This is the exact failure in the old query key: real CCC OutPoint.index
    // is bigint and TanStack's default hash delegates to JSON.stringify.
    expect(()=>hashKey(["campaigns",h("e"),index])).toThrow(/BigInt/);
    const{result,client}=setup();await waitFor(()=>expect(result.current.campaigns.data?.participated).toEqual([row]));
    expect(result.current.status).toBe("ready");expect(result.current.identity?.userCell?.outPoint.index).toBe(index);expect(result.current.identity?.address).toBe(wallet.address.toString());expect(result.current.points.data).toBe(3n);
    const query=client.getQueryCache().getAll().find(query=>query.queryKey.at(-3)==="campaigns"&&query.queryKey.at(-2)===h("e"));expect(query).toBeDefined();expect(query!.queryKey.at(-1)).toBe(ccc.numToHex(index));expect(()=>hashKey(query!.queryKey)).not.toThrow();expect(query!.queryHash).toBe(hashKey(query!.queryKey));
    const [scope,subject]=jest.mocked(readProfileCampaigns).mock.calls[0];expect(scope.protocolHash).toBe(h("2"));expect(scope.network).toBe("testnet");expect(scope.lockHash).toBe(wallet.address.script.hash());expect(subject.userTypeId).toBe(h("d"));expect(subject.userCell).toBeInstanceOf(ccc.Cell);
    expect(wallet.sign).not.toHaveBeenCalled();expect(wallet.send).not.toHaveBeenCalled();expect(wallet.broadcast).not.toHaveBeenCalled();expect(mockUpdateName).not.toHaveBeenCalled();
  });
  it("uses a new campaign query for a changed CCC output index while retaining the same protocol and wallet",async()=>{
    const wallet=actualAddressSigner();jest.mocked(readProfileIdentity).mockImplementation(async scope=>actualCellIdentity(scope,0n));
    jest.mocked(readProfileCampaigns).mockImplementation(async(_scope,subject)=>({participated:[{id:h("c"),title:`Output ${subject.userCell!.outPoint.index}`,questsSubmitted:1,pointsEarned:1n}],created:[],activities:[],reviewerAssigned:false,approvedPoints:1n}));
    const{result,client}=setup();await waitFor(()=>expect(result.current.campaigns.data?.participated[0].title).toBe("Output 0"));const identityQuery=client.getQueryCache().getAll().find(query=>query.queryKey.at(-1)==="identity")!,first=client.getQueryCache().getAll().find(query=>query.queryKey.at(-3)==="campaigns"&&query.queryKey.at(-2)===h("e"))!,scope=jest.mocked(makeProfileReadScope).mock.results[0].value as ProfileReadScope;
    act(()=>{client.setQueryData(identityQuery.queryKey,actualCellIdentity(scope,1n));});await waitFor(()=>expect(result.current.campaigns.data?.participated[0].title).toBe("Output 1"));
    const second=client.getQueryCache().getAll().find(query=>query.queryKey.at(-3)==="campaigns"&&query.queryKey.at(-2)===h("e")&&query.queryKey.at(-1)==="0x1")!;expect(first.queryKey.at(-1)).toBe("0x0");expect(second.queryKey.at(-1)).toBe("0x1");expect(first.queryHash).not.toBe(second.queryHash);expect(first.queryKey.slice(0,-1)).toEqual(second.queryKey.slice(0,-1));expect(readProfileCampaigns).toHaveBeenCalledTimes(2);expect(result.current.identity?.lockHash).toBe(wallet.address.script.hash());expect(result.current.identity?.userTypeId).toBe(h("d"));expect(wallet.sign).not.toHaveBeenCalled();expect(wallet.send).not.toHaveBeenCalled();expect(wallet.broadcast).not.toHaveBeenCalled();
  });
  it("does not query profile or history while disconnected", () => {
    mockSigner = undefined; mockSignerInfo = undefined;
    const {result} = setup();
    expect(result.current.status).toBe("disconnected");
    expect(result.current.identity).toBeNull();
    expect(readProfileIdentity).not.toHaveBeenCalled(); expect(readProfileRewards).not.toHaveBeenCalled();
  });
  it("renders spendable Points independently while identity loads and leaves Rewards lazy", async () => {
    const pending = deferred<ProfileIdentity>();
    jest.mocked(readProfileIdentity).mockReturnValue(pending.promise);
    const {result} = setup();
    await waitFor(() => expect(result.current.points.data).toBe(3n));
    expect(result.current.status).toBe("loading"); expect(result.current.identity).toBeNull();
    expect(readProfileRewards).not.toHaveBeenCalled();
    const scope = jest.mocked(makeProfileReadScope).mock.results[0].value as ProfileReadScope;
    await act(async () => pending.resolve(identity(scope)));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    act(() => result.current.onTabChange("rewards"));
    await waitFor(() => expect(result.current.rewards.data).toEqual([]));
    expect(readProfileRewards).toHaveBeenCalledTimes(1);
  });
  it.each(["0", "1"])("loads both claim histories only on demand in isolated QA (%s)", async mode => {
    const old = process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
    process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = mode;
    try {
      jest.mocked(readTaskClaimHistory).mockResolvedValue([]);
      jest.mocked(readWinnerClaimHistory).mockResolvedValue([]);
      const {result} = setup();
      await waitFor(() => expect(result.current.status).toBe("ready"));
      expect(readTaskClaimHistory).not.toHaveBeenCalled();
      expect(readWinnerClaimHistory).not.toHaveBeenCalled();
      act(() => result.current.onTabChange("rewards"));
      await waitFor(() => expect(result.current.rewards.data).toEqual([]));
      if (mode === "1") {
        await waitFor(() => expect(result.current.winnerClaimHistory?.data).toEqual([]));
        expect(result.current.taskClaimHistory?.data).toEqual([]);
        act(() => result.current.onRetryWinnerHistory());
        await waitFor(() => expect(readWinnerClaimHistory).toHaveBeenCalledTimes(2));
        expect(readTaskClaimHistory).toHaveBeenCalledTimes(1);
        expect(readProfileRewards).toHaveBeenCalledTimes(1);
      } else {
        expect(readWinnerClaimHistory).not.toHaveBeenCalled();
        expect(readTaskClaimHistory).not.toHaveBeenCalled();
        expect(result.current.winnerClaimHistory).toBeUndefined();
      }
    } finally {
      if (old === undefined) delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
      else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = old;
    }
  });
  it("refreshes only this winner's points and histories even if the first reads are still loading", async () => {
    const old = process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
    process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = "1";
    const points = deferred<bigint>(), history = deferred<never[]>();
    try {
      jest.mocked(readProfilePoints).mockReturnValueOnce(points.promise).mockResolvedValue(7n);
      jest.mocked(readTaskClaimHistory).mockResolvedValue([]);
      jest.mocked(readWinnerClaimHistory).mockReturnValueOnce(history.promise).mockResolvedValue([]);
      const {result,rerender} = setup();
      await waitFor(() => expect(result.current.status).toBe("ready"));
      act(() => result.current.onTabChange("rewards"));
      await waitFor(() => expect(result.current.rewards.data).toEqual([]));
      expect(readWinnerClaimHistory).toHaveBeenCalledTimes(1);
      const confirmed = result.current.onWinnerConfirmed;
      act(() => confirmed());
      await waitFor(() => expect(readProfileRewards).toHaveBeenCalledTimes(2));
      expect(readProfilePoints).toHaveBeenCalledTimes(1);
      expect(readWinnerClaimHistory).toHaveBeenCalledTimes(1);
      await act(async () => {points.resolve(1n); history.reject(Error("Stale history read failed"));});
      await waitFor(() => expect(result.current.points.data).toEqual(7n));
      await waitFor(() => expect(result.current.winnerClaimHistory?.data).toEqual([]));
      expect(readWinnerClaimHistory).toHaveBeenCalledTimes(2);
      expect(readTaskClaimHistory).toHaveBeenCalledTimes(1);
      expect(readProfileCampaigns).toHaveBeenCalledTimes(1);
      mockSigner = signer("b"); mockSignerInfo = {signer: mockSigner}; rerender();
      await waitFor(() => expect(result.current.winnerClaimHistory?.data).toEqual([]));
      await act(async () => {confirmed();});
      expect(readProfilePoints).toHaveBeenCalledTimes(3);
      expect(readWinnerClaimHistory).toHaveBeenCalledTimes(3);
    } finally {
      points.resolve(1n); history.resolve([]);
      if (old === undefined) delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
      else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = old;
    }
  });
  it("clears the old wallet immediately and ignores its delayed queries after account replacement", async () => {
    const old = deferred<ProfileIdentity>();
    jest.mocked(readProfileIdentity).mockImplementation(scope => scope.lockHash === h("a") ? old.promise : Promise.resolve(identity(scope, "Wallet B")));
    jest.mocked(readProfilePoints).mockImplementation(async scope => scope.lockHash === h("a") ? 1n : 2n);
    const {result, rerender} = setup();
    await waitFor(() => expect(result.current.points.data).toBe(1n));
    mockSigner = signer("b"); mockSignerInfo = {signer: mockSigner}; rerender();
    expect(result.current.identity).toBeNull(); expect(result.current.points.data).toBeNull();
    await waitFor(() => expect(result.current.identity?.displayName).toBe("Wallet B"));
    const scope = jest.mocked(makeProfileReadScope).mock.results[0].value as ProfileReadScope;
    await act(async () => old.resolve(identity(scope, "Wallet A stale")));
    expect(result.current.identity?.displayName).toBe("Wallet B"); expect(result.current.points.data).toBe(2n);
    mockSigner = undefined; mockSignerInfo = undefined; rerender();
    expect(result.current.status).toBe("disconnected"); expect(result.current.identity).toBeNull(); expect(result.current.points.data).toBeNull();
  });
  it("treats client/protocol changes as a new scope even for the same wallet", async () => {
    const {result, rerender} = setup();
    await waitFor(() => expect(result.current.status).toBe("ready"));
    mockWalletClient = {};
    mockProtocolCell = {...(mockProtocolCell as object), outPoint: {txHash: h("3"), index: 0}};
    rerender();
    expect(result.current.identity).toBeNull(); expect(result.current.points.data).toBeNull();
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(readProfileIdentity).toHaveBeenCalledTimes(2);
  });
  it("separates a real no-user empty state from an unavailable Points balance", async () => {
    jest.mocked(readProfileIdentity).mockImplementation(async scope => ({...identity(scope), userCell: null, userTypeId: null, user: null, displayName: null}));
    jest.mocked(readProfilePoints).mockRejectedValue(new Error("Points indexer unavailable"));
    const {result,client} = setup();
    await waitFor(() => expect(result.current.status).toBe("no-user"));
    await waitFor(() => expect(result.current.points.error).toContain("Points indexer unavailable"));
    expect(result.current.points.data).toBeNull();
    await waitFor(() => expect(result.current.campaigns.data).toEqual({created: [], participated: []}));
    expect(result.current.identity?.userTypeId).toBeNull();
    const query=client.getQueryCache().getAll().find(query=>query.queryKey.at(-3)==="campaigns"&&query.queryKey.at(-2)==="no-user");expect(query!.queryKey.at(-1)).toBeNull();expect(()=>hashKey(query!.queryKey)).not.toThrow();
  });
});

describe("display name authorized transaction", () => {
  it("waits for committed confirmation and an indexed new name before reporting success", async () => {
    const confirmation = deferred<unknown>();
    jest.mocked(mockSigner!.client.waitTransaction).mockReturnValue(confirmation.promise as ReturnType<ccc.Client["waitTransaction"]>);
    const {result} = setup();
    await waitFor(() => expect(result.current.status).toBe("ready"));
    let save!: Promise<void>;
    act(() => {save = result.current.onSaveName("New name");});
    await waitFor(() => expect(result.current.nameOperation?.phase).toBe("confirming"));
    expect(result.current.identity?.displayName).toBe("Old name");
    expect(mockUpdateName).toHaveBeenCalledWith("New name", expect.any(Function));
    jest.mocked(readProfileIdentity).mockImplementation(async scope => identity(scope, "New name"));
    await act(async () => {confirmation.resolve({transaction: {}}); await save;});
    await waitFor(() => expect(result.current.identity?.displayName).toBe("New name"));
    expect(result.current.nameOperation?.phase).toBe("confirmed");
  });
  it("preserves the old display name on proxy or wallet failure", async () => {
    mockUpdateName.mockRejectedValue(new Error("Proxy validation unavailable"));
    const {result} = setup();
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => {await expect(result.current.onSaveName("New name")).rejects.toThrow("Proxy validation unavailable");});
    expect(result.current.nameOperation?.phase).toBe("error");
    expect(result.current.identity?.displayName).toBe("Old name");
    expect(mockSigner!.client.waitTransaction).not.toHaveBeenCalled();
  });
  it("rechecks the actual recommended lock before invoking any write service", async () => {
    const {result} = setup();
    await waitFor(() => expect(result.current.status).toBe("ready"));
    jest.mocked(mockSigner!.getRecommendedAddressObj).mockResolvedValue({script: {hash: () => h("b")}, toString: () => "ckt-b"} as unknown as ccc.Address);
    await act(async () => {await expect(result.current.onSaveName("New name")).rejects.toThrow(/account changed/);});
    expect(mockUpdateName).not.toHaveBeenCalled();
  });
  it("suppresses stale confirmation success after switching to a different wallet", async () => {
    const confirmation = deferred<unknown>();
    jest.mocked(mockSigner!.client.waitTransaction).mockReturnValue(confirmation.promise as ReturnType<ccc.Client["waitTransaction"]>);
    const {result, rerender} = setup(); await waitFor(() => expect(result.current.status).toBe("ready"));
    let save!: Promise<void>;
    act(() => {save = result.current.onSaveName("Wallet A renamed");});
    const outcome = save.catch(error => error);
    await waitFor(() => expect(result.current.nameOperation?.phase).toBe("confirming"));
    mockSigner = signer("b"); mockSignerInfo = {signer: mockSigner}; rerender();
    await waitFor(() => expect(result.current.identity?.address).toBe("ckt-b"));
    await act(async () => {confirmation.resolve({transaction: {}}); expect(await outcome).toBeInstanceOf(Error);});
    expect(result.current.identity?.displayName).toBe("Old name");
    expect(result.current.nameOperation).toBeNull();
  });
  it("retries confirmation of the same pending name without broadcasting a second transaction", async () => {
    jest.mocked(mockSigner!.client.waitTransaction).mockRejectedValueOnce(new Error("Confirmation timed out"));
    const {result} = setup(); await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => {await expect(result.current.onSaveName("New name")).rejects.toThrow("Confirmation timed out");});
    jest.mocked(readProfileIdentity).mockImplementation(async scope => identity(scope, "New name"));
    await act(async () => {await result.current.onSaveName("New name");});
    expect(mockUpdateName).toHaveBeenCalledTimes(1);
    expect(mockSigner!.client.waitTransaction).toHaveBeenCalledTimes(2);
    expect(result.current.nameOperation?.phase).toBe("confirmed");
  });
  it("cannot bypass pending transaction protection by refreshing or replacing the protocol outpoint", async () => {
    jest.mocked(mockSigner!.client.waitTransaction).mockRejectedValueOnce(new Error("Confirmation timed out"));
    const {result, rerender} = setup(); await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => {await expect(result.current.onSaveName("New name")).rejects.toThrow("Confirmation timed out");});
    act(() => result.current.onRetry());
    await waitFor(() => expect(result.current.status).toBe("ready"));
    mockProtocolCell = {...(mockProtocolCell as object), outPoint: {txHash: h("4"), index: 0}};
    rerender(); await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => {await expect(result.current.onSaveName("Different name")).rejects.toThrow(/still awaiting confirmation/);});
    jest.mocked(readProfileIdentity).mockImplementation(async scope => identity(scope, "New name"));
    await act(async () => {await result.current.onSaveName("New name");});
    expect(mockUpdateName).toHaveBeenCalledTimes(1);
  });
});
