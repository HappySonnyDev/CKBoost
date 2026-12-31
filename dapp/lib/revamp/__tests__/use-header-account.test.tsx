import type { ReactNode } from "react";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ccc } from "@ckb-ccc/connector-react";
import { ProtocolData } from "ssri-ckboost/types";
import { readHeaderPointsBalance, useHeaderAccount, type HeaderAccountScope } from "../use-header-account";
import { AdminTabSession } from "../admin-tab-session";
import { walletProfileIdentityKey } from "../wallet-profile-cache";

jest.mock("next/navigation", () => ({usePathname: () => "/revamp/admin"}));
jest.mock("@ckb-ccc/connector-react", () => ({ccc: {
  Address: {fromScript: (script:unknown) => ({script})}, useSigner: jest.fn(), useCcc: jest.fn(), hexFrom: (value: string) => value,
  bytesFrom: (value: string) => Uint8Array.from(Buffer.from(value.slice(2), "hex")),
  numLeFromBytes: (bytes: Uint8Array) => Array.from(bytes).reduceRight((sum, byte) => sum * 256n + BigInt(byte), 0n),
}}));
jest.mock("ssri-ckboost/types", () => ({ProtocolData: {decode: (raw: string) => JSON.parse(raw)}}));

const mockClaims = jest.fn();
jest.mock("@/lib/ckb/claimable-pool", () => ({queryClaimablePools: (...args: unknown[]) => mockClaims(...args)}));
const mockIdentity=jest.fn(async (_scope:unknown,_signal:AbortSignal)=>({verifiedTelegram:true,displayName:"Contributor"}));
jest.mock("../qa-telegram",()=>({tippingVerificationHref:()=>null}));
jest.mock("../profile-model", () => ({
  withProfileDeadline:(read:(signal:AbortSignal)=>unknown,signal:AbortSignal)=>read(signal),
  makeProfileReadScope:(_client:unknown,_cell:unknown,owner:ccc.Address)=>({lockHash:owner.script.hash()}),
  readProfileIdentity:(scope:unknown,signal:AbortSignal)=>mockIdentity(scope,signal),
}));

const hash = (letter: string) => `0x${letter.repeat(64)}` as ccc.Hex;
const protocolHash = hash("a"), pointsCodeHash = hash("b"), ownerA = hash("c"), ownerB = hash("d");
const clients: QueryClient[] = [];
type Signer = NonNullable<ReturnType<typeof ccc.useSigner>>;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(complete => {resolve = complete;});
  return {promise, resolve};
}
function wallet(lockHash = ownerA, name = "walletaaaa") {
  const address = {script: {hash: () => lockHash}, toString: () => `ckt1${name}`};
  const signer = {getRecommendedAddressObj: jest.fn(async () => address)} as unknown as Signer;
  return {signer, address};
}
function protocol(hashValue = protocolHash, pointsHash: ccc.Hex | null = pointsCodeHash): ccc.Cell {
  return {cellOutput: {type: {hash: () => hashValue}}, outputData: JSON.stringify({protocol_config: {script_code_hashes: {ckb_boost_points_udt_type_code_hash: pointsHash}}})} as unknown as ccc.Cell;
}
function points(value: bigint, lockHash = ownerA, protocolValue = protocolHash): ccc.Cell {
  const bytes = value.toString(16).padStart(32, "0").match(/../g)!.reverse().join("");
  return {cellOutput: {lock: {hash: () => lockHash}, type: {codeHash: pointsCodeHash, hashType: "type", args: protocolValue}}, outputData: `0x${bytes}`} as unknown as ccc.Cell;
}
function client(cells: readonly ccc.Cell[] = []) {
  return {addressPrefix:"ckt",findCells: jest.fn(async function* () {for (const cell of cells) yield cell;})} as unknown as ccc.Client;
}
function connected(signer: Signer | undefined, rpc: ccc.Client) {
  jest.mocked(ccc.useSigner).mockReturnValue(signer);
  jest.mocked(ccc.useCcc).mockReturnValue({client: rpc} as ReturnType<typeof ccc.useCcc>);
}
function mount(scope: HeaderAccountScope = {protocolCell: protocol()}) {
  const queries = new QueryClient({defaultOptions: {queries: {retry: false}}});
  clients.push(queries);
  return renderHook(input => useHeaderAccount(input), {initialProps: scope, wrapper: ({children}: {children: ReactNode}) => <QueryClientProvider client={queries}>{children}</QueryClientProvider>});
}
beforeEach(() => {jest.clearAllMocks();jest.spyOn(ProtocolData,"decode").mockImplementation(raw=>JSON.parse(String(raw)));});
afterEach(() => {clients.splice(0).forEach(query => query.clear()); jest.restoreAllMocks();});

describe("lean header account", () => {
  it("uses the homepage identity in the menu but always refetches an explicit verification check", async () => {
    jest.replaceProperty(process, "env", {...process.env, NEXT_PUBLIC_CKBOOST_ISOLATED_QA:"1"});
    const owner = wallet(), rpc = client();
    const current = Object.assign(protocol(), {outPoint: {txHash:hash("1"), index:0n}});
    connected(owner.signer, rpc);
    mockClaims.mockResolvedValue({cells:[]});
    const queries = new QueryClient();
    clients.push(queries);
    const key = walletProfileIdentityKey(owner.signer, rpc, current, ownerA);
    queries.setQueryData(key, {lockHash:ownerA, displayName:"Home", verifiedTelegram:false});
    const {result} = renderHook(() => useHeaderAccount({protocolCell:current}, true), {
      wrapper: ({children}) => <QueryClientProvider client={queries}>{children}</QueryClientProvider>,
    });
    await waitFor(() => expect(result.current.profileName).toBe("Home"));
    expect(mockIdentity).not.toHaveBeenCalled();
    expect(result.current.verified).toBe(false);
    await act(async () => {await result.current.refreshVerification!();});
    await waitFor(() => expect(result.current.verified).toBe(true));
    expect(mockIdentity).toHaveBeenCalledTimes(1);
    expect(queries.getQueryData(key)).toMatchObject({displayName:"Contributor", verifiedTelegram:true});
  });

  it.each([["1", "verification"], ["0", true]] as const)(
    "keeps verification and non-QA reads separate (QA %s, details %s)", async (flag, mode) => {
      jest.replaceProperty(process, "env", {...process.env, NEXT_PUBLIC_CKBOOST_ISOLATED_QA:flag});
      const owner = wallet(), rpc = client();
      const current = Object.assign(protocol(), {outPoint: {txHash:hash("1"), index:0n}});
      connected(owner.signer, rpc);
      mockClaims.mockResolvedValue({cells:[]});
      const queries = new QueryClient();
      clients.push(queries);
      const key = walletProfileIdentityKey(owner.signer, rpc, current, ownerA);
      queries.setQueryData(key, {lockHash:ownerA, displayName:"Home", verifiedTelegram:false});
      const {result} = renderHook(() => useHeaderAccount({protocolCell:current}, mode), {
        wrapper: ({children}) => <QueryClientProvider client={queries}>{children}</QueryClientProvider>,
      });
      await waitFor(() => expect(result.current.profileName).toBe("Contributor"));
      expect(mockIdentity).toHaveBeenCalledTimes(1);
      expect(queries.getQueryData(key)).toMatchObject({displayName:"Home"});
    },
  );

  it("never shares a profile across accounts, clients, signers or protocol revisions", () => {
    const owner = wallet(), rpc = client();
    const cell = (i: bigint) => Object.assign(protocol(), {outPoint: {txHash:hash("1"), index:i}});
    const key = walletProfileIdentityKey(owner.signer, rpc, cell(0n), ownerA);
    expect(walletProfileIdentityKey(owner.signer, rpc, cell(0n), ownerA)).toEqual(key);
    expect(walletProfileIdentityKey(owner.signer, rpc, cell(0n), ownerB)).not.toEqual(key);
    expect(walletProfileIdentityKey(owner.signer, client(), cell(0n), ownerA)).not.toEqual(key);
    expect(walletProfileIdentityKey(wallet().signer, rpc, cell(0n), ownerA)).not.toEqual(key);
    expect(walletProfileIdentityKey(owner.signer, rpc, cell(1n), ownerA)).not.toEqual(key);
  });
  it("keeps the first header frame across admin tabs only for the same protocol and wallet session", async () => {
    const first = wallet(), second = wallet(ownerB, "walletbbbb");
    const rpc = client([points(5n), points(8n, ownerB)]);
    let replaced!: () => void;
    Object.assign(first.signer, {onReplaced: (callback: () => void) => { replaced = callback; }});
    connected(first.signer, rpc);
    const queries = new QueryClient({defaultOptions: {queries: {retry: false}}});
    clients.push(queries);
    const cell = protocol();
    function Header({current}: {current: ccc.Cell}) {
      const {displayAddress, points} = useHeaderAccount({protocolCell: current});
      return <span>{displayAddress ?? "Wallet"} / {points?.toString() ?? "Loading"}</span>;
    }
    const tab = (name: string, current = cell) => <QueryClientProvider client={queries}>
      <AdminTabSession>{name && <Header key={name} current={current} />}</AdminTabSession>
    </QueryClientProvider>;
    const view = render(tab("overview"));
    await view.findByText("ckt1...aaaa / 5");
    const pending = deferred<ccc.Address>();
    jest.mocked(first.signer.getRecommendedAddressObj).mockReturnValueOnce(pending.promise);
    view.rerender(tab("users"));
    expect(view.container.textContent).toBe("ckt1...aaaa / 5");
    view.rerender(tab("campaigns", protocol(hash("e"))));
    expect(view.container.textContent).toBe("Wallet / Loading");
    await view.findByText("ckt1...aaaa / 0");
    view.rerender(tab("tipping"));
    await view.findByText("ckt1...aaaa / 5");
    view.rerender(tab(""));
    act(() => replaced());
    jest.mocked(first.signer.getRecommendedAddressObj).mockResolvedValue(second.address as ccc.Address);
    view.rerender(tab("overview"));
    expect(view.container.textContent).toBe("Wallet / Loading");
    await view.findByText("ckt1...bbbb / 8");
    await act(async () => pending.resolve(first.address as ccc.Address));
    expect(view.container.textContent).toBe("ckt1...bbbb / 8");
  });

  it("refreshes confirmed Points without invalidating the open wallet identity", async () => {
    const cells = [points(1n)];
    connected(wallet().signer, client(cells));
    const {result} = mount();
    await waitFor(() => expect(result.current.points).toBe(1n));
    cells.push(points(5n));
    act(() => result.current.refreshPoints());
    expect(result.current.lockHash).toBe(ownerA);
    await waitFor(() => expect(result.current.points).toBe(6n));
    expect(result.current.lockHash).toBe(ownerA);
  });

  it("does not query Points while disconnected or while protocol loading; a completed empty lookup is a real zero", async () => {
    const rpc = client(); connected(undefined, rpc);
    const {result, rerender} = mount();
    expect(result.current).toMatchObject({address: null, points: null, pointsStatus: "disconnected"});
    expect(rpc.findCells).not.toHaveBeenCalled();
    connected(wallet().signer, rpc);
    rerender({protocolCell: protocol(), protocolLoading: true});
    await waitFor(() => expect(result.current.address).toBe("ckt1walletaaaa"));
    expect(rpc.findCells).not.toHaveBeenCalled();
    const cell = protocol(); rerender({protocolCell: cell});
    await waitFor(() => expect(result.current.pointsStatus).toBe("ready"));
    expect(result.current.points).toBe(0n);
    expect(result.current.displayAddress).toBe("ckt1...aaaa");
    expect(rpc.findCells).toHaveBeenCalledWith(expect.objectContaining({script: {codeHash: pointsCodeHash, hashType: "type", args: protocolHash}, scriptType: "type", scriptSearchMode: "exact", filter: {script: expect.any(Object)}}));
  });

  it("clears a previous wallet immediately and ignores its late balance result", async () => {
    const oldBalance = deferred<void>(), first = wallet(), second = wallet(ownerB, "walletbbbb");
    const rpc = client();
    jest.mocked(rpc.findCells).mockImplementation((search: unknown) => (async function* () {
      const lock = (search as {filter: {script: {hash: () => string}}}).filter.script.hash();
      if (lock === ownerA) {await oldBalance.promise; yield points(100n);} else yield points(7n, ownerB);
    })());
    connected(first.signer, rpc);
    const {result, rerender} = mount();
    await waitFor(() => expect(rpc.findCells).toHaveBeenCalled());
    connected(second.signer, rpc); rerender({protocolCell: protocol()});
    expect(result.current.address).toBeNull(); expect(result.current.points).toBeNull();
    await waitFor(() => expect(result.current.points).toBe(7n));
    await act(async () => oldBalance.resolve());
    expect(result.current.address).toBe("ckt1walletbbbb"); expect(result.current.points).toBe(7n);
    connected(undefined, rpc); rerender({protocolCell: protocol()});
    expect(result.current).toMatchObject({isConnected: false, address: null, lockHash: null, points: null});
  });

  it("does not restore the previous identity while reconnecting the very same signer", async () => {
    const first = wallet(), second = wallet(ownerB, "walletbbbb");
    const rpc = client([points(5n), points(8n, ownerB)]);
    connected(first.signer, rpc);
    const { result, rerender } = mount();
    await waitFor(() => expect(result.current.points).toBe(5n));

    connected(undefined, rpc);
    rerender({protocolCell: protocol()});
    expect(result.current.isConnected).toBe(false);
    // CCC can reuse the same EVM signer after disconnect. The selected account
    // may have changed without an accountsChanged listener during that gap.
    const next = deferred<ccc.Address>();
    jest.mocked(first.signer.getRecommendedAddressObj).mockReturnValue(next.promise);
    connected(first.signer, rpc);
    rerender({protocolCell: protocol()});
    expect(result.current).toMatchObject({
      isConnected: true, address: null, lockHash: null, points: null, pointsStatus: "loading",
    });
    await act(async () => next.resolve(second.address as ccc.Address));
    await waitFor(() => expect(result.current.points).toBe(8n));
    expect(result.current.lockHash).toBe(ownerB);
  });

  it("updates the active wallet on repeated account changes from the same signer", async () => {
    const first = wallet(), second = wallet(ownerB, "walletbbbb");
    const getAddress = jest.fn(async () => first.address);
    let notify: (() => void) | undefined;
    const signer = {
      getRecommendedAddressObj: getAddress,
      onReplaced(callback: () => void) {
        notify = callback;
        return () => { notify = undefined; };
      },
    } as unknown as Signer;
    connected(signer, client());
    const { result, unmount } = mount({ protocolCell: null });
    await waitFor(() => expect(result.current.lockHash).toBe(ownerA));
    for (const address of [second.address, first.address]) {
      const next = deferred<typeof address>();
      getAddress.mockReturnValueOnce(next.promise);
      act(() => notify!());
      expect(result.current).toMatchObject({ address: null, lockHash: null, points: null });
      await act(async () => next.resolve(address));
      await waitFor(() => expect(result.current.lockHash).toBe(address.script.hash()));
      expect(result.current.address).toBe(address.toString());
    }
    unmount();
    expect(notify).toBeUndefined();
  });

  it("does not resurrect a previous wallet's late address resolution", async () => {
    const old = deferred<ReturnType<typeof wallet>["address"]>(), currentWallet = wallet(ownerB, "walletbbbb"), rpc = client([points(9n, ownerB)]);
    const oldSigner = {getRecommendedAddressObj: jest.fn(() => old.promise)} as unknown as Signer;
    connected(oldSigner, rpc); const {result, rerender} = mount();
    connected(currentWallet.signer, rpc); rerender({protocolCell: protocol()});
    await waitFor(() => expect(result.current.points).toBe(9n));
    await act(async () => old.resolve(wallet().address));
    expect(result.current.address).toBe("ckt1walletbbbb"); expect(result.current.points).toBe(9n);
  });

  it("scopes cached results by protocol and client instead of showing the preceding network balance", async () => {
    const account = wallet(), changedProtocol = hash("e"), gate = deferred<void>();
    const rpc = client([points(10n)]); connected(account.signer, rpc);
    const {result, rerender} = mount(); await waitFor(() => expect(result.current.points).toBe(10n));
    jest.mocked(rpc.findCells).mockImplementation(() => (async function* () {await gate.promise; yield points(20n, ownerA, changedProtocol);})());
    rerender({protocolCell: protocol(changedProtocol)}); expect(result.current.points).toBeNull();
    await act(async () => gate.resolve()); await waitFor(() => expect(result.current.points).toBe(20n));
    const nextClient = client([points(30n, ownerA, changedProtocol)]); connected(account.signer, nextClient);
    rerender({protocolCell: protocol(changedProtocol)}); expect(result.current.points).toBeNull();
    await waitFor(() => expect(result.current.points).toBe(30n));
  });

  it("returns unknown on an RPC failure and can refresh without fabricating zero", async () => {
    const rpc = client(), account = wallet();
    jest.mocked(rpc.findCells).mockImplementation(() => (async function* () {throw new Error("RPC unavailable");})());
    connected(account.signer, rpc); const {result} = mount();
    await waitFor(() => expect(result.current.pointsStatus).toBe("error"));
    expect(result.current.points).toBeNull(); expect(result.current.address).toBe("ckt1walletaaaa");
    jest.mocked(rpc.findCells).mockImplementation(() => (async function* () {yield points(2n);})());
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.points).toBe(2n));
  });

  it("does not query when the wallet or authoritative protocol data is unavailable", async () => {
    const rpc = client(), broken = {getRecommendedAddressObj: jest.fn(async () => {throw new Error("Wallet unavailable");})} as unknown as Signer;
    connected(broken, rpc); const unavailable = mount();
    await waitFor(() => expect(unavailable.result.current.pointsStatus).toBe("error"));
    expect(unavailable.result.current.points).toBeNull(); expect(rpc.findCells).not.toHaveBeenCalled();
    unavailable.unmount(); connected(wallet().signer, rpc);
    const noProtocol = mount({protocolCell: null});
    await waitFor(() => expect(noProtocol.result.current.pointsStatus).toBe("unavailable"));
    expect(noProtocol.result.current.points).toBeNull(); expect(rpc.findCells).not.toHaveBeenCalled();
  });
});

describe("targeted Points live-cell read", () => {
  it("adds Uint128 balances exactly and excludes another wallet/protocol/token", async () => {
    const large = 2n ** 90n;
    const wrongToken = points(9n); wrongToken.cellOutput.type!.codeHash = hash("f");
    const rpc = client([points(large), points(11n), points(9n, ownerB), points(9n, ownerA, hash("e")), wrongToken]);
    expect(await readHeaderPointsBalance(rpc, wallet().address.script as ccc.Script, protocolHash, pointsCodeHash)).toBe(large + 11n);
  });
  it("rejects a malformed matching token amount instead of returning zero", async () => {
    const broken = points(1n); broken.outputData = "0x01";
    await expect(readHeaderPointsBalance(client([broken]), wallet().address.script as ccc.Script, protocolHash, pointsCodeHash)).rejects.toThrow("could not be read");
  });
});

it("reads claimable pools only for an open menu and isolates the result by wallet", async () => {
  const first = wallet(), second = wallet(ownerB, "walletbbbb"), rpc = client();
  connected(first.signer, rpc);
  const queries = new QueryClient();
  clients.push(queries);
  mockClaims.mockResolvedValueOnce({cells: [{}, {}]}).mockResolvedValueOnce({cells: []});
  const scope = {protocolCell: protocol()};
  const {result, rerender} = renderHook(open => useHeaderAccount(scope, open), {
    initialProps: false,
    wrapper: ({children}: {children: ReactNode}) => <QueryClientProvider client={queries}>{children}</QueryClientProvider>,
  });
  await waitFor(() => expect(result.current.pointsStatus).toBe("ready"));
  expect(mockClaims).not.toHaveBeenCalled();
  expect(mockIdentity).not.toHaveBeenCalled();
  rerender(true);
  await waitFor(() => expect(result.current.claimCount).toBe(2));
  await waitFor(()=>expect(result.current.verified).toBe(true));
  expect(result.current.profileName).toBe("Contributor");
  expect(mockIdentity).toHaveBeenCalledTimes(1);
  expect(mockClaims).toHaveBeenCalledWith({client: rpc, claimantLock: first.address.script});
  connected(second.signer, rpc);
  rerender(true);
  expect(result.current.claimCount).toBeUndefined();
  await waitFor(() => expect(result.current.claimCount).toBe(0));
});

it("cancels obsolete identity reads and never links a replacement wallet to the prior profile", async()=>{
  const rpc=client(), scope={protocolCell:protocol()};
  const pending=deferred<{verifiedTelegram:boolean;displayName:string}>();
  mockIdentity.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({verifiedTelegram:false,displayName:"Second"});
  mockClaims.mockResolvedValue({cells:[]});
  connected(wallet().signer,rpc);
  const queries=new QueryClient();
  clients.push(queries);
  const {result,rerender}=renderHook(()=>useHeaderAccount(scope,true),{
    wrapper:({children}:{children:ReactNode})=><QueryClientProvider client={queries}>{children}</QueryClientProvider>,
  });
  await waitFor(()=>expect(mockIdentity).toHaveBeenCalledTimes(1));
  const signal=mockIdentity.mock.calls[0][1];
  connected(wallet(ownerB,"second").signer,rpc);
  rerender();
  await waitFor(()=>expect(result.current.profileName).toBe("Second"));
  expect(signal.aborted).toBe(true);
  await act(async()=>pending.resolve({verifiedTelegram:true,displayName:"First"}));
  expect(result.current.verified).toBe(false);
  expect(result.current.verificationHref).toBeNull();
  expect(result.current.profileName).toBe("Second");
});

it("refreshes just verification on the identity page without loading menu claims", async () => {
  connected(wallet().signer, client());
  const queries = new QueryClient();
  clients.push(queries);
  const scope = {protocolCell:protocol()};
  mockIdentity.mockResolvedValueOnce({verifiedTelegram:false, displayName:"Contributor"})
    .mockResolvedValueOnce({verifiedTelegram:true, displayName:"Contributor"});
  const {result} = renderHook(() => useHeaderAccount(scope, "verification"), {
    wrapper:({children}:{children:ReactNode}) => <QueryClientProvider client={queries}>{children}</QueryClientProvider>,
  });
  await waitFor(() => expect(result.current.verified).toBe(false));
  await act(async () => { await result.current.refreshVerification!(); });
  await waitFor(() => expect(result.current.verified).toBe(true));
  expect(mockClaims).not.toHaveBeenCalled();
});

it("still verifies the wallet if the protocol lacks a Points token", async()=>{
  const cell=protocol(protocolHash,null);
  connected(wallet().signer,client());
  const queries=new QueryClient();
  clients.push(queries);
  const {result}=renderHook(()=>useHeaderAccount({protocolCell:cell},true),{
    wrapper:({children}:{children:ReactNode})=><QueryClientProvider client={queries}>{children}</QueryClientProvider>,
  });
  await waitFor(()=>expect(result.current.verified).toBe(true));
  expect(result.current.pointsStatus).toBe("error");
  expect(mockIdentity).toHaveBeenCalledTimes(1);
});
