import React from "react";
import {act, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {RevampThemeProvider} from "../theme";
import {CommunityTipFormPage} from "../community-tip-form";
import {usePublicTipping} from "@/lib/revamp/use-public-tipping";
import {getIsolatedRuntime, type IsolatedRuntimeConfig} from "@/lib/ckb/isolated-runtime.mjs";
import release from "@/config/community-tipping-release.json";
import {
  communityTipTransport,
  confirmCommunityTipAction,
  prepareCommunityTipAction,
  readCommunityTipCapability,
  type CommunityTipPrepared,
  type CommunityTipReceipt,
} from "@/lib/revamp/community-tipping-transactions";

const mockPush = jest.fn(),
  mockSigner = {signMessage: jest.fn()},
  mockPublish = jest.fn();
jest.mock("../site-shell", () => ({RevampSiteShell: ({children}: React.PropsWithChildren) => <>{children}</>}));
jest.mock("../contributor-popover", () => ({ContributorPopover: () => null}));
jest.mock("next/navigation", () => ({useRouter: () => ({push: mockPush})}));
jest.mock("next/link", () => ({
  __esModule: true,
  default: ({children, prefetch, ...props}: React.PropsWithChildren<{prefetch?: boolean; href: string}>) => (
    <a {...props}>{children}</a>
  ),
}));
jest.mock("@ckb-ccc/connector-react", () => ({
  ccc: {...jest.requireActual("@ckb-ccc/core"), useSigner: () => mockSigner, useCcc: () => ({open: jest.fn()})},
}));
jest.mock("@/lib/revamp/use-public-tipping", () => ({usePublicTipping: jest.fn()}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({
  ...jest.requireActual("@/lib/ckb/isolated-runtime.mjs"),
  getIsolatedRuntime: jest.fn(),
}));
jest.mock("@/hooks/use-nostr-storage", () => ({useNostrStorage: () => ({storeEvent: {mutateAsync: mockPublish}})}));
jest.mock("@/lib/revamp/community-tipping-transactions", () => ({
  readCommunityTipCapability: jest.fn(),
  prepareCommunityTipAction: jest.fn(),
  confirmCommunityTipAction: jest.fn(),
  communityTipTransport: {read: jest.fn(), sign: jest.fn(), broadcast: jest.fn(), archiveConfirmed: jest.fn()},
}));

const hash = (n: string): `0x${string}` => `0x${n.repeat(64)}`;
const actor = hash("1"),
  other = hash("2"),
  id = hash("3"),
  address = "ckt1qa-recipient";
const lastKey = `ckboost:community-tip:last:${release.protocolHash}:${actor}`;
const runtime = {
  network: "testnet",
  schema: "ckboost-isolated-testnet-runtime/v6",
  profileHash: release.profileHash,
  protocol: {typeHash: release.protocolHash},
  communityAuthorization: {releaseId: release.releaseId},
} as IsolatedRuntimeConfig;
const scope = {client: {}, network: "testnet", protocolHash: release.protocolHash, protocolCell: {outPoint: {txHash: hash("4")}}};
const asset = {id: "ckb", kind: "ckb", symbol: "CKB", decimals: 8};
const state = {
  account: {lockHash: actor, isConnected: true},
  verifiedTelegram: true,
  scope,
  assets: [asset],
  people: new Map(),
  loading: false,
  selected: null,
};
const rejected = {
  id,
  status: "rejected",
  title: "Original",
  summary: "Initial",
  proposer: {lockHash: actor},
  recipient: {lockHash: other, address: null},
  rewards: [{asset, amount: 10_000_000_000n}],
  data: {metadata: {contribution_type_tags: [], long_description: "old reference"}},
};
const prepared = {
  action: "create",
  actorLockHash: actor,
  campaignTypeId: id,
  transactionHash: hash("5"),
  storageShannons: "100000000",
  feeShannons: "1000",
} as CommunityTipPrepared;
const signed = {...prepared, schema: "ckboost-community-tip-receipt/v1", phase: "signed"} as CommunityTipReceipt;
const attempted = {...signed, phase: "broadcast-attempted"} as CommunityTipReceipt;
const transport = jest.mocked(communityTipTransport);
const originalFetch = global.fetch;
function setState(overrides: Record<string, unknown> = {}) {
  jest.mocked(usePublicTipping).mockReturnValue({...state, ...overrides} as unknown as ReturnType<typeof usePublicTipping>);
}
function mount(tipId?: string) {
  const client = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: Infinity}}});
  const page = () => (
    <QueryClientProvider client={client}>
      <RevampThemeProvider>
        <CommunityTipFormPage tipId={tipId} />
      </RevampThemeProvider>
    </QueryClientProvider>
  );
  const view = render(page());
  return (overrides: Record<string, unknown>) => {
    setState(overrides);
    view.rerender(page());
  };
}
function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), {target: {value}});
}
async function preview() {
  const button = screen.getByRole("button", {name: "Submit for review"});
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  return screen.findByRole("button", {name: "Continue to wallet"});
}
async function create() {
  fill("Proposal title", "New proposal");
  fill("Recipient CKB address", address);
  fill("Contribution summary", "On-chain summary");
  fill("Reward 1 amount", "100");
  return preview();
}
beforeEach(() => {
  jest.resetAllMocks();
  localStorage.clear();
  global.fetch = jest.fn();
  setState();
  jest.mocked(getIsolatedRuntime).mockReturnValue(runtime);
  jest.mocked(readCommunityTipCapability).mockResolvedValue({available: true, reason: null});
  jest.mocked(prepareCommunityTipAction).mockResolvedValue(prepared);
  transport.read.mockReturnValue(null);
  transport.sign.mockResolvedValue(signed);
  transport.broadcast.mockResolvedValue(attempted);
});
afterEach(() => {
  const fetchCalls = global.fetch;
  global.fetch = originalFetch;
  expect(fetchCalls).not.toHaveBeenCalled();
  expect(mockPublish).not.toHaveBeenCalled();
  expect(mockSigner.signMessage).not.toHaveBeenCalled();
});

test("a QA proposal uses only its on-chain summary and requires explicit transaction review", async () => {
  mount();
  const button = await create();
  expect(prepareCommunityTipAction).toHaveBeenCalledWith(scope, mockSigner, "create", {
    draft: {
      title: "New proposal",
      summary: "On-chain summary",
      recipient: address,
      rewards: [{assetId: "ckb", amount: "100"}],
      expirationSeconds: "2592000",
    },
    row: undefined, expectedActor: actor,
  });
  expect(screen.getByText("New storage 1 tCKB")).toBeInTheDocument();
  expect(transport.sign).not.toHaveBeenCalled();
  expect(transport.broadcast).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(await screen.findByText(/Submission was attempted/)).toBeInTheDocument();
  expect(localStorage.getItem(lastKey)).toBe(id);
  expect(transport.sign).toHaveBeenCalledTimes(1);
  expect(transport.broadcast).toHaveBeenCalledTimes(1);
  expect(transport.broadcast).toHaveBeenCalledWith(mockSigner, id, actor, expect.any(Function));
});

test("resubmission fills in a late recipient without resetting edits or copying the old metadata reference", async () => {
  setState({selected: rejected});
  jest.mocked(prepareCommunityTipAction).mockResolvedValue({...prepared, action: "resubmit"});
  const rerender = mount(id);
  fill("Contribution summary", "Revised");
  rerender({selected: rejected, people: new Map([[other, {address}]])});
  expect(screen.getByLabelText("Recipient CKB address")).toHaveValue(address);
  expect(screen.getByLabelText("Contribution summary")).toHaveValue("Revised");
  await preview();
  expect(prepareCommunityTipAction).toHaveBeenCalledWith(scope, mockSigner, "resubmit", {
    draft: {
      title: "Original",
      summary: "Revised",
      recipient: address,
      rewards: [{assetId: "ckb", amount: "100"}],
      expirationSeconds: "2592000",
    },
    row: rejected, expectedActor: actor,
  });
});

test("resubmission preserves points and one week through empty native select changes during prefill", async () => {
  const proposal = {
    ...rejected,
    recipient: {lockHash: actor, address},
    rewards: [{asset: {id: "points", kind: "points", symbol: "Points", decimals: 0}, amount: 1n}],
    data: {metadata: {contribution_type_tags: ["ckboost:expiration-seconds:604800"]}},
  };
  // The maximum is shorter than the form default but longer than the saved week.
  setState({selected: proposal, registry: {data: {tipping: {expirationSeconds: "1209600"}}}});
  jest.mocked(prepareCommunityTipAction).mockResolvedValue({...prepared, action: "resubmit"});
  mount(id);
  const form = screen.getByLabelText("Contribution summary").closest("form")!;
  const selects = form.querySelectorAll("select");
  expect(selects).toHaveLength(2);
  for (const select of selects) fireEvent.change(select, {target: {value: ""}});
  expect(screen.getByRole("combobox", {name: "Reward 1 asset"})).toHaveTextContent("Points");
  expect(screen.getByRole("combobox", {name: "Proposal expiration"})).toHaveTextContent("1 week");
  fill("Contribution summary", "Added profile transaction hash");
  await preview();
  expect(prepareCommunityTipAction).toHaveBeenCalledWith(scope, mockSigner, "resubmit", {
    row: proposal,
    expectedActor: actor,
    draft: {
      title: proposal.title,
      recipient: address,
      summary: "Added profile transaction hash",
      rewards: [{assetId: "points", amount: "1"}],
      expirationSeconds: "604800",
    },
  });
  expect(transport.sign).not.toHaveBeenCalled();
  expect(transport.broadcast).not.toHaveBeenCalled();
});

test.each([
  ["0", "0", "No expiration", "0"],
  ["432000", "604800", "5 days", "432000"],
  ["1209600", "604800", "1 week", "604800"],
])("resubmission respects the saved duration %s with a policy limit of %s", async (saved, max, label, expected) => {
  const proposal = {
    ...rejected,
    recipient: {lockHash: actor, address},
    data: {metadata: {contribution_type_tags: [`ckboost:expiration-seconds:${saved}`]}},
  };
  setState({selected: proposal, registry: {data: {tipping: {expirationSeconds: max}}}});
  jest.mocked(prepareCommunityTipAction).mockResolvedValue({...prepared, action: "resubmit"});
  mount(id);
  expect(screen.getByRole("combobox", {name: "Proposal expiration"})).toHaveTextContent(label);
  await preview();
  expect(prepareCommunityTipAction).toHaveBeenCalledWith(
    scope, mockSigner, "resubmit", expect.objectContaining({draft: expect.objectContaining({expirationSeconds: expected})})
  );
});

test("an intentionally cleared recipient is not overwritten by late data", () => {
  setState({selected: rejected});
  const rerender = mount(id);
  fill("Recipient CKB address", "Manual");
  fill("Recipient CKB address", "");
  rerender({selected: rejected, people: new Map([[other, {address}]])});
  expect(screen.getByLabelText("Recipient CKB address")).toHaveValue("");
});

test.each([
  null,
  {...runtime, schema: "ckboost-isolated-testnet-runtime/v5"},
  {...runtime, profileHash: other},
  {...runtime, communityAuthorization: {releaseId: "different"}},
])("no write or recovery outside the pinned QA runtime (%#)", (value) => {
  jest.mocked(getIsolatedRuntime).mockReturnValue(value as IsolatedRuntimeConfig | null);
  localStorage.setItem(lastKey, id);
  mount();
  const button = screen.getByRole("button", {name: "Submit for review"});
  expect(button).toBeDisabled();
  fireEvent.submit(button.closest("form")!);
  expect(transport.read).not.toHaveBeenCalled();
  expect(readCommunityTipCapability).not.toHaveBeenCalled();
  expect(prepareCommunityTipAction).not.toHaveBeenCalled();
});
test("rejects mismatched network even if the build profile matches", () => {
  setState({scope: {...scope, network: "mainnet"}});
  mount();
  expect(screen.getByRole("button", {name: "Submit for review"})).toBeDisabled();
  expect(readCommunityTipCapability).not.toHaveBeenCalled();
});
test("only the original verified proposer can resubmit a rejected proposal", () => {
  setState({selected: rejected, account: {isConnected: true, lockHash: other}});
  const rerender = mount(id);
  expect(screen.getByRole("alert")).toHaveTextContent(/Only the original/);
  rerender({selected: rejected, verifiedTelegram: false});
  expect(screen.getByRole("link", {name: /Verify identity/})).toHaveAttribute("href", "/revamp/profile/badges");
  rerender({selected: rejected, verifiedTelegram: false, verificationHref: "/qa/verification"});
  expect(screen.getByRole("link", {name: /Verify identity/})).toHaveAttribute("href", "/qa/verification");
  const button = screen.getByRole("button", {name: "Submit for review"});
  expect(button).toBeDisabled();
  fireEvent.submit(button.closest("form")!);
  expect(prepareCommunityTipAction).not.toHaveBeenCalled();
});
test("a failed contract check is retryable without losing a draft or signing", async () => {
  jest.mocked(readCommunityTipCapability).mockRejectedValueOnce(new Error("timeout"));
  mount();
  fill("Proposal title", "Keep my draft");
  fireEvent.click(await screen.findByRole("button", {name: "Retry contract check"}));
  await waitFor(() => expect(screen.getByRole("button", {name: "Submit for review"})).toBeEnabled());
  expect(screen.getByLabelText("Proposal title")).toHaveValue("Keep my draft");
  expect(readCommunityTipCapability).toHaveBeenLastCalledWith(scope, expect.any(AbortSignal));
  expect(transport.sign).not.toHaveBeenCalled();
});
test("a prepared transaction for the wrong wallet is never offered for signing", async () => {
  jest.mocked(prepareCommunityTipAction).mockResolvedValue({...prepared, action: "resubmit", actorLockHash: other});
  setState({selected: {...rejected, recipient: {lockHash: other, address}}});
  mount(id);
  const submit = screen.getByRole("button", {name: "Submit for review"});
  await waitFor(() => expect(submit).toBeEnabled());
  fireEvent.click(submit);
  expect(await screen.findByRole("alert")).toHaveTextContent(/wallet or proposal changed/);
  expect(screen.queryByRole("button", {name: "Continue to wallet"})).toBeNull();
  expect(transport.sign).not.toHaveBeenCalled();
});

test("recovered signatures are never automatically sent, and attempted sends stay check-only after a timeout", async () => {
  localStorage.setItem(lastKey, id);
  transport.read.mockReturnValue(signed);
  mount();
  const button = await screen.findByRole("button", {name: "Submit saved signature"});
  await waitFor(() => expect(button).toBeEnabled());
  expect(transport.broadcast).not.toHaveBeenCalled();
  transport.read.mockReturnValue(attempted);
  transport.broadcast.mockRejectedValue(new Error("timeout"));
  fireEvent.click(button);
  expect(await screen.findByRole("alert")).toHaveTextContent("timeout");
  expect(screen.queryByRole("button", {name: "Submit saved signature"})).toBeNull();
  fireEvent.click(screen.getByRole("button", {name: "Close dialog"}));
  fireEvent.click(screen.getByRole("button", {name: "Review saved transaction"}));
  expect(await screen.findByRole("button", {name: "Check confirmation"})).toBeEnabled();
  expect(transport.broadcast).toHaveBeenCalledTimes(1);
  expect(transport.sign).not.toHaveBeenCalled();
});

test("on edit the proposal ID wins over an unrelated pointer and its old creation is archived only after confirmation", async () => {
  setState({selected: rejected});
  localStorage.setItem(lastKey, other);
  transport.read.mockImplementation((key) => (key === id ? attempted : null));
  jest.mocked(confirmCommunityTipAction).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  mount(id);
  const check = await screen.findByRole("button", {name: "Check confirmation"});
  expect(transport.read).toHaveBeenCalledWith(id, actor);
  fireEvent.click(check);
  expect(await screen.findByText(/Awaiting six confirmations/)).toBeInTheDocument();
  expect(transport.archiveConfirmed).not.toHaveBeenCalled();
  fireEvent.click(check);
  await waitFor(() => expect(transport.archiveConfirmed).toHaveBeenCalledWith(scope.client, attempted, expect.any(Function)));
  expect(localStorage.getItem(lastKey)).toBe(other);
  expect(mockPush).toHaveBeenCalledWith(`/revamp/tipping/${id}`);
  expect(transport.sign).not.toHaveBeenCalled();
});

test("a submitted resubmission remains checkable after the proposal becomes pending", async () => {
  setState({selected: {...rejected, status: "pending"}});
  transport.read.mockReturnValue({...attempted, action: "resubmit"});
  localStorage.setItem(lastKey, id);
  jest.mocked(confirmCommunityTipAction).mockResolvedValue(true);
  mount(id);
  fireEvent.click(await screen.findByRole("button", {name: "Check confirmation"}));
  await waitFor(() => expect(mockPush).toHaveBeenCalled());
  expect(localStorage.getItem(lastKey)).toBeNull();
  expect(transport.sign).not.toHaveBeenCalled();
});

test("a wallet switch during a signature cancels submission and clears the previous wallet's review", async () => {
  let resolve!: (r: CommunityTipReceipt) => void;
  transport.sign.mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      })
  );
  const rerender = mount();
  fireEvent.click(await create());
  await waitFor(() => expect(transport.sign).toHaveBeenCalled());
  const guard = transport.sign.mock.calls[0][2]!;
  rerender({account: {isConnected: true, lockHash: other}});
  expect(guard()).toBe(false);
  await act(async () => {
    resolve(signed);
  });
  expect(transport.broadcast).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByLabelText("Proposal title")).toHaveValue("");
  expect(localStorage.getItem(lastKey)).toBe(id);
});

test("an unreadable pending receipt blocks a replacement until recovery succeeds", async () => {
  localStorage.setItem(lastKey, id);
  transport.read
    .mockImplementationOnce(() => {
      throw new Error("Unreadable receipt");
    })
    .mockReturnValue(attempted);
  mount();
  expect(screen.queryByRole("button", {name: "Submit for review"})).toBeNull();
  fireEvent.click(screen.getByRole("button", {name: "Retry recovery"}));
  expect(await screen.findByRole("button", {name: "Check confirmation"})).toBeEnabled();
  expect(transport.sign).not.toHaveBeenCalled();
});
