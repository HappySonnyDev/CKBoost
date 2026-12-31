import React from "react";
import {act, render, renderHook} from "@testing-library/react";
import {AdminTabSession} from "../admin-tab-session";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {DiscoveryTimeoutError} from "../discovery-loader";
import {useAdminCampaigns} from "../use-admin-campaigns";

const mockAddress = {script: {hash: () => "admin"}};
const mockSigner = {getRecommendedAddressObj: jest.fn(),onReplaced:jest.fn()};
jest.mock("next/navigation",()=>({usePathname:()=>"/revamp/admin/campaigns"}));
const mockClient = {addressPrefix: "ckt"};
const mockCell = {cellOutput: {}, outPoint: {txHash: "protocol", index: 0}, outputData: "0x"};
const mockRefresh = jest.fn().mockResolvedValue(undefined);
const mockReadCampaigns = jest.fn();
const mockReadReviews = jest.fn();
const mockIsAdmin = jest.fn();
jest.mock("@ckb-ccc/connector-react", () => ({ccc: {
  ...jest.requireActual("@ckb-ccc/core").ccc,
  useSigner: () => mockSigner, useCcc: () => ({client:mockClient}),
}}));
jest.mock("@/lib/providers/protocol-provider", () => ({
  useProtocol: () => ({protocolCell:mockCell, isLoading:false, error:null, refreshProtocolData:mockRefresh}),
}));
jest.mock("@/lib/ckb/current-deployment", () => ({currentDeployment:{getCurrentNetwork: () => "testnet"}}));
jest.mock("../discovery-read-client", () => ({getDiscoveryReadClient: () => mockClient}));
jest.mock("../profile-model", () => ({
  ...jest.requireActual("../profile-model"),
  makeProfileReadScope: () => ({protocolHash:"protocol", lockHash:"admin"}),
}));
jest.mock("../admin-overview-model", () => ({isOverviewAdmin: () => mockIsAdmin()}));
jest.mock("../admin-campaigns-model", () => ({
  readAdminCampaigns: (...args:unknown[]) => mockReadCampaigns(...args),
  readCampaignReviewRegistry: (...args:unknown[]) => mockReadReviews(...args),
  adminCampaignRows: (_scope:unknown, rows:unknown[]) => rows,
}));

function setup() {
  const client = new QueryClient({defaultOptions:{queries:{gcTime:0, retryDelay:0}}});
  const wrapper = ({children}: {children:React.ReactNode}) =>
    <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return {...renderHook(useAdminCampaigns, {wrapper}), client};
}
const advance = (ms:number) => act(async () => {await jest.advanceTimersByTimeAsync(ms);});
const never = () => new Promise<never>(() => {});
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockSigner.getRecommendedAddressObj.mockResolvedValue(mockAddress);
  mockIsAdmin.mockReturnValue(true);
  mockReadCampaigns.mockResolvedValue([{id:"campaign"}]);
  mockReadReviews.mockResolvedValue(null);
});
afterEach(() => jest.useRealTimers());

test("tab returns reuse the current list, but a wallet replacement while away retires it",async()=>{
  const queryClient = new QueryClient();
  let replaceAccount!:()=>void;
  mockSigner.onReplaced.mockImplementation(listener=>{replaceAccount=listener;return ()=>{};});
  function List() {
    const data=useAdminCampaigns();
    return <span>{data.access} {data.campaigns.data?.length}</span>;
  }
  const tree = (show:boolean) => <QueryClientProvider client={queryClient}>
    <AdminTabSession>{show && <List/>}</AdminTabSession>
  </QueryClientProvider>;
  const page=render(tree(true));
  await advance(20);
  expect(page.container.textContent).toBe("allowed 1");
  page.rerender(tree(false));
  page.rerender(tree(true));
  await advance(20);
  expect(mockReadCampaigns).toHaveBeenCalledTimes(1);
  page.rerender(tree(false));
  mockIsAdmin.mockReturnValue(false);
  act(()=>replaceAccount());
  page.rerender(tree(true));
  await advance(20);
  expect(page.container.textContent).toBe("denied ");
  expect(mockReadCampaigns).toHaveBeenCalledTimes(1);
  page.unmount();
  queryClient.clear();
});

test("the 12-second access deadline identifies the wallet account and waits for manual retry", async () => {
  mockSigner.getRecommendedAddressObj.mockImplementationOnce(never);
  const {result} = setup();
  await advance(11_999);
  expect(result.current.access).toBe("checking");
  await advance(10);
  expect(result.current.access).toBe("error");
  expect(result.current.error).toMatch(/wallet account.*timed out/i);
  expect(mockSigner.getRecommendedAddressObj).toHaveBeenCalledTimes(1);
  expect(mockReadCampaigns).not.toHaveBeenCalled();
  act(() => result.current.reload());
  await advance(20);
  expect(mockRefresh).toHaveBeenCalledTimes(1);
  expect(result.current.access).toBe("allowed");
  expect(result.current.campaigns.data).toEqual([{id:"campaign"}]);
});

test.each(["campaigns", "reviews"])("the 20-second campaign deadline cancels %s without changing permissions", async source => {
  (source === "campaigns" ? mockReadCampaigns : mockReadReviews).mockImplementationOnce(never);
  const {result} = setup();
  await advance(19_999);
  expect(result.current.campaigns.loading).toBe(true);
  const signal = mockReadCampaigns.mock.calls[0][1] as AbortSignal;
  expect(signal.aborted).toBe(false);
  expect(mockReadReviews.mock.calls[0][1]).toBe(signal);
  await advance(10);
  expect(signal.aborted).toBe(true);
  expect(result.current.access).toBe("allowed");
  expect(result.current.error).toBeNull();
  expect(result.current.campaigns.error).toMatch(/campaigns.*timed out/i);
  expect(result.current.campaigns.data).toBeNull();
  expect(mockReadCampaigns).toHaveBeenCalledTimes(1);
  expect(mockReadReviews).toHaveBeenCalledTimes(1);
});

test.each(["wallet", "reviews"])("preserves the original error for a nested %s timeout", async source => {
  const nested = new DiscoveryTimeoutError();
  nested.message = "Nested deadline expired";
  (source === "wallet" ? mockSigner.getRecommendedAddressObj : mockReadReviews).mockRejectedValueOnce(nested);
  const {result, client} = setup();
  await advance(20);
  expect(source === "wallet" ? result.current.error : result.current.campaigns.error).toBe("Nested deadline expired");
  expect(client.getQueryCache().getAll().some(query => query.state.error === nested)).toBe(true);
});

test("query cancellation aborts both reads without reporting a campaign timeout", async () => {
  mockReadCampaigns.mockImplementationOnce(never);
  const {result, client} = setup();
  await advance(20);
  const signal = mockReadCampaigns.mock.calls[0][1] as AbortSignal;
  await act(async () => {await client.cancelQueries();});
  expect(signal.aborted).toBe(true);
  await advance(21_000);
  expect(result.current.error).toBeNull();
  expect(result.current.campaigns.error).toBeNull();
});

test.each(["before", "after"])("rejects a wallet change %s reading the campaign list", async phase => {
  mockSigner.getRecommendedAddressObj.mockResolvedValueOnce(mockAddress);
  if (phase === "after") mockSigner.getRecommendedAddressObj.mockResolvedValueOnce(mockAddress);
  mockSigner.getRecommendedAddressObj.mockResolvedValueOnce({script:{hash: () => "other"}});
  const {result} = setup();
  await advance(20);
  expect(result.current.campaigns.error).toMatch(/wallet changed/i);
  expect(result.current.campaigns.data).toBeNull();
  expect(mockReadCampaigns).toHaveBeenCalledTimes(phase === "before" ? 0 : 1);
});
