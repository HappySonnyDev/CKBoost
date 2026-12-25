/**
 * @jest-environment jsdom
 * @jest-environment-options {"url":"https://ckboost-revamp-qa.netlify.app/revamp/tipping/"}
 */
import {act, renderHook, waitFor} from "@testing-library/react";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {COMMUNITY_RELEASE} from "@/lib/ckb/community-release-pins.mjs";
import publicQa from "@/config/qa/ckboost-testnet-admin-v4.json";
import {SOCIAL_ENDPOINT, SOCIAL_TTL_MS, socialMessage, type SocialAction, type SocialState} from "@/scripts/qa-host/storage/social-schema.mjs";
import {tipSocialEnabled, useTipSocial} from "../use-tip-social";

jest.mock("@ckb-ccc/connector-react", () => ({
  ccc:{...jest.requireActual("@ckb-ccc/core"), useSigner:() => mockSigner},
}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime:jest.fn()}));

const revisionHash = "0x0673ed0f54bb51f7f2a0d711e30206707d2d657eabb549d23618972fa00963f7";
const runtime = {...publicQa, schema:"ckboost-isolated-testnet-runtime/v6", revisionHash,
  communityAuthorization:{revisionHash, releaseId:COMMUNITY_RELEASE.releaseId}};
const id = "0x" + "a".repeat(64), actor = "0x" + "b".repeat(64), other = "0x" + "c".repeat(64);
const props = {id, actor, enabled:true};
const empty:SocialState = {id, likes:[], comments:[], blocked:[], revision:0};
const signature = {signType:"EvmPersonal", identity:"0x" + "0".repeat(40), signature:"mocked-authorization"};
const address = (hash:string) => ({prefix:"ckt", script:{hash:() => hash}});
const mockSigner = {
  client:{addressPrefix:"ckt", url:"https://testnet.ckbapp.dev/"},
  signType:signature.signType, getRecommendedAddressObj:jest.fn(), signMessage:jest.fn(),
  verifyMessage:jest.fn(), onReplaced:jest.fn(), sendTransaction:jest.fn(),
};
const fetcher = jest.fn(), originalFetch = global.fetch;
const response = (value:unknown = empty, status = 200) => ({ok:status === 200, status, json:async () => value});
function posted(index:number):{action:SocialAction; signature:typeof signature} {
  const [url, options] = fetcher.mock.calls[index];
  expect(url).toBe(SOCIAL_ENDPOINT + "?id=" + id);
  expect(options).toMatchObject({method:"POST", mode:"same-origin", credentials:"omit", cache:"no-store",
    redirect:"error", referrerPolicy:"strict-origin", headers:{"Content-Type":"application/json"}});
  return JSON.parse(options.body);
}
function commented(action:SocialAction) {
  if (action.kind !== "comment") throw new Error();
  return {...empty, revision:1, comments:[{id:action.nonce, actor, text:action.text, at:action.at}]};
}

let cache:QueryClient;
function mount(initialProps:Parameters<typeof useTipSocial>[0] = props) {
  return renderHook(useTipSocial, {
    wrapper:({children}) => <QueryClientProvider client={cache}>{children}</QueryClientProvider>,
    initialProps,
  });
}
async function ready() {
  const view = mount();
  await waitFor(() => expect(view.result.current.data).toEqual(empty));
  return view;
}
beforeEach(() => {
  jest.resetAllMocks();
  (getIsolatedRuntime as jest.Mock).mockReturnValue(runtime);
  global.fetch = fetcher.mockResolvedValue(response());
  mockSigner.client = {addressPrefix:"ckt", url:"https://testnet.ckbapp.dev/"};
  mockSigner.signType = signature.signType;
  mockSigner.getRecommendedAddressObj.mockResolvedValue(address(actor));
  mockSigner.signMessage.mockResolvedValue(signature);
  mockSigner.verifyMessage.mockResolvedValue(true);
  cache = new QueryClient({defaultOptions:{queries:{gcTime:Infinity}}});
});
afterEach(() => {
  expect(mockSigner.sendTransaction).not.toHaveBeenCalled();
  expect(JSON.stringify(cache.getQueryCache().getAll().map(q => q.state))).not.toContain(signature.signature);
  expect(localStorage.length).toBe(0);
  cache.clear();
  global.fetch = originalFetch;
  jest.restoreAllMocks();
});

test("only the hosted pinned QA release and a public proposal can initiate a request", async () => {
  expect(tipSocialEnabled()).toBe(true);
  const {result, rerender} = mount({...props, enabled:false});
  rerender({...props, id:"not-a-hash"});
  for (const bad of [null, {...runtime, network:"mainnet"}, {...runtime, protocol:{typeHash:other}},
    {...runtime, communityAuthorization:{...runtime.communityAuthorization, revisionHash:other}}]) {
    (getIsolatedRuntime as jest.Mock).mockReturnValue(bad);
    expect(tipSocialEnabled()).toBe(false);
    rerender(props);
    act(() => result.current.refresh());
    await act(async () => { expect(await result.current.like(true)).toBe(false); });
  }
  expect(fetcher).not.toHaveBeenCalled();
  expect(mockSigner.signMessage).not.toHaveBeenCalled();
});

test("anonymous users read and refresh but cannot sign, with separate caches per wallet and proposal", async () => {
  const {result, rerender} = mount({...props, actor:null});
  await waitFor(() => expect(result.current.data).toEqual(empty));
  expect(fetcher).toHaveBeenCalledWith(SOCIAL_ENDPOINT + "?id=" + id, expect.objectContaining({method:"GET", mode:"same-origin"}));
  await act(async () => { expect(await result.current.comment("hi")).toBe(false); });
  expect(result.current.error).toMatch(/connect/i);
  act(() => result.current.refresh());
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  rerender(props);
  expect(result.current.data).toBeNull();
  await waitFor(() => expect(result.current.data).toEqual(empty));
  rerender({...props, id:other});
  expect(result.current.data).toBeNull();
  await waitFor(() => expect(result.current.error).toMatch(/could not load/i));
  rerender({...props, enabled:false});
  expect(result.current.error).toBeNull();
  expect(result.current.data).toBeNull();
  expect(mockSigner.signMessage).not.toHaveBeenCalled();
});

test("like, unlike, comment, delete, block and unblock each authorize one exact message and update state", async () => {
  const {result} = await ready();
  const commentId = "d".repeat(32);
  const cases = [
    [() => result.current.like(true), {kind:"like", liked:true}],
    [() => result.current.like(false), {kind:"like", liked:false}],
    [() => result.current.comment("  Thank **you**! "), {kind:"comment", text:"Thank **you**!"}],
    [() => result.current.remove(commentId), {kind:"delete", commentId}],
    [() => result.current.block(other, true), {kind:"block", target:other, blocked:true}],
    [() => result.current.block(other, false), {kind:"block", target:other, blocked:false}],
  ] as const;
  const nonces = new Set<string>();
  for (const [i, [send, intent]] of cases.entries()) {
    const next = {...empty, revision:i + 1};
    fetcher.mockResolvedValueOnce(response(next));
    await act(async () => { expect(await send()).toBe(true); });
    const body = posted(i + 1);
    expect(body.action).toEqual({id, actor, at:expect.any(Number), nonce:expect.stringMatching(/^[0-9a-f]{32}$/), ...intent});
    nonces.add(body.action.nonce);
    expect(body.signature).toEqual(signature);
    const message = socialMessage(body.action);
    expect(mockSigner.signMessage).toHaveBeenNthCalledWith(i + 1, message);
    expect(mockSigner.verifyMessage).toHaveBeenNthCalledWith(i + 1, message, signature);
    await waitFor(() => expect(result.current.data).toEqual(next));
    expect(result.current.error).toBeNull();
  }
  expect(nonces.size).toBe(cases.length);
  expect(mockSigner.signMessage).toHaveBeenCalledTimes(cases.length);
});

test("invalid text, self-block, invalid comment ID, wrong wallet, unsupported wallet and wrong network fail before signing", async () => {
  const {result} = await ready();
  const api = result.current;
  await act(async () => {
    for (const text of [" ", "x".repeat(2001), "<b>html</b>", "![img](https://elsewhere.test/)"])
      expect(await api.comment(text)).toBe(false);
    expect(await api.remove("bad")).toBe(false);
    expect(await api.block(actor, true)).toBe(false);
    mockSigner.getRecommendedAddressObj.mockResolvedValueOnce(address(other));
    expect(await api.like(true)).toBe(false);
    mockSigner.signType = "JoyId";
    expect(await api.like(true)).toBe(false);
    mockSigner.signType = signature.signType;
    mockSigner.client.url = "https://mainnet.ckb.dev/";
    expect(await api.like(true)).toBe(false);
  });
  expect(mockSigner.signMessage).not.toHaveBeenCalled();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test("a rejected, invalid or wrong-account signature cannot reach storage", async () => {
  const {result} = await ready();
  mockSigner.signMessage.mockRejectedValueOnce({code:4001, message:"raw wallet details"});
  await act(async () => { expect(await result.current.like(true)).toBe(false); });
  expect(result.current.error).toMatch(/canceled/i);
  mockSigner.verifyMessage.mockResolvedValueOnce(false);
  await act(async () => { expect(await result.current.like(true)).toBe(false); });
  expect(result.current.error).toMatch(/could not be verified/i);
  mockSigner.getRecommendedAddressObj.mockResolvedValueOnce(address(actor)).mockResolvedValueOnce(address(other));
  await act(async () => { expect(await result.current.like(true)).toBe(false); });
  expect(result.current.error).toMatch(/wallet or network changed/i);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test.each(["account", "proposal", "unmount", "wallet replacement", "QA disabled"])(
  "discard a signature after %s and reject a second click while waiting", async change => {
    const {result, rerender, unmount} = await ready();
    let approve!:(v:typeof signature) => void, pending!:Promise<boolean>;
    mockSigner.signMessage.mockReturnValueOnce(new Promise(resolve => { approve = resolve; }));
    await act(async () => {
      pending = result.current.like(true);
      expect(await result.current.like(true)).toBe(false);
    });
    expect(result.current.busy).toBe(true);
    expect(mockSigner.signMessage).toHaveBeenCalledTimes(1);
    if (change === "account") rerender({...props, actor:other});
    if (change === "proposal") rerender({...props, id:other});
    if (change === "unmount") unmount();
    if (change === "wallet replacement") act(() => mockSigner.onReplaced.mock.calls[0][0]());
    if (change === "QA disabled") (getIsolatedRuntime as jest.Mock).mockReturnValue(null);
    await act(async () => { approve(signature); expect(await pending).toBe(false); });
    expect(fetcher.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

test("ambiguous response followed by explicit retry reuses exactly the same payload and signature", async () => {
  const {result} = await ready();
  fetcher.mockResolvedValueOnce(response({error:"private"}, 503));
  await act(async () => { expect(await result.current.comment("Hello")).toBe(false); });
  expect(result.current.error).toMatch(/refresh or retry/i);
  expect(result.current.error).not.toContain("private");
  const original = posted(1);
  fetcher.mockResolvedValueOnce(response(commented(original.action)));
  await act(async () => { expect(await result.current.comment("Hello")).toBe(true); });
  expect(posted(2)).toEqual(original);
  expect(mockSigner.signMessage).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(result.current.data?.comments).toHaveLength(1));
});

test("a lost response resolved by refresh does not post the comment again", async () => {
  const {result} = await ready();
  fetcher.mockRejectedValueOnce(new Error("network"));
  await act(async () => { expect(await result.current.comment("Hello")).toBe(false); });
  const action = posted(1).action;
  fetcher.mockResolvedValueOnce(response(commented(action)));
  act(() => result.current.refresh());
  await waitFor(() => expect(result.current.data?.comments).toHaveLength(1));
  await act(async () => { expect(await result.current.comment("Hello")).toBe(true); });
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(mockSigner.signMessage).toHaveBeenCalledTimes(1);
});

test("expired uncertain requests never submit or sign a replacement automatically", async () => {
  const {result} = await ready();
  fetcher.mockRejectedValueOnce(new Error("network"));
  await act(async () => { expect(await result.current.comment("Hello")).toBe(false); });
  jest.spyOn(Date, "now").mockReturnValue(posted(1).action.at + SOCIAL_TTL_MS);
  await act(async () => { expect(await result.current.comment("Hello")).toBe(false); });
  expect(result.current.error).toMatch(/expired/i);
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(fetcher.mock.calls[2][1].method).toBe("GET");
  expect(mockSigner.signMessage).toHaveBeenCalledTimes(1);
});

test("a late GET cannot replace newer POST data", async () => {
  const {result} = await ready();
  let resolve!:(v:ReturnType<typeof response>) => void;
  fetcher.mockReturnValueOnce(new Promise(res => { resolve = res; }));
  act(() => result.current.refresh());
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  const latest = {...empty, revision:2, likes:[{actor, at:Date.now()}]};
  fetcher.mockResolvedValueOnce(response(latest));
  await act(async () => { expect(await result.current.like(true)).toBe(true); });
  await waitFor(() => expect(result.current.data).toEqual(latest));
  await act(async () => { resolve(response()); });
  await waitFor(() => expect(cache.isFetching()).toBe(0));
  expect(result.current.data).toEqual(latest);
});

test("another interaction cannot displace an uncertain comment's retry nonce", async () => {
  const {result} = await ready();
  fetcher.mockResolvedValueOnce(response({id:other}));
  await act(async () => { expect(await result.current.comment("Hello")).toBe(false); });
  expect(result.current.error).toMatch(/could not confirm/i);
  const original = posted(1);
  await act(async () => { expect(await result.current.like(true)).toBe(true); });
  fetcher.mockResolvedValueOnce(response(commented(original.action)));
  await act(async () => { expect(await result.current.comment("Hello")).toBe(true); });
  expect(posted(3)).toEqual(original);
  expect(mockSigner.signMessage).toHaveBeenCalledTimes(2);
});

test("a permanent rejection drops its signature and a 404 refresh hides old cached comments", async () => {
  const {result} = await ready();
  fetcher.mockResolvedValueOnce(response({error:"private"}, 403));
  await act(async () => { expect(await result.current.like(true)).toBe(false); });
  expect(result.current.error).toMatch(/cannot perform/i);
  await act(async () => { expect(await result.current.like(true)).toBe(true); });
  expect(posted(2).action.nonce).not.toBe(posted(1).action.nonce);
  expect(mockSigner.signMessage).toHaveBeenCalledTimes(2);
  fetcher.mockResolvedValueOnce(response({error:"private"}, 404));
  act(() => result.current.refresh());
  await waitFor(() => expect(result.current.error).toMatch(/unavailable/i));
  expect(result.current.data).toBeNull();
});

test("changing wallet aborts an in-flight POST and ignores the stale result", async () => {
  const {result, rerender} = await ready();
  let resolve!:(v:ReturnType<typeof response>) => void, pending!:Promise<boolean>;
  fetcher.mockReturnValueOnce(new Promise(res => { resolve = res; }));
  await act(async () => { pending = result.current.comment("Hello"); });
  const action = posted(1).action;
  rerender({...props, actor:other});
  expect(fetcher.mock.calls[1][1].signal.aborted).toBe(true);
  await act(async () => { resolve(response(commented(action))); expect(await pending).toBe(false); });
  await waitFor(() => expect(result.current.data).toEqual(empty));
  expect(result.current.error).toBeNull();
});
