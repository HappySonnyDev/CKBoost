import React from "react";
import {act, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {neventEncode} from "nostr-tools/nip19";
import {RevampThemeProvider} from "../theme";
import {CommunityTipFormPage} from "../community-tip-form";
import {TransactionMonitor} from "../transaction-monitor";
import {usePendingTransactions} from "@/lib/providers/pending-transaction-provider";
import {usePublicTipping} from "@/lib/revamp/use-public-tipping";
import {getIsolatedRuntime, type IsolatedRuntimeConfig} from "@/lib/ckb/isolated-runtime.mjs";
import * as comments from "@/lib/revamp/qa-proposal-description";
import release from "@/config/community-tipping-release.json";
import {
  communityTipTransport,
  confirmCommunityTipAction,
  validateCommunityTipAction,
  prepareCommunityTipAction,
  readCommunityTipCapability,
  type CommunityTipPrepared,
  type CommunityTipReceipt,
} from "@/lib/revamp/community-tipping-transactions";

const mockPush = jest.fn(),
  mockOpen = jest.fn(),
  mockSigner = {signMessage: jest.fn()},
  mockPublish = jest.fn();
let mockConnectorOpen = false;
jest.mock("@/lib/revamp/qa-proposal-description", () => ({
  ProposalDraftMismatch: jest.requireActual("@/lib/revamp/qa-proposal-description").ProposalDraftMismatch,
  ProposalPublicationError: jest.requireActual("@/lib/revamp/qa-proposal-description").ProposalPublicationError,
  ProposalPublicationMissing: jest.requireActual("@/lib/revamp/qa-proposal-description").ProposalPublicationMissing,
  verifyPublishedProposalDescription: jest.fn(), retryProposalPublication: jest.fn(),
  localProposalEventId: jest.requireActual("@/lib/revamp/qa-proposal-description").localProposalEventId,
  authorizeProposalComments: jest.fn(), storeProposalDescription: jest.fn(), findSavedProposalDescription: jest.fn(),
  qaProposalStorageEnabled: jest.fn(), readProposalDescription: jest.fn(),
}));
jest.mock("../site-shell", () => ({RevampSiteShell: ({children}: React.PropsWithChildren) => <>{children}</>}));
jest.mock("@/lib/providers/pending-transaction-provider", () => ({usePendingTransactions: jest.fn()}));
jest.mock("../contributor-popover", () => ({ContributorPopover: () => null}));
jest.mock("next/navigation", () => ({useRouter: () => ({push: mockPush})}));
jest.mock("next/link", () => ({
  __esModule: true,
  default: ({children, href, onClick}: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} onClick={onClick}>{children}</a>
  ),
}));
jest.mock("@ckb-ccc/connector-react", () => ({
  ccc: {...jest.requireActual("@ckb-ccc/core"), useSigner: () => mockSigner, useCcc: () => ({open: mockOpen, isOpen: mockConnectorOpen})},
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
  validateCommunityTipAction: jest.fn(),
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
  verificationStatus: "verified",
  verificationHref: null,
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
function mount(tipId?: string, withMonitor = false) {
  const client = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: Infinity}}});
  const page = () => (
    <QueryClientProvider client={client}>
      <RevampThemeProvider>
        {withMonitor && <TransactionMonitor lockHash={actor}/>}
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
async function preview(name = "Submit for review") {
  const button = screen.getByRole("button", {name});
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
  mockConnectorOpen = false;
  localStorage.clear();
  sessionStorage.clear();
  global.fetch = jest.fn();
  setState();
  jest.mocked(getIsolatedRuntime).mockReturnValue(runtime);
  jest.mocked(readCommunityTipCapability).mockResolvedValue({available: true, reason: null});
  jest.mocked(prepareCommunityTipAction).mockResolvedValue(prepared);
  jest.mocked(validateCommunityTipAction).mockReturnValue({expiresAt: null} as ReturnType<typeof validateCommunityTipAction>);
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

test("closing the connector without an account allows an explicit reconnect and never activates the previous draft", async () => {
  const disconnected = {account: {isConnected: false, lockHash: null}, verificationStatus: "disconnected", verifiedTelegram: false};
  setState(disconnected);
  const rerender = mount();
  const connect = () => screen.getByRole("button", {name: "Connect wallet"});
  expect(connect()).not.toHaveFocus();
  fireEvent.click(connect());
  expect(mockOpen).toHaveBeenCalledTimes(1);
  mockConnectorOpen = true;
  rerender(disconnected);
  expect(connect()).toBeDisabled();
  mockConnectorOpen = false;
  rerender(disconnected);
  expect(connect()).toHaveFocus();
  expect(screen.getByText(/allow this site to access an account/i)).toBeInTheDocument();
  expect(screen.queryByLabelText("Proposal title")).toBeNull();
  fireEvent.click(connect());
  expect(mockOpen).toHaveBeenCalledTimes(2);
  rerender({});
  fill("Proposal title", "First account");
  rerender(disconnected);
  expect(screen.queryByLabelText("Proposal title")).toBeNull();
  rerender({account: {isConnected: true, lockHash: other}});
  expect(screen.getByLabelText("Proposal title")).toHaveValue("");
  expect(prepareCommunityTipAction).not.toHaveBeenCalled();
  expect(transport.sign).not.toHaveBeenCalled();
  expect(transport.broadcast).not.toHaveBeenCalled();
});

test("closing the shared wallet selector does not steal focus from other controls", () => {
  const disconnected = {account: {isConnected: false, lockHash: null}, verificationStatus: "disconnected", verifiedTelegram: false};
  setState(disconnected);
  const rerender = mount();
  const connect = screen.getByRole("button", {name: "Connect wallet"});
  const link = screen.getByRole("link", {name: "Tipping"});
  mockConnectorOpen = true;
  rerender(disconnected);
  mockConnectorOpen = false;
  rerender(disconnected);
  expect(connect).not.toHaveFocus();

  fireEvent.click(connect);
  mockConnectorOpen = true;
  rerender(disconnected);
  link.focus();
  mockConnectorOpen = false;
  rerender(disconnected);
  expect(link).toHaveFocus();
});

test("closing the wallet selector releases focus from its hidden shadow host on each retry", () => {
  const disconnected = {account: {isConnected: false, lockHash: null}, verificationStatus: "disconnected", verifiedTelegram: false};
  setState(disconnected);
  const rerender = mount();
  const connect = screen.getByRole("button", {name: "Connect wallet"});
  const host = render(React.createElement("ccc-connector", {tabIndex: -1})).container.firstElementChild as HTMLElement;
  for (let attempt = 0; attempt < 2; attempt++) {
    fireEvent.click(connect);
    mockConnectorOpen = true;
    rerender(disconnected);
    host.hidden = false;
    host.focus();
    expect(host).toHaveFocus();
    host.hidden = true;
    mockConnectorOpen = false;
    rerender(disconnected);
    expect(connect).toHaveFocus();
  }
  expect(mockOpen).toHaveBeenCalledTimes(2);
});

test("wallet address failures retry the wallet read before checking Telegram or opening the form", () => {
  const refresh = jest.fn(), retryVerification = jest.fn();
  const account = {isConnected: true, lockHash: null, refresh};
  setState({account, verificationStatus: "checking", verifiedTelegram: false});
  const rerender = mount();
  expect(screen.getByText(/checking your wallet account/i)).toBeInTheDocument();
  rerender({account: {...account, error: "No account"}, verificationStatus: "error", verifiedTelegram: false, retryVerification});
  expect(screen.queryByText(/Telegram/)).toBeNull();
  expect(screen.queryByLabelText("Proposal title")).toBeNull();
  fireEvent.click(screen.getByRole("button", {name: "Retry wallet"}));
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(retryVerification).not.toHaveBeenCalled();
  expect(mockOpen).not.toHaveBeenCalled();
  expect(transport.sign).not.toHaveBeenCalled();
  expect(transport.broadcast).not.toHaveBeenCalled();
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

test("a previous request with no receipt is identifiable but is never replayed", async () => {
  localStorage.setItem(lastKey, id);
  const rerender = mount();
  expect(await screen.findByText(/No receipt was saved/)).toBeInTheDocument();
  expect(screen.getByText(id)).toBeInTheDocument();
  expect(screen.queryByText("Review saved transaction")).toBeNull();
  rerender({rows: [rejected]});
  expect(screen.getByText(/View previous proposal/)).toHaveAttribute("href", `/revamp/tipping/${id}`);
  rerender({account: {isConnected: true, lockHash: other}});
  expect(screen.queryByText("Previous proposal ID")).toBeNull();
  expect(transport.sign).not.toHaveBeenCalled();
  expect(transport.broadcast).not.toHaveBeenCalled();
});

test("reports wallet dispatch only after preflight and clears it on a failed request", async () => {
  const canLeave = () => window.dispatchEvent(new Event("beforeunload", {cancelable: true}));
  let dispatch!: () => void;
  let reject!: (e: Error) => void;
  transport.sign.mockImplementationOnce((_signer, _prepared, _guard, _storage, onRequest) =>
    new Promise((_resolve, fail) => { dispatch = onRequest!; reject = fail; }));
  mount();
  const button = await create();
  expect(screen.getByText(prepared.transactionHash)).toBeInTheDocument();
  expect(canLeave()).toBe(true);
  fireEvent.click(button);
  expect(await screen.findByText(/Checking the transaction before/)).toBeVisible();
  expect(canLeave()).toBe(false);
  expect(screen.queryByText(/Waiting for your wallet/)).toBeNull();
  act(() => dispatch());
  expect(screen.getByText(/Waiting for your wallet/)).toBeVisible();
  expect(canLeave()).toBe(false);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow","1");
  fireEvent.click(screen.getByRole("button",{name:"Minimize signing progress"}));
  fireEvent.click(screen.getByRole("button",{name:"Expand signing progress"}));
  expect(transport.sign).toHaveBeenCalledTimes(1);
  await act(async () => reject(new Error("Wallet disconnected")));
  expect(await screen.findByRole("alert")).toHaveTextContent("Wallet disconnected");
  expect(canLeave()).toBe(true);
  expect(screen.queryByText(/Waiting for your wallet/)).toBeNull();
  expect(transport.broadcast).not.toHaveBeenCalled();
});

test("resubmission fills in a late recipient without resetting edits or copying the old metadata reference", async () => {
  setState({selected: rejected});
  jest.mocked(prepareCommunityTipAction).mockResolvedValue({...prepared, action: "resubmit"});
  const rerender = mount(id);
  fill("Contribution summary", "Revised");
  rerender({selected: rejected, people: new Map([[other, {address}]])});
  expect(screen.getByLabelText("Recipient CKB address")).toHaveValue(address);
  expect(screen.getByLabelText("Contribution summary")).toHaveValue("Revised");
  await preview("Resubmit for review");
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
  await preview("Resubmit for review");
  expect(screen.getByText("Requested reward · 1 Point")).toBeInTheDocument();
  expect(screen.getByText("Proposal expiration · 1 week")).toBeInTheDocument();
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

describe("rejected local QA descriptions on the regular edit route", () => {
  const local = jest.mocked(comments);
  const original = neventEncode({id: "ab".repeat(32)});
  const replacement = neventEncode({id: "cd".repeat(32)});
  const row = {
    ...rejected, recipient: {...rejected.recipient, address},
    data: {metadata: {...rejected.data.metadata, long_description: original, contribution_type_tags: ["Tutorial", "Fiber", "ckboost:expiration-seconds:2592000"]}},
  };
  beforeEach(() => {
    setState({selected: row, rows: [row], description: row.summary, localDescription: true});
    local.qaProposalStorageEnabled.mockReturnValue(true);
    local.readProposalDescription.mockReturnValue(row.summary);
    jest.mocked(prepareCommunityTipAction).mockResolvedValue({...prepared, action: "resubmit"});
  });
  async function review() {
    const submit = screen.getByRole("button", {name: "Resubmit for review"});
    await waitFor(() => expect(submit).toBeEnabled());
    await act(async () => {fireEvent.click(submit);});
  }

  test("a delayed full description never overwrites a manual revision", async () => {
    setState({selected: row, rows: [row], descriptionLoading: true});
    const change = mount(id);
    expect(screen.getByLabelText("Full description")).toHaveValue("");
    fill("Full description", "My revision");
    change({selected: row, rows: [row], localDescription: true, description: "Delayed content"});
    expect(screen.getByLabelText("Full description")).toHaveValue("My revision");
    expect(screen.getByLabelText("Short description")).toHaveValue(row.summary);
    expect(local.authorizeProposalComments).not.toHaveBeenCalled();
  });

  test("refreshes an expired unsigned preview while retaining the verified local event", async () => {
    const expiresAt = Date.now() + 60_000;
    const renewedAt = expiresAt + 3_600_000;
    jest.mocked(prepareCommunityTipAction)
      .mockResolvedValueOnce({...prepared, action: "resubmit", expiresAt})
      .mockResolvedValueOnce({...prepared, action: "resubmit", expiresAt: renewedAt});
    mount(id);
    await review();
    const next = await screen.findByRole("button", {name: "Continue to wallet"});
    expect(next).toBeEnabled();
    expect(screen.getByText(/ UTC$/)).toHaveAttribute("datetime", new Date(expiresAt).toISOString());
    const clock = jest.spyOn(Date, "now").mockReturnValue(expiresAt);
    try {
      fireEvent(document, new Event("visibilitychange"));
      expect(next).toBeDisabled();
      expect(screen.getByRole("alert")).toHaveTextContent("preview has expired");
      fireEvent.click(next);
      fireEvent.click(screen.getByRole("button", {name: "Refresh preview"}));
      expect(await screen.findByRole("button", {name: "Continue to wallet"})).toBeEnabled();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByText(/ UTC$/)).toHaveAttribute("datetime", new Date(renewedAt).toISOString());
      expect(prepareCommunityTipAction).toHaveBeenCalledTimes(2);
      expect(prepareCommunityTipAction).toHaveBeenLastCalledWith(scope, mockSigner, "resubmit", {
        row, expectedActor: actor, draft: expect.objectContaining({descriptionNevent: original}),
      });
      expect(local.authorizeProposalComments).not.toHaveBeenCalled();
      expect(transport.sign).not.toHaveBeenCalled();
      expect(transport.broadcast).not.toHaveBeenCalled();
    } finally { clock.mockRestore(); }
  });

  test("rechecks the deadline at click time even when the tab timer has not fired", async () => {
    const expiresAt = Date.now() + 60_000;
    jest.mocked(prepareCommunityTipAction).mockResolvedValue({...prepared, action:"resubmit", expiresAt});
    mount(id);
    await review();
    const next = await screen.findByRole("button", {name: "Continue to wallet"});
    const clock = jest.spyOn(Date, "now").mockReturnValue(expiresAt + 1);
    try {
      fireEvent.click(next);
      expect(await screen.findByRole("alert")).toHaveTextContent("preview has expired");
      expect(next).toBeDisabled();
      expect(transport.sign).not.toHaveBeenCalled();
    } finally { clock.mockRestore(); }
  });

  test("reuses its own matching event, rechecks it at signing and never silently falls back", async () => {
    mount(id);
    await review();
    expect(screen.queryByRole("button", {name: "Review transaction"})).toBeNull();
    expect(local.readProposalDescription).toHaveBeenCalledWith(original, {actor, draft: {
      title: row.title, summary: row.summary, recipient: address, rewards: [{assetId: "ckb", amount: "100"}],
      expirationSeconds: "2592000", contributionType: "Tutorial", additionalTags: ["Fiber"],
      fullDescription: row.summary, recipientMode: "address",
    }});
    const sign = await screen.findByRole("button", {name: "Continue to wallet"});
    expect(prepareCommunityTipAction).toHaveBeenCalledTimes(1);
    expect(prepareCommunityTipAction).toHaveBeenCalledWith(scope, mockSigner, "resubmit", {
      expectedActor: actor, row, draft: expect.objectContaining({descriptionNevent: original}),
    });
    local.readProposalDescription.mockImplementation(() => {throw new Error("Missing original record");});
    fireEvent.click(sign);
    expect(await screen.findByText("Missing original record")).toBeInTheDocument();
    expect(local.authorizeProposalComments).not.toHaveBeenCalled();
    expect(transport.sign).not.toHaveBeenCalled();
    expect(transport.broadcast).not.toHaveBeenCalled();
  });

  test("ignores pasted outer whitespace when verifying a revision and restores focus on cancel", async () => {
    mount(id);
    fill("Proposal title", " " + row.title + " ");
    fill("Recipient CKB address", " " + address + "\n");
    const pasted = "\n" + row.summary + "\n ";
    fill("Full description", pasted);
    await review();
    await screen.findByRole("button", {name: "Continue to wallet"});
    expect(local.readProposalDescription).toHaveBeenCalledWith(original, {actor,
      draft: expect.objectContaining({title: row.title, summary: row.summary, recipient: address}),
    });
    fireEvent.click(screen.getByRole("button", {name: "Cancel"}));
    await waitFor(() => expect(screen.getByRole("button", {name: "Resubmit for review"})).toHaveFocus());
    expect(screen.getByLabelText("Full description")).toHaveValue(pasted);
    expect(local.authorizeProposalComments).not.toHaveBeenCalled();
    expect(prepareCommunityTipAction).toHaveBeenCalledTimes(1);
    expect(transport.sign).not.toHaveBeenCalled();
    expect(transport.broadcast).not.toHaveBeenCalled();
  });

  test("keeps the paragraph and link together in the new authorization and resubmission", async () => {
    const summary = row.summary + "\n\nhttps://example.org/qa";
    local.readProposalDescription.mockImplementation((reference) => {
      if (reference !== replacement) throw new comments.ProposalDraftMismatch();
      return summary;
    });
    local.authorizeProposalComments.mockResolvedValue({actor, draftHash: hash("6")});
    local.storeProposalDescription.mockResolvedValue({text: summary, reference: replacement});
    mount(id);
    fill("Full description", " " + summary + "\n");
    await review();
    fireEvent.click(await screen.findByRole("button", {name: "Sign new version"}));
    await screen.findByRole("button", {name: "Continue to wallet"});
    expect(local.authorizeProposalComments).toHaveBeenCalledWith(mockSigner, actor,
      expect.objectContaining({summary: row.summary, fullDescription: summary}), expect.any(Function));
    expect(prepareCommunityTipAction).toHaveBeenCalledWith(scope, mockSigner, "resubmit", {
      expectedActor: actor, row, draft: expect.objectContaining({descriptionNevent: replacement, summary: row.summary, fullDescription: summary}),
    });
    expect(transport.sign).not.toHaveBeenCalled();
    expect(transport.broadcast).not.toHaveBeenCalled();
  });

  test("editing a reward requires explicit authorization and only the new verified event enters review", async () => {
    local.readProposalDescription.mockImplementation((reference) => {
      if (reference !== replacement) throw new comments.ProposalDraftMismatch();
      return row.summary;
    });
    local.authorizeProposalComments.mockResolvedValue({actor, draftHash: hash("6")});
    local.storeProposalDescription.mockResolvedValue({text: row.summary, reference: replacement});
    mount(id);
    fill("Reward 1 amount", "101");
    await review();
    expect(await screen.findByText(/This draft has changed/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(original)).toBeInTheDocument();
    expect(local.authorizeProposalComments).not.toHaveBeenCalled();
    expect(prepareCommunityTipAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", {name: "Sign new version"}));
    await screen.findByRole("button", {name: "Continue to wallet"});
    expect(local.authorizeProposalComments).toHaveBeenCalledWith(mockSigner, actor,
      expect.objectContaining({rewards: [{assetId: "ckb", amount: "101"}]}), expect.any(Function));
    fireEvent.click(screen.getByRole("button", {name: "Cancel"}));
    await review();
    await screen.findByRole("button", {name: "Continue to wallet"});
    expect(local.authorizeProposalComments).toHaveBeenCalledTimes(1);
    expect(prepareCommunityTipAction).toHaveBeenCalledWith(scope, mockSigner, "resubmit", {
      expectedActor: actor, row, draft: expect.objectContaining({descriptionNevent: replacement, rewards: [{assetId: "ckb", amount: "101"}]}),
    });
    expect(transport.sign).not.toHaveBeenCalled();
    expect(transport.broadcast).not.toHaveBeenCalled();
  });

  test("the original proposal and late content cannot overwrite a recovered revision", async () => {
    local.readProposalDescription.mockImplementation(reference => {
      if (reference !== replacement) throw new comments.ProposalDraftMismatch();
      return "My revised text";
    });
    local.authorizeProposalComments.mockResolvedValue({actor, draftHash: hash("6")});
    local.storeProposalDescription.mockResolvedValue({text: "My revised text", reference: replacement});
    const change = mount(id);
    fill("Full description", "My revised text");
    await review();
    fireEvent.click(await screen.findByRole("button", {name: "Sign new version"}));
    await screen.findByRole("button", {name: "Continue to wallet"});
    expect(sessionStorage.getItem(`ckboost:qa:tip-draft:v1:${release.protocolHash}:${actor}:new`)).toBeNull();
    change({account: {lockHash: null, isConnected: false}});
    change({loading: true});
    change({selected: row, rows: [row], description: "Delayed original"});
    expect(screen.getByLabelText("Full description")).toHaveValue("My revised text");
    local.findSavedProposalDescription.mockReturnValue(replacement);
    await review();
    await screen.findByRole("button", {name: "Continue to wallet"});
    expect(prepareCommunityTipAction).toHaveBeenLastCalledWith(scope, mockSigner, "resubmit", {
      expectedActor: actor, row, draft: expect.objectContaining({descriptionNevent: replacement, fullDescription: "My revised text"}),
    });
    expect(local.authorizeProposalComments).toHaveBeenCalledTimes(1);
    expect(transport.sign).not.toHaveBeenCalled();
  });

  test("a missing record cannot be dropped, and a pending receipt wins over replacement", async () => {
    local.readProposalDescription.mockImplementation(() => {throw new Error("Missing original record");});
    mount(id);
    await review();
    expect(await screen.findByText("Missing original record")).toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Continue to wallet"})).toBeNull();
    transport.read.mockReturnValue({...attempted, action: "resubmit"});
    fireEvent.click(screen.getByRole("button", {name: "Sign new version"}));
    expect(await screen.findByRole("button", {name: "Check confirmation"})).toBeEnabled();
    expect(local.authorizeProposalComments).not.toHaveBeenCalled();
    expect(prepareCommunityTipAction).not.toHaveBeenCalled();
    expect(transport.sign).not.toHaveBeenCalled();
  });

  test("unavailable local QA storage blocks replacement without losing the reference", async () => {
    local.qaProposalStorageEnabled.mockReturnValue(false);
    mount(id);
    await review();
    expect(await screen.findByRole("button", {name: "Sign new version"})).toBeDisabled();
    expect(screen.getByText(original)).toBeInTheDocument();
    expect(local.readProposalDescription).not.toHaveBeenCalled();
    expect(prepareCommunityTipAction).not.toHaveBeenCalled();
  });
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
  await preview("Resubmit for review");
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
test("edit read failure and unavailable proposal are distinct from an unauthorized wallet", async () => {
  const refresh = jest.fn();
  const proposal = {...rejected, rejectionReason: "Add a verification link."};
  setState({selected: proposal, error: new Error("timeout"), refresh});
  const rerender = mount(id);
  expect(screen.getByRole("alert")).toHaveTextContent("Could not load the proposal.");
  expect(screen.queryByLabelText("Proposal title")).toBeNull();
  fireEvent.click(screen.getByRole("button", {name: "Retry"}));
  expect(refresh).toHaveBeenCalledTimes(1);
  rerender({refresh});
  expect(screen.getByRole("alert")).toHaveTextContent("unavailable in the current protocol");
  rerender({selected: proposal});
  expect(screen.getByRole("heading", {name: "Edit tip proposal"})).toBeVisible();
  expect(screen.getByText(proposal.rejectionReason)).toBeVisible();
  expect(screen.getByLabelText("Proposal title")).toHaveValue(proposal.title);
  expect(screen.getByRole("link", {name: "Cancel"})).toHaveAttribute("href", `/revamp/tipping/${id}`);
  await waitFor(() => expect(screen.getByRole("button", {name: "Resubmit for review"})).toBeEnabled());
  expect(prepareCommunityTipAction).not.toHaveBeenCalled();
  expect(transport.sign).not.toHaveBeenCalled();
});

test("a failed refresh blocks signing a previously reviewed edit", async () => {
  const proposal = {...rejected, recipient: {lockHash: other, address}};
  setState({selected: proposal});
  jest.mocked(prepareCommunityTipAction).mockResolvedValue({...prepared, action: "resubmit"});
  const rerender = mount(id);
  const sign = await preview("Resubmit for review");
  rerender({selected: proposal, error: new Error("stale proposal")});
  expect(sign).toBeDisabled();
  fireEvent.click(sign);
  expect(transport.sign).not.toHaveBeenCalled();
});

test("only the original verified proposer can resubmit a rejected proposal", () => {
  setState({selected: rejected, account: {isConnected: true, lockHash: other}});
  const rerender = mount(id);
  expect(screen.getByRole("alert")).toHaveTextContent(/Only the original/);
  const retryVerification = jest.fn();
  const unverified = {selected: rejected, verifiedTelegram: false, verificationStatus: "unverified", retryVerification};
  rerender(unverified);
  expect(screen.queryByRole("link", {name: /Verify identity|local QA verification/})).toBeNull();
  expect(screen.getByText(/Switch to a Telegram-verified QA wallet/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name:"Check verification"}));
  expect(retryVerification).toHaveBeenCalledTimes(1);
  rerender({...unverified, verificationHref: "/revamp/qa/telegram"});
  expect(screen.getByRole("link", {name: /local QA verification/})).toHaveAttribute("href", "/revamp/qa/telegram");
  expect(global.fetch).not.toHaveBeenCalled();
  rerender({...unverified, verificationHref: "/identity"});
  expect(screen.getByRole("link", {name: /Verify identity/})).toHaveAttribute("href", "/identity");
  const button = screen.getByRole("button", {name: "Resubmit for review"});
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
  const submit = screen.getByRole("button", {name: "Resubmit for review"});
  await waitFor(() => expect(submit).toBeEnabled());
  fireEvent.click(submit);
  expect(await screen.findByRole("alert")).toHaveTextContent(/wallet or proposal changed/);
  expect(screen.queryByRole("button", {name: "Continue to wallet"})).toBeNull();
  expect(transport.sign).not.toHaveBeenCalled();
});

test.each(["create", "resubmit"] as const)("expired signed %s can only check the original receipt", async action => {
  const receipt = {...signed, action, expiresAt: null};
  localStorage.setItem(lastKey, id);
  transport.read.mockReturnValue(receipt);
  jest.mocked(validateCommunityTipAction).mockReturnValue({expiresAt: Date.now() - 10} as ReturnType<typeof validateCommunityTipAction>);
  mount(action === "resubmit" ? id : undefined);
  expect(await screen.findByRole("alert")).toHaveTextContent("signed proposal has expired");
  expect(validateCommunityTipAction).toHaveBeenCalledWith(receipt);
  expect(screen.queryByRole("button", {name: "Submit saved signature"})).toBeNull();
  jest.mocked(confirmCommunityTipAction).mockResolvedValue(true);
  fireEvent.click(screen.getByRole("button", {name: "Check confirmation"}));
  await waitFor(() => expect(transport.archiveConfirmed).toHaveBeenCalledWith(scope.client, receipt, expect.any(Function)));
  expect(transport.sign).not.toHaveBeenCalled();
  expect(transport.broadcast).not.toHaveBeenCalled();
});

test("a receipt with an unverifiable deadline does not enable sending", async () => {
  localStorage.setItem(lastKey, id);
  transport.read.mockReturnValue(signed);
  jest.mocked(validateCommunityTipAction).mockImplementation(() => { throw Error("Invalid deadline"); });
  mount();
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not verify the saved proposal deadline");
  expect(screen.queryByRole("button", {name: "Submit saved signature"})).toBeNull();
  expect(screen.getByRole("button", {name: "Check confirmation"})).toBeEnabled();
  expect(transport.broadcast).not.toHaveBeenCalled();
});

test("expiry during wallet approval saves the receipt but never sends it", async () => {
  const expiresAt = Date.now() + 60_000;
  jest.mocked(prepareCommunityTipAction).mockResolvedValue({...prepared, expiresAt});
  jest.mocked(validateCommunityTipAction).mockReturnValue({expiresAt} as ReturnType<typeof validateCommunityTipAction>);
  mount();
  const button = await create();
  const clock = jest.spyOn(Date, "now");
  try {
    transport.sign.mockImplementationOnce(async () => {
      clock.mockReturnValue(expiresAt);
      return signed;
    });
    fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent("signed proposal has expired");
    expect(screen.getByRole("button", {name: "Check confirmation"})).toBeEnabled();
    expect(transport.sign).toHaveBeenCalledTimes(1);
    expect(transport.broadcast).not.toHaveBeenCalled();
  } finally { clock.mockRestore(); }
});

test.each([new Error("timeout"), Object.assign(new Error("Submission status unknown"), {code: 4001})])("attempted sends stay check-only after %s", async failure => {
  localStorage.setItem(lastKey, id);
  transport.read.mockReturnValue(signed);
  mount();
  const button = await screen.findByRole("button", {name: "Submit saved signature"});
  await waitFor(() => expect(button).toBeEnabled());
  expect(transport.broadcast).not.toHaveBeenCalled();
  transport.read.mockReturnValue(attempted);
  transport.broadcast.mockRejectedValue(failure);
  fireEvent.click(button);
  expect(await screen.findByRole("alert")).toHaveTextContent(failure.message);
  expect(screen.queryByText(/You canceled the transaction/)).toBeNull();
  expect(localStorage.getItem(lastKey)).toBe(id);
  expect(screen.queryByRole("button", {name: "Submit saved signature"})).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", {name: "Close"}));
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
  expect(screen.getByRole("link", {name: "View proposal"})).toHaveAttribute("href", `/revamp/tipping/${id}`);
  expect(screen.getByRole("link", {name: "View proposal"})).toHaveFocus();
  expect(screen.queryByRole("button", {name: "Resubmit for review"})).toBeNull();
  expect(transport.sign).not.toHaveBeenCalled();
});

test("after confirmation the creation form stays locked during navigation and has a direct fallback", async () => {
  const rerender = mount();
  fireEvent.click(await create());
  jest.mocked(confirmCommunityTipAction).mockResolvedValue(true);
  fireEvent.click(await screen.findByRole("button", {name: "Check confirmation"}));
  const href = `/revamp/tipping/${id}`;
  expect(await screen.findByRole("link", {name: "View proposal"})).toHaveAttribute("href", href);
  expect(mockPush).toHaveBeenCalledWith(href);
  rerender({loading: true});
  rerender({loading: false});
  expect(screen.queryByRole("button", {name: "Submit for review"})).toBeNull();
  expect(screen.queryByRole("button", {name: "Check confirmation"})).toBeNull();
  expect(screen.getByRole("link", {name: "View proposal"})).toHaveAttribute("href", href);
  expect(transport.sign).toHaveBeenCalledTimes(1);
  expect(transport.broadcast).toHaveBeenCalledTimes(1);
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

test("checking and failed identity reads preserve the draft and cannot prepare a proposal", async () => {
  const retryVerification = jest.fn();
  const rerender = mount();
  const submit = screen.getByRole("button", {name: "Submit for review"});
  await waitFor(() => expect(submit).toBeEnabled());
  fill("Proposal title", "Keep this title");
  rerender({verificationStatus: "checking"});
  expect(screen.getByText("Checking Telegram verification…")).toBeInTheDocument();
  expect(screen.queryByRole("link", {name: /Verify identity/})).toBeNull();
  expect(submit).toBeDisabled();
  fireEvent.submit(submit.closest("form")!);
  rerender({verificationStatus: "error", retryVerification});
  expect(screen.queryByRole("link", {name: /Verify identity/})).toBeNull();
  expect(submit).toBeDisabled();
  fireEvent.submit(submit.closest("form")!);
  fireEvent.click(screen.getByRole("button", {name: "Retry verification"}));
  expect(retryVerification).toHaveBeenCalledTimes(1);
  rerender({});
  expect(submit).toBeEnabled();
  expect(screen.getByLabelText("Proposal title")).toHaveValue("Keep this title");
  expect(prepareCommunityTipAction).not.toHaveBeenCalled();
});

test("verification errors prevent signing an open review and allow a retry in the dialog", async () => {
  const retryVerification = jest.fn();
  const rerender = mount();
  const wallet = await create();
  rerender({verificationStatus: "error", retryVerification});
  expect(wallet).toBeDisabled();
  fireEvent.click(wallet);
  expect(transport.sign).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", {name: "Retry verification"}));
  expect(retryVerification).toHaveBeenCalledTimes(1);
  rerender({});
  expect(wallet).toBeEnabled();
});

test("a signed receipt remains checkable if verification fails, without enabling submission", async () => {
  localStorage.setItem(lastKey, id);
  transport.read.mockReturnValue(signed);
  setState({verificationStatus: "error", retryVerification: jest.fn()});
  mount();
  const submit = await screen.findByRole("button", {name: "Submit saved signature"});
  expect(submit).toBeDisabled();
  fireEvent.click(submit);
  expect(transport.broadcast).not.toHaveBeenCalled();
  expect(screen.getByRole("button", {name: "Check confirmation"})).toBeEnabled();
});

function qaRegistry(expirationSeconds = "2592000", typeHash = release.registryTypeHash) {
  return {
    available: true,
    data: {protocolTypeHash: release.protocolHash, tipping: {expirationSeconds}},
    cell: {cellOutput: {type: {hash: () => typeHash}}},
  };
}
function expirationSelect() {
  return screen.getByRole("combobox", {name: "Proposal expiration"}).closest("form")!.querySelectorAll("select")[1];
}

test("a new independent QA proposal can explicitly request one hour without changing the default", async () => {
  setState({registry: qaRegistry()});
  mount();
  await waitFor(() => expect(expirationSelect().querySelector('option[value="3600"]')).toHaveTextContent("1 hour · QA"));
  const trigger = screen.getByRole("combobox", {name: "Proposal expiration"});
  expect(trigger).toHaveTextContent("1 month");
  fireEvent.change(expirationSelect(), {target: {value: "3600"}});
  expect(trigger).toHaveTextContent("1 hour · QA");
  expect(expirationSelect().querySelectorAll('option[value="3600"]')).toHaveLength(1);
  fill("Proposal title", "Expiry check");
  fill("Recipient CKB address", address);
  fill("Contribution summary", "Verify the two-vote threshold");
  fill("Reward 1 amount", "1000");
  await preview();
  expect(prepareCommunityTipAction).toHaveBeenCalledWith(scope, mockSigner, "create", expect.objectContaining({
    draft: expect.objectContaining({expirationSeconds:"3600", rewards:[{assetId:"ckb",amount:"1000"}]}),
  }));
  expect(screen.getByText("Proposal expiration · 1 hour · QA")).toBeInTheDocument();
  expect(transport.sign).not.toHaveBeenCalled();
  expect(transport.broadcast).not.toHaveBeenCalled();
});

test("the QA shortcut requires a live matching registry and sufficient policy duration", async () => {
  const rerender = mount();
  await waitFor(() => expect(screen.getByRole("button", {name:"Submit for review"})).toBeEnabled());
  expect(expirationSelect().querySelector('option[value="3600"]')).toBeNull();
  rerender({registry:qaRegistry("2592000", other)});
  expect(expirationSelect().querySelector('option[value="3600"]')).toBeNull();
  rerender({registry:qaRegistry(),settingsError:new Error("stale policy")});
  expect(expirationSelect().querySelector('option[value="3600"]')).toBeNull();
  rerender({registry:qaRegistry("0")});
  expect(expirationSelect().querySelector('option[value="3600"]')).toHaveTextContent("1 hour · QA");
  rerender({registry:qaRegistry("1800")});
  expect(expirationSelect().querySelector('option[value="3600"]')).toBeNull();
});

test("editing a rejected proposal does not add the one-hour QA shortcut", async () => {
  setState({registry:qaRegistry(), selected:rejected});
  mount(id);
  await waitFor(() => expect(screen.getByRole("button", {name:"Resubmit for review"})).toBeEnabled());
  expect(expirationSelect().querySelector('option[value="3600"]')).toBeNull();
});

test("the one-hour shortcut is absent outside the isolated QA deployment", () => {
  jest.mocked(getIsolatedRuntime).mockReturnValue(null);
  setState({registry:qaRegistry()});
  mount();
  expect(expirationSelect().querySelector('option[value="3600"]')).toBeNull();
  expect(readCommunityTipCapability).not.toHaveBeenCalled();
});

test("long expiration options follow the current proposal policy and clamp when it changes", async () => {
  const policy = (expirationSeconds: string) => ({registry: {data: {tipping: {expirationSeconds}}}});
  setState(policy("0"));
  const rerender = mount();
  const trigger = screen.getByRole("combobox", {name: "Proposal expiration"});
  const options = () => trigger.closest("form")!.querySelectorAll("select")[1];
  expect(options().querySelector('option[value="5184000"]')).toBeInTheDocument();
  fireEvent.change(options(), {target: {value: "15552000"}});
  expect(trigger).toHaveTextContent("6 months");
  rerender(policy("5184000"));
  expect(trigger).toHaveTextContent("2 months");
  expect(options().querySelector('option[value="15552000"], option[value="0"]')).toBeNull();
  rerender(policy("604800"));
  expect(trigger).toHaveTextContent("1 week");
  expect(options().querySelector('option[value="5184000"]')).toBeNull();
  await waitFor(() => expect(screen.getByRole("button", {name: "Submit for review"})).toBeEnabled());
  expect(prepareCommunityTipAction).not.toHaveBeenCalled();
});

test("resubmission keeps a custom saved duration selectable after changes", async () => {
  const selected = {...rejected, data: {metadata: {contribution_type_tags: ["ckboost:expiration-seconds:432000"]}}};
  setState({selected, registry: {data: {tipping: {expirationSeconds: "604800"}}}});
  mount(id);
  const trigger = screen.getByRole("combobox", {name: "Proposal expiration"});
  const options = () => trigger.closest("form")!.querySelectorAll("select")[1];
  expect(trigger).toHaveTextContent("5 days");
  fireEvent.change(options(), {target: {value: "604800"}});
  expect(trigger).toHaveTextContent("1 week");
  fireEvent.change(options(), {target: {value: "432000"}});
  expect(trigger).toHaveTextContent("5 days");
  await waitFor(() => expect(screen.getByRole("button", {name: "Resubmit for review"})).toBeEnabled());
  expect(prepareCommunityTipAction).not.toHaveBeenCalled();
});

test("changing the reward asset never carries the old numeric amount into a new unit", async () => {
  mount();
  const field = screen.getByLabelText("Reward 1 amount");
  const select = field.closest("form")!.querySelector("select")!;
  fill("Reward 1 amount", "1500");
  expect(field).toHaveValue("1,500");
  fireEvent.change(select, {target: {value: "points"}});
  expect(field).toHaveValue("");
  fill("Reward 1 amount", "1");
  expect(field).toHaveValue("1");
  fireEvent.change(select, {target: {value: "ckb"}});
  expect(field).toHaveValue("");
  await waitFor(() => expect(screen.getByRole("button", {name: "Submit for review"})).toBeEnabled());
  expect(prepareCommunityTipAction).not.toHaveBeenCalled();
});

test("focus follows the new reward even at the asset limit and returns to Add after removal", async () => {
  mount();
  await waitFor(() => expect(screen.getByRole("button", {name: "Submit for review"})).toBeEnabled());
  const add = screen.getByRole("button", {name: "Add reward"});
  add.focus();
  fireEvent.click(add);
  expect(add).toBeDisabled();
  expect(screen.getByLabelText("Reward 2 amount")).toHaveFocus();
  for (const index of [2, 1]) {
    const remove = screen.getByRole("button", {name: `Remove reward ${index}`});
    act(() => remove.focus());
    fireEvent.click(remove);
    expect(remove).not.toBeInTheDocument();
    expect(add).toBeEnabled();
    expect(add).toHaveFocus();
  }
  fireEvent.click(add);
  expect(screen.getByLabelText("Reward 1 amount")).toHaveFocus();
  expect(prepareCommunityTipAction).not.toHaveBeenCalled();
});

test("refocusing a grouped reward keeps the ungrouped amount selected for replacement", () => {
  mount();
  const amount = screen.getByLabelText("Reward 1 amount") as HTMLInputElement;
  fill("Reward 1 amount", "1500.00000001");
  expect(amount).toHaveValue("1,500.00000001");
  act(() => amount.focus());
  expect(amount).toHaveValue("1500.00000001");
  expect(amount.selectionStart).toBe(0);
  expect(amount.selectionEnd).toBe(amount.value.length);
});

test("reward rows keep exact grouped values, prevent duplicate assets and preserve the remaining amount", async () => {
  mount();
  const first = screen.getByLabelText("Reward 1 amount");
  fireEvent.focus(first);
  fill("Reward 1 amount", "1,500.00000001");
  expect(first).toHaveValue("1500.00000001");
  fireEvent.blur(first);
  expect(first).toHaveValue("1,500.00000001");
  const add = screen.getByRole("button", {name: "Add reward"});
  fireEvent.click(add);
  expect(add).toBeDisabled();
  expect(screen.getByRole("combobox", {name: "Reward 2 asset"})).toHaveTextContent("Points");
  const second = first.closest("form")!.querySelectorAll("select")[1];
  fireEvent.change(second, {target: {value: "ckb"}});
  expect(screen.getByRole("combobox", {name: "Reward 2 asset"})).toHaveTextContent("Points");
  fill("Reward 2 amount", "45");
  fireEvent.click(screen.getByRole("button", {name: "Remove reward 1"}));
  expect(add).toBeEnabled();
  expect(screen.getByRole("combobox", {name: "Reward 1 asset"})).toHaveTextContent("Points");
  expect(screen.getByLabelText("Reward 1 amount")).toHaveValue("45");
  fireEvent.click(screen.getByRole("button", {name: "Remove reward 1"}));
  const submit = screen.getByRole("button", {name: "Submit for review"});
  await waitFor(() => expect(submit).toBeEnabled());
  fireEvent.click(submit);
  expect(screen.getByText(/Add at least one reward/)).toBeInTheDocument();
  expect(screen.getByRole("link", {name: "Cancel"})).toHaveAttribute("href", "/revamp/tipping");
  expect(prepareCommunityTipAction).not.toHaveBeenCalled();
  expect(transport.sign).not.toHaveBeenCalled();
});

test("malformed group separators and missing fields have inline errors and cannot reach review", async () => {
  mount();
  fill("Reward 1 amount", "1,50");
  const submit = screen.getByRole("button", {name: "Submit for review"});
  await waitFor(() => expect(submit).toBeEnabled());
  fireEvent.click(submit);
  expect(screen.getByLabelText("Reward 1 amount")).toHaveValue("1,50");
  expect(screen.getByLabelText("Reward 1 amount")).toHaveAccessibleDescription("Enter a valid non-negative decimal amount.");
  for (const label of ["Proposal title", "Recipient CKB address", "Contribution summary", "Reward 1 amount"]) {
    const field = screen.getByLabelText(label);
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(document.getElementById(field.getAttribute("aria-describedby")!)).toHaveAttribute("role", "alert");
  }
  expect(screen.getByLabelText("Proposal title")).toHaveFocus();
  fill("Proposal title", "QA local");
  expect(screen.getByLabelText("Proposal title")).toHaveFocus();
  expect(screen.getByLabelText("Proposal title")).toHaveAttribute("aria-invalid", "false");
  expect(screen.getByLabelText("Reward 1 amount")).toHaveAccessibleDescription("Enter a valid non-negative decimal amount.");
  fireEvent.click(submit);
  expect(screen.getByLabelText("Recipient CKB address")).toHaveFocus();
  expect(prepareCommunityTipAction).not.toHaveBeenCalled();
  expect(transport.sign).not.toHaveBeenCalled();
});

test("after a failed review, the user can correct the amount or add a deleted reward", async () => {
  mount();
  fill("Proposal title", "QA local");
  fill("Recipient CKB address", address);
  fill("Contribution summary", "Fix missing rewards");
  fill("Reward 1 amount", "0");
  const submit = screen.getByRole("button", {name: "Submit for review"});
  await waitFor(() => expect(submit).toBeEnabled());
  fireEvent.click(submit);
  expect(screen.getByLabelText("Reward 1 amount")).toHaveFocus();
  expect(screen.getByLabelText("Reward 1 amount")).toHaveAccessibleDescription(/Add at least one reward/);
  fireEvent.click(screen.getByRole("button", {name: "Remove reward 1"}));
  fireEvent.click(submit);
  const add = screen.getByRole("button", {name: "Add reward"});
  expect(add).toHaveFocus();
  expect(add).toHaveAccessibleDescription(/Add at least one reward/);
  fireEvent.click(add);
  fill("Reward 1 amount", "100");
  expect(screen.queryByText(/Add at least one reward/)).toBeNull();
  expect(transport.sign).not.toHaveBeenCalled();
});

describe("isolated proposal comments", () => {
  const local = jest.mocked(comments);
  const authorization = {actor, draftHash: hash("6")};
  const description = {text: "Local content", reference: "nevent1abc"};
  beforeEach(() => {
    window.history.replaceState(null, "", "/revamp/tipping/new?qaComments=local");
    local.qaProposalStorageEnabled.mockReturnValue(true);
    local.authorizeProposalComments.mockResolvedValue(authorization);
    local.storeProposalDescription.mockResolvedValue(description);
    local.readProposalDescription.mockReturnValue(description.text);
  });
  afterEach(() => window.history.replaceState(null, "", "/"));
  const scroll = HTMLElement.prototype.scrollIntoView;
  beforeAll(() => {HTMLElement.prototype.scrollIntoView = jest.fn();});
  afterAll(() => {HTMLElement.prototype.scrollIntoView = scroll;});
  async function choose(label: string, value: string) {
    fireEvent.keyDown(screen.getByRole("combobox", {name: label}), {key: "Enter"});
    fireEvent.click(await screen.findByRole("option", {name: value}));
  }

  test.each([
    "**Independent Testnet QA**\n\n![Evidence](https://example.test/qa.png)\n\n<script>hidden()</script>",
    '<p><strong>Independent Testnet QA</strong></p><p><img alt="Evidence" src="https://example.test/qa.png"></p><script>hidden()</script>',
  ])("the regular QA route binds the selected type, tags, lock hash and both descriptions to the same draft %#", async fullDescription => {
    window.history.replaceState(null, "", "/revamp/tipping/new");
    local.storeProposalDescription.mockResolvedValue({...description, text: fullDescription});
    local.readProposalDescription.mockReturnValue(fullDescription);
    function checkReview() {
      const dialog = screen.getByRole("dialog");
      expect(screen.getByText("Independent Testnet QA", {selector: "strong"})).toBeVisible();
      expect(screen.getByRole("link", {name: "Evidence"})).toHaveAttribute("href", "https://example.test/qa.png");
      expect(dialog.querySelector("img,script")).toBeNull();
      const summary = screen.getByText("Original text", {selector: "summary"});
      expect(summary.parentElement).not.toHaveAttribute("open");
      fireEvent.click(summary);
      expect(summary.nextElementSibling?.textContent).toBe(fullDescription);
      expect(transport.sign).not.toHaveBeenCalled();
    }
    mount();
    fill("Proposal title", "QA local");
    fireEvent.click(screen.getByRole("combobox", {name: "Additional tags"}));
    fireEvent.click(await screen.findByRole("option", {name: "Fiber"}));
    fireEvent.keyDown(screen.getByRole("combobox", {name:"Search or add tags"}), {key:"Escape"});
    await choose("Contribution type", "Tutorial");
    fill("Recipient CKB address", address);
    await choose("Input method", "Lock hash");
    expect(screen.getByLabelText("Recipient lock hash")).toHaveValue("");
    fill("Recipient lock hash", "0x1234");
    fill("Short description", "Short text");
    fill("Full description", fullDescription);
    fill("Reward 1 amount", "100");
    const start = screen.getByRole("button", {name: "Submit for review"});
    await waitFor(() => expect(start).toBeEnabled());
    fireEvent.click(start);
    expect(await screen.findByText(/complete nonzero 32-byte lock hash/)).toBeVisible();
    expect(local.authorizeProposalComments).not.toHaveBeenCalled();
    fill("Recipient lock hash", other);
    fireEvent.click(start);
    const sign = await screen.findByRole("button", {name:"Sign comments request"});
    expect(screen.getByText("Additional tags · Fiber")).toBeVisible();
    checkReview();
    expect(local.authorizeProposalComments).not.toHaveBeenCalled();
    fireEvent.click(sign);
    await screen.findByRole("button", {name:"Continue to wallet"});
    checkReview();
    const draft = {title: "QA local", contributionType: "Tutorial", additionalTags: ["Fiber"],
      recipientMode: "lockHash", recipient: other, summary: "Short text", fullDescription};
    expect(local.authorizeProposalComments).toHaveBeenCalledWith(mockSigner, actor,
      expect.objectContaining(draft), expect.any(Function), scope);
    expect(prepareCommunityTipAction).toHaveBeenCalledWith(scope, mockSigner, "create", expect.objectContaining({
      draft: expect.objectContaining({...draft, descriptionNevent: description.reference}),
    }));
    expect(transport.sign).not.toHaveBeenCalled();
  });

  async function localReview(action = "Sign comments request", withMonitor = false) {
    const changeAccount = mount(undefined, withMonitor);
    fill("Proposal title", "QA local");
    fill("Recipient CKB address", address);
    if (local.qaProposalStorageEnabled()) {
      await choose("Contribution type", "Tutorial");
      fill("Short description", description.text);
      fill("Full description", description.text);
    } else fill("Contribution summary", description.text);
    fill("Reward 1 amount", "100");
    const start = screen.getByRole("button", {name: "Submit for review"});
    await waitFor(() => expect(start).toBeEnabled());
    fireEvent.click(start);
    expect(local.authorizeProposalComments).not.toHaveBeenCalled();
    const sign = await screen.findByRole("button", {name: action});
    return {changeAccount, sign};
  }

  const sessionKey = `ckboost:qa:tip-draft:v1:${release.protocolHash}:${actor}:new`;

  test("a saved transaction takes precedence over the same tab’s draft after reconnecting", async () => {
    const {changeAccount, sign} = await localReview();
    fireEvent.click(sign);
    await screen.findByRole("button", {name: "Continue to wallet"});
    changeAccount({account: {lockHash: null, isConnected: false}});
    localStorage.setItem(lastKey, id);
    transport.read.mockReturnValue(attempted);
    changeAccount({rows: []});
    expect(await screen.findByRole("button", {name: "Check confirmation"})).toBeEnabled();
    expect(screen.queryByRole("button", {name: "Submit for review"})).toBeNull();
    expect(local.authorizeProposalComments).toHaveBeenCalledTimes(1);
    expect(transport.sign).not.toHaveBeenCalled();
    expect(transport.broadcast).not.toHaveBeenCalled();
  });

  test("a pending message preserves only editable fields across wallet re-resolution, without replay", async () => {
    let finish!: (value: typeof authorization) => void;
    local.authorizeProposalComments.mockReturnValue(new Promise(resolve => {finish = resolve;}));
    const {changeAccount, sign} = await localReview();
    expect(sessionStorage.getItem(sessionKey)).toBeNull();
    fireEvent.click(sign);
    expect(JSON.parse(sessionStorage.getItem(sessionKey)!)).toEqual({
      title: "QA local", contributionType: "Tutorial", additionalTags: [], fullDescription: description.text,
      recipientMode: "address", recipient: address, summary: description.text,
      rewards: [{assetId: "ckb", amount: "100"}], expirationSeconds: "2592000",
    });
    expect(localStorage.getItem(sessionKey)).toBeNull();
    changeAccount({account: {lockHash: null, isConnected: false}});
    changeAccount({account: {lockHash: other, isConnected: true}});
    expect(screen.getByLabelText("Proposal title")).toHaveValue("");
    changeAccount({rows: []});
    await act(async () => finish(authorization));
    expect(screen.getByText(/Restored this tab/)).toBeVisible();
    expect(screen.getByLabelText("Full description")).toHaveValue(description.text);
    expect(screen.getByLabelText("Reward 1 amount")).toHaveValue("100");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(local.storeProposalDescription).not.toHaveBeenCalled();
    expect(prepareCommunityTipAction).not.toHaveBeenCalled();
    local.findSavedProposalDescription.mockReturnValue(description.reference);
    fireEvent.click(screen.getByRole("button", {name:"Submit for review"}));
    expect(await screen.findByRole("button", {name:"Verify saved description"})).toBeEnabled();
    expect(local.authorizeProposalComments).toHaveBeenCalledTimes(1);
    expect(transport.sign).not.toHaveBeenCalled();
    expect(transport.broadcast).not.toHaveBeenCalled();
  });

  test.each(["edit", "abandon", "confirm"])("clears the previous tab draft on %s", async action => {
    const {sign, changeAccount} = await localReview();
    fireEvent.click(sign);
    const wallet = await screen.findByRole("button", {name:"Continue to wallet"});
    expect(sessionStorage.getItem(sessionKey)).not.toBeNull();
    if (action === "confirm") {
      jest.mocked(confirmCommunityTipAction).mockResolvedValue(true);
      fireEvent.click(wallet);
      fireEvent.click(await screen.findByRole("button", {name: "Check confirmation"}));
      await screen.findByRole("link", {name:"View proposal"});
    } else {
      fireEvent.click(screen.getByRole("button", {name: "Cancel"}));
      if (action === "edit") {
        fill("Proposal title", "Edited after review");
        changeAccount({rows: []});
        expect(screen.getByLabelText("Proposal title")).toHaveValue("Edited after review");
      } else {
        const cancel = screen.getByRole("link", {name:"Cancel"});
        cancel.addEventListener("click", event => event.preventDefault());
        fireEvent.click(cancel);
      }
    }
    expect(sessionStorage.getItem(sessionKey)).toBeNull();
  });

  test("malformed tab data cannot inject a transaction or prevent a new proposal", async () => {
    sessionStorage.setItem(sessionKey, JSON.stringify({...signed, expirationSeconds: "bad"}));
    mount();
    expect(screen.getByLabelText("Proposal title")).toHaveValue("");
    expect(screen.queryByText(/Restored this tab/)).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(transport.sign).not.toHaveBeenCalled();
    expect(transport.broadcast).not.toHaveBeenCalled();
  });

  test("a lost acknowledgement only offers a read check, without a second publication or message", async () => {
    const {changeAccount, sign} = await localReview();
    changeAccount({rows: []});
    local.storeProposalDescription.mockRejectedValueOnce(new comments.ProposalPublicationError(description.reference));
    fireEvent.click(sign);
    const verify = await screen.findByRole("button", {name:"Verify saved description"});
    expect(screen.getByLabelText("Local Nostr event ID")).toHaveValue(description.reference);
    expect(screen.queryByRole("button", {name:"Publish saved description"})).toBeNull();
    expect(prepareCommunityTipAction).not.toHaveBeenCalled();
    fireEvent.click(verify);
    await screen.findByRole("button", {name:"Continue to wallet"});
    expect(local.verifyPublishedProposalDescription).toHaveBeenCalledWith(description.reference, {
      actor, draft: expect.objectContaining({fullDescription: description.text}),
    });
    expect(local.authorizeProposalComments).toHaveBeenCalledTimes(1);
    expect(local.retryProposalPublication).not.toHaveBeenCalled();
    expect(transport.sign).not.toHaveBeenCalled();
  });

  test("the same signed pair can be published explicitly only after a confirmed miss", async () => {
    const {changeAccount, sign} = await localReview();
    changeAccount({rows: []});
    local.storeProposalDescription.mockRejectedValueOnce(new comments.ProposalPublicationMissing(description.reference, true));
    fireEvent.click(sign);
    const publish = await screen.findByRole("button", {name:"Publish saved description"});
    expect(local.retryProposalPublication).not.toHaveBeenCalled();
    expect(prepareCommunityTipAction).not.toHaveBeenCalled();
    fireEvent.click(publish);
    await screen.findByRole("button", {name:"Continue to wallet"});
    expect(local.retryProposalPublication).toHaveBeenCalledWith(description.reference, {
      actor, draft: expect.objectContaining({recipient: address}),
    }, expect.any(Function));
    expect(local.authorizeProposalComments).toHaveBeenCalledTimes(1);
    expect(local.storeProposalDescription).toHaveBeenCalledTimes(1);
    expect(transport.sign).not.toHaveBeenCalled();
  });

  test("a missing expired publication stops at review, never asking for a wallet signature", async () => {
    const {sign} = await localReview();
    fireEvent.click(sign);
    const next = await screen.findByRole("button", {name:"Continue to wallet"});
    local.verifyPublishedProposalDescription.mockRejectedValueOnce(new comments.ProposalPublicationMissing(description.reference, false));
    fireEvent.click(next);
    await screen.findByRole("button", {name:"Verify saved description"});
    expect(screen.queryByRole("button", {name:"Publish saved description"})).toBeNull();
    expect(screen.queryByRole("button", {name:"Continue to wallet"})).toBeNull();
    expect(localStorage.getItem(lastKey)).toBeNull();
    fireEvent.click(screen.getByRole("button", {name:"Review a new message"}));
    expect(await screen.findByRole("button", {name:"Sign comments request"})).toBeEnabled();
    expect(local.authorizeProposalComments).toHaveBeenCalledTimes(1);
    expect(local.retryProposalPublication).not.toHaveBeenCalled();
    expect(transport.sign).not.toHaveBeenCalled();
    expect(transport.broadcast).not.toHaveBeenCalled();
  });

  test("a fresh tab offers an exact local match, requires verification and never signs twice", async () => {
    window.history.replaceState(null, "", "/revamp/tipping/new");
    local.findSavedProposalDescription.mockReturnValue(description.reference);
    const {changeAccount, sign} = await localReview("Verify saved description");
    expect(local.findSavedProposalDescription).toHaveBeenCalledWith(actor, expect.objectContaining({
      title: "QA local", recipient: address, contributionType: "Tutorial", fullDescription: description.text,
    }));
    expect(screen.getByText(/Found a signed description/)).toBeVisible();
    expect(screen.getByLabelText("Local Nostr event ID")).toHaveValue(description.reference);
    expect(prepareCommunityTipAction).not.toHaveBeenCalled();
    changeAccount({rows: []});
    fireEvent.click(sign);
    await screen.findByRole("button", {name:"Continue to wallet"});
    expect(local.readProposalDescription).toHaveBeenCalledWith(description.reference, {
      actor, draft: expect.objectContaining({recipient: address, summary: description.text}),
    });
    expect(local.authorizeProposalComments).not.toHaveBeenCalled();
    expect(local.storeProposalDescription).not.toHaveBeenCalled();
    expect(transport.sign).not.toHaveBeenCalled();
    expect(transport.broadcast).not.toHaveBeenCalled();
  });

  test("changing a recovered draft no longer offers the previous signed description", async () => {
    local.findSavedProposalDescription.mockReturnValueOnce(description.reference).mockReturnValue(null);
    await localReview("Verify saved description");
    fireEvent.click(screen.getByRole("button", {name:"Cancel"}));
    fill("Short description", "A different summary");
    fireEvent.click(screen.getByRole("button", {name:"Submit for review"}));
    expect(await screen.findByRole("button", {name:"Sign comments request"})).toBeEnabled();
    expect(screen.queryByText(/Found a signed description/)).toBeNull();
    expect(local.authorizeProposalComments).not.toHaveBeenCalled();
  });

  test("reopens a saved description without a second comments request, then requires separate transaction review", async () => {
    const {sign, changeAccount} = await localReview();
    changeAccount({rows: []});
    fireEvent.click(sign);
    await screen.findByRole("button", {name: "Continue to wallet"});
    fireEvent.click(screen.getByRole("button", {name: "Cancel"}));
    fireEvent.click(screen.getByRole("button", {name: "Submit for review"}));
    expect(screen.getByLabelText("Local Nostr event ID")).toHaveValue(description.reference);
    fireEvent.click(screen.getByRole("button", {name: "Verify saved description"}));
    const wallet = await screen.findByRole("button", {name: "Continue to wallet"});
    expect(local.readProposalDescription).toHaveBeenCalledWith(description.reference, {
      actor, draft: expect.objectContaining({title: "QA local", summary: description.text, recipient: address}),
    });
    expect(local.authorizeProposalComments).toHaveBeenCalledTimes(1);
    expect(local.storeProposalDescription).toHaveBeenCalledTimes(1);
    expect(prepareCommunityTipAction).toHaveBeenCalledTimes(2);
    expect(transport.sign).not.toHaveBeenCalled();
    localStorage.setItem(lastKey, other);
    transport.read.mockReturnValue({...attempted, campaignTypeId: other});
    fireEvent.click(wallet);
    expect(await screen.findByRole("button", {name: "Check confirmation"})).toBeEnabled();
    expect(transport.sign).not.toHaveBeenCalled();
    expect(transport.broadcast).not.toHaveBeenCalled();
  });

  test("an entered event ID cannot bypass proposal loading, draft checks or an existing proposal", async () => {
    const {changeAccount} = await localReview();
    fireEvent.click(screen.getByText("Resume with a saved description"));
    fill("Local Nostr event ID", description.reference);
    const verify = screen.getByRole("button", {name: "Verify saved description"});
    fireEvent.click(verify);
    expect(await screen.findByText(/Wait for existing proposals/)).toBeInTheDocument();
    changeAccount({rows: []});
    local.readProposalDescription.mockImplementationOnce(() => {throw new Error("Cannot verify draft");});
    fireEvent.click(verify);
    expect(await screen.findByText("Cannot verify draft")).toBeInTheDocument();
    changeAccount({rows: [{...rejected, data: {metadata: {long_description: description.reference}}}]});
    fireEvent.click(verify);
    expect(await screen.findByText(/already attached/)).toBeInTheDocument();
    expect(local.authorizeProposalComments).not.toHaveBeenCalled();
    expect(prepareCommunityTipAction).not.toHaveBeenCalled();
    expect(transport.sign).not.toHaveBeenCalled();
  });

  test("combines verified content and costs in one chain review and rechecks the event before signing", async () => {
    const {sign} = await localReview();
    expect(screen.getByText("Requested reward · 100 CKB")).toBeInTheDocument();
    expect(screen.getByText("Proposal expiration · 1 month")).toBeInTheDocument();
    fireEvent.click(sign);
    const wallet = await screen.findByRole("button", {name:"Continue to wallet"});
    expect(screen.queryByText("Review verified description")).toBeNull();
    expect(screen.queryByRole("button", {name:"Review transaction"})).toBeNull();
    expect(screen.getByText("Requested reward · 100 CKB")).toBeInTheDocument();
    expect(screen.getByText(/Network fee/)).toBeVisible();
    expect(prepareCommunityTipAction).toHaveBeenCalledTimes(1);
    expect(local.storeProposalDescription).toHaveBeenCalledWith(authorization, expect.any(Function));
    expect(screen.getByText("Verified local Nostr event")).toBeInTheDocument();
    expect(screen.getByText("Proposal expiration · 1 month")).toBeInTheDocument();
    expect(prepareCommunityTipAction).toHaveBeenCalledWith(scope, mockSigner, "create", expect.objectContaining({
      draft:expect.objectContaining({descriptionNevent:description.reference,summary:description.text}),
    }));
    expect(transport.sign).not.toHaveBeenCalled();
    local.readProposalDescription.mockReturnValue("unexpected");
    fireEvent.click(wallet);
    expect(await screen.findByText(/local description has changed/i)).toBeInTheDocument();
    expect(transport.sign).not.toHaveBeenCalled();
    expect(transport.broadcast).not.toHaveBeenCalled();
  });

  test("declining the first message leaves the draft unpublished", async () => {
    local.authorizeProposalComments.mockRejectedValueOnce({code: 4001});
    const {sign} = await localReview();
    fireEvent.click(sign);
    expect(await screen.findByText(/You canceled the message in your wallet/)).toHaveTextContent("No new description was published.");
    expect(local.storeProposalDescription).not.toHaveBeenCalled();
    expect(transport.sign).not.toHaveBeenCalled();
    expect(transport.broadcast).not.toHaveBeenCalled();
    expect(localStorage.getItem(lastKey)).toBeNull();
    expect(sessionStorage.getItem(sessionKey)).toContain(description.text);
  });

  test.each([{code: 4001}, {code: "4001"}, new Error("User rejected the request.")])("declined CKB signature %p preserves the description without sending or replaying", async reason => {
    const register = jest.fn();
    jest.mocked(usePendingTransactions).mockReturnValue({
      scopeKey: `testnet:${scope.protocolHash}:${actor}`, pendingTransactions: [], register,
    } as unknown as ReturnType<typeof usePendingTransactions>);
    let reject!: (error: unknown) => void;
    transport.sign.mockImplementationOnce((_signer, _prepared, _guard, _storage, onRequest) =>
      new Promise((_resolve, fail) => { reject = fail; onRequest!(); }));
    const {changeAccount, sign} = await localReview("Sign comments request", true);
    fireEvent.click(sign);
    const wallet = await screen.findByRole("button", {name: "Continue to wallet"});
    expect(local.storeProposalDescription).toHaveBeenCalledWith(authorization, expect.any(Function));
    fireEvent.click(wallet);
    expect(await screen.findByRole("dialog", {name: "Transactions"})).toHaveTextContent("Confirm the transaction in your wallet");
    await act(async () => reject(reason));
    expect(await screen.findByText(/You canceled the transaction in your wallet/)).toHaveTextContent("No transaction was sent. Your signed description is still available.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(localStorage.getItem(lastKey)).toBeNull();
    expect(screen.getByRole("button", {name: "Continue to wallet"})).toBeEnabled();
    expect(transport.read).toHaveBeenCalledWith(id, actor);
    expect(screen.queryByRole("button", {name: "Check confirmation"})).toBeNull();

    // Reconnect and verify the saved content explicitly without a stale pending warning.
    changeAccount({account: {lockHash: null, isConnected: false}});
    local.findSavedProposalDescription.mockReturnValue(description.reference);
    changeAccount({rows: []});
    expect(await screen.findByText(/Restored this tab/)).toBeVisible();
    expect(screen.queryByText(/No receipt was saved/)).toBeNull();
    expect(screen.getByLabelText("Full description")).toHaveValue(description.text);
    expect(screen.getByLabelText("Reward 1 amount")).toHaveValue("100");
    expect(screen.queryByText("Review saved transaction")).toBeNull();
    const submit = screen.getByRole("button", {name:"Submit for review"});
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    fireEvent.click(await screen.findByRole("button", {name: "Verify saved description"}));
    expect(await screen.findByRole("button", {name: "Continue to wallet"})).toBeEnabled();
    expect(prepareCommunityTipAction).toHaveBeenLastCalledWith(scope, mockSigner, "create", expect.objectContaining({
      draft: expect.objectContaining({descriptionNevent: description.reference, fullDescription: description.text}),
    }));
    expect(local.authorizeProposalComments).toHaveBeenCalledTimes(1);
    expect(local.storeProposalDescription).toHaveBeenCalledTimes(1);
    expect(local.retryProposalPublication).not.toHaveBeenCalled();
    expect(transport.sign).toHaveBeenCalledTimes(1);
    expect(transport.broadcast).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  test("a wallet code during preflight is not a refusal", async () => {
    transport.sign.mockRejectedValueOnce(Object.assign(new Error("Preflight failed"), {code: 4001}));
    const {sign} = await localReview();
    fireEvent.click(sign);
    fireEvent.click(await screen.findByRole("button", {name: "Continue to wallet"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("Preflight failed");
    expect(localStorage.getItem(lastKey)).toBe(id);
    expect(transport.broadcast).not.toHaveBeenCalled();
  });

  test("a refusal cannot remove another tab's reservation", async () => {
    transport.sign.mockImplementationOnce(async (_signer, _prepared, _guard, _storage, onRequest) => {
      onRequest!();
      localStorage.setItem(lastKey, other);
      throw Object.assign(new Error("User rejected the request."), {code: 4001});
    });
    const {sign} = await localReview();
    fireEvent.click(sign);
    fireEvent.click(await screen.findByRole("button", {name: "Continue to wallet"}));
    await screen.findByText(/You canceled the transaction/);
    expect(localStorage.getItem(lastKey)).toBe(other);
    expect(transport.broadcast).not.toHaveBeenCalled();
  });

  test("the wallet step starts only once the checked transaction reaches the signer", async () => {
    let dispatch!: () => void;
    let reject!: (e: Error) => void;
    transport.sign.mockImplementationOnce((_signer, _prepared, _guard, _storage, onRequest) =>
      new Promise((_resolve, fail) => { dispatch = onRequest!; reject = fail; }));
    const {sign} = await localReview();
    fireEvent.click(sign);
    fireEvent.click(await screen.findByRole("button", {name: "Continue to wallet"}));
    expect(await screen.findByText(/Checking the transaction before/)).toBeVisible();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "2");
    expect(screen.queryByText("Confirm the transaction in your wallet")).toBeNull();
    act(() => dispatch());
    expect(screen.getByText("Confirm the transaction in your wallet")).toBeVisible();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "2");
    fireEvent.click(screen.getByRole("button", {name: "Cancel"}));
    expect(screen.getByText(/Reject the signature request in your wallet/)).toBeVisible();
    await act(async () => reject(new Error("Request cancelled")));
    expect(await screen.findByRole("alert")).toHaveTextContent("Request cancelled");
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(transport.broadcast).not.toHaveBeenCalled();
  });

  test.each(["cancel", "switch"])("ignores an authorization returned after %s", async (action) => {
    let finish!: (value: typeof authorization) => void;
    local.authorizeProposalComments.mockReturnValue(new Promise(resolve => {finish = resolve;}));
    const {changeAccount, sign} = await localReview();
    fireEvent.click(sign);
    const progress = await screen.findByRole("progressbar");
    expect(window.dispatchEvent(new Event("beforeunload", {cancelable: true}))).toBe(false);
    expect(progress).toHaveAttribute("aria-valuenow","0");
    expect(screen.getByRole("region", {name: "Tip proposal progress"})).toHaveFocus();
    if (action === "switch") changeAccount({account:{isConnected:true,lockHash:other}});
    else fireEvent.click(screen.getByRole("button", {name:"Cancel"}));
    await act(async () => finish(authorization));
    expect(local.storeProposalDescription).not.toHaveBeenCalled();
    expect(prepareCommunityTipAction).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Short description")).toHaveValue(action === "switch" ? "" : description.text);
  });

  test("can cancel a pending write without advancing the proposal", async () => {
    let finish!: (value: typeof description) => void;
    local.storeProposalDescription.mockReturnValue(new Promise(resolve => {finish = resolve;}));
    const {sign} = await localReview();
    fireEvent.click(sign);
    await waitFor(() => expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1"));
    const minimize = screen.getByRole("button", {name: "Minimize proposal progress"});
    const stepsId = minimize.getAttribute("aria-controls")!;
    expect(document.getElementById(stepsId)).toHaveTextContent("Store and verify the description");
    fireEvent.click(minimize);
    expect(minimize).toHaveAttribute("aria-expanded", "false");
    expect(document.getElementById(stepsId)).toBeNull();
    fireEvent.click(screen.getByRole("button", {name: "Expand proposal progress"}));
    expect(minimize).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(stepsId)).toBeVisible();
    fireEvent.click(screen.getByRole("button", {name:"Cancel"}));
    await act(async () => finish(description));
    expect(prepareCommunityTipAction).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", {name: "Submit for review"})).toHaveFocus();
  });

  test("storage errors keep the draft and cannot fall back to a public relay or a transaction", async () => {
    local.storeProposalDescription.mockRejectedValue(new Error("Local storage unavailable"));
    const {sign} = await localReview();
    fireEvent.click(sign);
    expect(await screen.findByRole("alert")).toHaveTextContent("Local storage unavailable");
    fireEvent.click(screen.getByRole("button", {name:"Cancel"}));
    expect(screen.getByLabelText("Proposal title")).toHaveValue("QA local");
    expect(prepareCommunityTipAction).not.toHaveBeenCalled();
    expect(transport.sign).not.toHaveBeenCalled();
  });

  test("cannot opt in from an unrecognized origin", async () => {
    local.qaProposalStorageEnabled.mockReturnValue(false);
    const {sign} = await localReview();
    expect(sign).toBeDisabled();
    expect(prepareCommunityTipAction).not.toHaveBeenCalled();
  });
});
