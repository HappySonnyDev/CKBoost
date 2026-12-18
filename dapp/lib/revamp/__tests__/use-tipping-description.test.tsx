import {type PropsWithChildren} from "react";
import {renderHook, waitFor} from "@testing-library/react";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {fetchNeventWithCache} from "@/lib/nostr/browser-fetch";
import {readProposalDescription} from "../qa-proposal-description";
import {useTippingDescription} from "../use-tipping-description";

jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: jest.fn()}));
jest.mock("@/lib/providers/nostr-provider", () => ({useNostr: () => ({nostr:{}}), DEFAULT_NOSTR_RELAYS: []}));
jest.mock("@/lib/nostr/browser-fetch", () => ({fetchNeventWithCache: jest.fn()}));
jest.mock("../qa-proposal-description", () => ({readProposalDescription: jest.fn()}));

function mount() {
  const client = new QueryClient({defaultOptions:{queries:{retry:false, gcTime:Infinity}}});
  return renderHook(() => useTippingDescription("nevent1example"), {
    wrapper:({children}:PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
}
beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(getIsolatedRuntime).mockReturnValue({network:"testnet"} as ReturnType<typeof getIsolatedRuntime>);
});

test("an isolated reference is read literally and is never followed as another pointer", async () => {
  jest.mocked(readProposalDescription).mockReturnValue("nevent1nested");
  const {result} = mount();
  await waitFor(() => expect(result.current.data).toBe("nevent1nested"));
  expect(result.current.local).toBe(true);
  expect(readProposalDescription).toHaveBeenCalledTimes(1);
  expect(fetchNeventWithCache).not.toHaveBeenCalled();
});

test.each([true,false])("missing isolated data does not contact public relays (invalid config %s)", async invalid => {
  if (invalid) jest.mocked(getIsolatedRuntime).mockImplementation(() => {throw Error("unavailable");});
  jest.mocked(readProposalDescription).mockImplementation(() => {throw Error("missing");});
  const {result} = mount();
  await waitFor(() => expect(result.current.isError).toBe(true));
  expect(fetchNeventWithCache).not.toHaveBeenCalled();
});

test("non-isolated deployments use the existing resolver, with a separate cache", async () => {
  jest.mocked(getIsolatedRuntime).mockReset();
  jest.mocked(fetchNeventWithCache).mockResolvedValue({event:{content:'{"contentText":"Public text"}'}} as Awaited<ReturnType<typeof fetchNeventWithCache>>);
  const {result,rerender} = mount();
  await waitFor(() => expect(result.current.data).toBe("Public text"));
  jest.mocked(getIsolatedRuntime).mockReturnValue({network:"testnet"} as ReturnType<typeof getIsolatedRuntime>);
  jest.mocked(readProposalDescription).mockReturnValue("Local text");
  rerender();
  expect(result.current.data).not.toBe("Public text");
  await waitFor(() => expect(result.current.data).toBe("Local text"));
  expect(fetchNeventWithCache).toHaveBeenCalledTimes(1);
});
