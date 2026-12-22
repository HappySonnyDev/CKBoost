import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ccc } from "@ckb-ccc/connector-react";
import { CampaignData, ProtocolData } from "ssri-ckboost/types";
import { CKB, h, rewardQaFixture } from "@/lib/revamp/__tests__/reward-qa.fixture";
import { encodeCampaignReviewers } from "@/lib/revamp/reviewer-access";
import { readConfirmedRewardWorkflowCode, rewardWorkflowPoolScript, workflowOperatorLock } from "@/lib/revamp/reward-workflow-code";
import { decodeRewardWorkflow, encodeRewardWorkflow, type WorkflowState } from "@/lib/revamp/reward-workflow-codec";
import { REWARD_WORKFLOW_OWNER } from "@/lib/revamp/reward-workflow-deployment";
import { SubmissionReviewPage } from "../submission-review";
import { RewardActionDialog, RewardConclusionSteps } from "../reward-conclusion-dialog";

// Run the actual review hook, permission decoders, pool checks, queue rescan,
// and transaction preview. Only the data sources and wallet are local fixtures.
let mockRuntime: unknown;
const mockCampaign = jest.fn();
const mockProtocol = jest.fn();
const mockSubmissions = jest.fn();
const mockFetchSubmission = jest.fn();
jest.mock("@ckb-ccc/connector-react", () => ({
  ccc: { ...jest.requireActual("@ckb-ccc/core"), useSigner: jest.fn(), useCcc: () => ({}) },
}));
jest.mock("../../../../packages/ssri-ckboost/dist/index.js", () => ({ Campaign: jest.fn() }));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({ getIsolatedRuntime: () => mockRuntime }));
jest.mock("@/lib/ckb/protocol-cells", () => ({ fetchProtocolCell: () => mockProtocol() }));
jest.mock("@/lib/ckb/campaign-cells", () => ({ fetchCampaignByTypeId: () => mockCampaign() }));
jest.mock("@/lib/services/protocol-service", () => ({
  ProtocolService: jest.fn(() => ({ getProtocolCell: () => mockProtocol() })),
}));
jest.mock("@/lib/services/campaign-admin-service", () => ({
  CampaignAdminService: jest.fn(() => ({ fetchCampaignSubmissions: mockSubmissions })),
}));
jest.mock("@/lib/ckb/deployment-manager", () => ({}));
jest.mock("@/lib/services/udt-registry", () => ({ udtRegistry: { getTokenByScriptHash: () => undefined } }));
jest.mock("@/lib/pending-transactions", () => ({ registerPendingTransaction: jest.fn() }));
jest.mock("@/lib/providers/pending-transaction-provider", () => ({
  usePendingTransactions: () => ({ confirmationTarget: 6, explorerBaseUrl: "" }),
}));
jest.mock("@/lib/revamp/reward-workflow-code", () => ({
  ...jest.requireActual("@/lib/revamp/reward-workflow-code"),
  readConfirmedRewardWorkflowCode: jest.fn(),
}));
jest.mock("@/lib/revamp/reviewer-access-code", () => ({ reviewerPermissionsEnabled: () => true }));
jest.mock("@/lib/revamp/contributor-rewards", () => ({ contributorRewardDisplay: async () => undefined }));
jest.mock("@/lib/revamp/completion-claim-code", () => ({ verifyOriginalClaimPins: jest.fn() }));
jest.mock("@/hooks/use-nostr-fetch", () => ({ useNostrFetch: () => ({ fetchSubmission: mockFetchSubmission }) }));
jest.mock("@/lib/utils/campaign-utils", () => ({
  cellToCampaignDisplay: () => ({ title: "Test", categories: [], difficulty: "easy", startDate: 1000, endDate: 2000 }),
}));
jest.mock("../theme", () => ({ useRevampTheme: () => ({ theme: "dark", portalContainer: null }) }));
jest.mock("../site-shell", () => ({ RevampSiteShell: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

const originalQa = process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
beforeAll(() => {
  process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = "1";
  Object.assign(window, {
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  });
  Element.prototype.scrollIntoView = jest.fn();
});
afterAll(() => {
  if (originalQa === undefined) delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = originalQa;
});
beforeEach(() => jest.clearAllMocks());

type Role = "view" | "edit" | "pending" | "removed";
function fixture({ role = "edit", poolEdit = true, open = false, concluded = false, actor = "11" }:
  { role?: Role; poolEdit?: boolean; open?: boolean; concluded?: boolean; actor?: string } = {}) {
  const f = rewardQaFixture();
  mockRuntime = f.runtime;
  const reviewer = ccc.Script.from({ codeHash: workflowOperatorLock().codeHash, hashType: "type", args: "0x12" + actor.repeat(20) + "00" });
  const lock = reviewer.hash();
  expect(lock).not.toBe(f.actorHash);
  expect(lock).not.toBe(REWARD_WORKFLOW_OWNER);
  f.plain.cellOutput.lock = reviewer;
  f.plain.cellOutput.capacity = 2000n * CKB;
  f.signer.getRecommendedAddressObj = async () => ccc.Address.fromScript(reviewer, f.client);
  jest.mocked(ccc.useSigner).mockReturnValue(f.signer);
  f.snapshot.protocolData.protocol_config.admin_lock_hash_vec = [REWARD_WORKFLOW_OWNER];
  f.snapshot.protocolData.campaigns_approved = [f.campaignId];
  f.protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(f.snapshot.protocolData));
  mockProtocol.mockResolvedValue(f.protocolCell);
  f.data.ending_time = Math.floor(Date.now() / 1000) + (open ? 120 : -120);
  f.data.quests[0].completion_deadline = f.data.ending_time;
  f.data.quests[0].metadata.long_description = "Tutorial";
  const updateRole = (grant: Role) => {
    f.data.staff_lock_hash_vec = encodeCampaignReviewers(grant === "removed" ? [] : [
      { lock, accepted: grant !== "pending", permission: grant === "view" ? "view" : "edit" },
    ]);
    const cell = f.campaignCell.clone();
    cell.outputData = ccc.hexFrom(CampaignData.encode(f.data));
    f.lives.set(f.point(cell.outPoint), cell);
    mockCampaign.mockResolvedValue(cell);
  };
  updateRole(role);
  const proof = { campaign_type_id: f.campaignId, quest_id: 1, submission_timestamp: 110000, submission_content: "Proof" };
  const submission = (userTypeId: string) => ({ ...proof, userTypeId });
  const records = [submission(h(321))];
  const addPending = () => records.push(submission(h(322)));
  mockSubmissions.mockImplementation(async () => ({
    campaignData: f.data, submissions: new Map([[1, records.slice()]]), userDetails: new Map(),
  }));

  const script = rewardWorkflowPoolScript(f.campaignCell.cellOutput.type!);
  const state: WorkflowState = {
    owner: f.actorHash, revision: 3n, concluded, assets: ["0x"], quotas: [{ quest: 1, balances: [CKB] }],
    reviewers: [{ lock, edit: poolEdit, accepted: true }], awards: [],
  };
  const bytes = encodeRewardWorkflow(state);
  const output = ccc.CellOutput.from({ lock: script, type: script }, bytes);
  output.capacity += CKB;
  const tx = ccc.Transaction.from({
    inputs: [{ previousOutput: { txHash: h(9), index: 0 } }], outputs: [output], outputsData: [bytes],
  });
  const pool = ccc.Cell.from({ outPoint: { txHash: tx.hash(), index: 0 }, cellOutput: output, outputData: bytes });
  f.lives.set(f.point(pool.outPoint), pool);
  Object.assign(f.client, {
    url: f.runtime.rpcUrl,
    getTransactionNoCache: async (hash: string) => hash === tx.hash()
      ? { transaction: tx, status: "committed", blockHash: h(90), blockNumber: 100n } : undefined,
    getHeaderByNumberNoCache: async () => ({ hash: h(90) }),
    getTipHeader: async () => ({ number: 105n }),
    estimateCycles: jest.fn(async () => 1_000_000n),
    findCellsPagedNoCache: async () => ({ cells: [pool] }),
    findCells: async function* (key: { scriptType: string; script: ccc.ScriptLike }) {
      if (key.scriptType === "lock") yield f.plain;
      else if (script.eq(key.script)) yield pool;
    },
  });

  return { ...f, updateRole, addPending, mount: () => render(<SubmissionReviewPage campaignTypeId={f.campaignId} />) };
}

const main = "Conclude campaign";
const empty = "Conclude without winners";
const button = (name: string) => screen.getByRole("button", { name });
async function openMenu() {
  const trigger = await screen.findByRole("button", { name: main + " options" });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
}
async function openEmpty() {
  await openMenu();
  fireEvent.click(await screen.findByRole("menuitem", { name: empty }));
  await screen.findByRole("dialog", { name: empty + "?" });
}

it.each([["pending", "Reviewer invitation pending"], ["removed", "Review access required"]] as const)(
  "does not even scan submissions for a %s reviewer despite an accepted pool grant",
  async (role, name) => {
    fixture({ role }).mount();
    expect(await screen.findByRole("heading", { name })).toBeVisible();
    expect(mockSubmissions).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Conclude|Export/ })).toBeNull();
  }
);

it.each([{ role: "view" as const }, { open: true }])("gates the whole split action for %j", async options => {
  fixture(options).mount();
  expect(await screen.findByRole("button", { name: "Export Quest 1" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: /Conclude/ })).toBeNull();
  expect(screen.queryByText("Checking reward pool…")).toBeNull();
});

it("requires the campaign editor to have accepted Edit on the matching reward pool", async () => {
  fixture({ poolEdit: false }).mount();
  expect(await screen.findByText("Reward pool is read only.")).toBeVisible();
  expect(screen.queryByRole("button", { name: /Conclude/ })).toBeNull();
});

it("blocks publication when the all-pools check fails even though the direct pool looks open", async () => {
  const f = fixture();
  const healthyIndex = f.client.findCellsPagedNoCache;
  let fail!: (reason: Error) => void;
  f.client.findCellsPagedNoCache = jest.fn(() => new Promise<never>((_, reject) => { fail = reject; }));
  f.mount();
  await screen.findByText("Checking campaign results…");
  await waitFor(() => expect(readConfirmedRewardWorkflowCode).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByText("Checking reward pool…")).toBeNull());
  expect(screen.queryAllByRole("button", { name: /Conclude/ })).toHaveLength(0);
  fail(Error("Unavailable index"));
  expect(await screen.findByText(/Couldn’t verify campaign results/)).toBeVisible();
  expect(screen.queryByRole("button", { name: /Conclude/ })).toBeNull();
  f.client.findCellsPagedNoCache = healthyIndex;
  fireEvent.click(button("Refresh"));
  expect(await screen.findByRole("button", { name: main })).toBeEnabled();
});

it("keeps a closed campaign locked even when the direct bonus pool has no published results", async () => {
  const f = fixture();
  f.data.status = 5;
  f.updateRole("edit");
  f.mount();
  await screen.findByText(/Campaign concluded/);
  await waitFor(() => expect(readConfirmedRewardWorkflowCode).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByText("Checking reward pool…")).toBeNull());
  expect(screen.queryByRole("button", { name: /Conclude/ })).toBeNull();
});

it("keeps the published result link after conclusion without reopening the publisher", async () => {
  const f = fixture({ concluded: true });
  f.mount();
  expect(await screen.findByRole("link", { name: /Published results/ })).toHaveAttribute(
    "href", "/revamp/rewards/qa/" + f.campaignId + "/results"
  );
  expect(screen.queryByRole("button", { name: /Conclude/ })).toBeNull();
});

it("allows a dual Edit reviewer to open the picker and cancel without winners before and after the fee preview", async () => {
  const f = fixture();
  f.mount();
  const entry = await screen.findByRole("button", { name: main });
  entry.focus();
  fireEvent.click(entry);
  await screen.findByRole("dialog", { name: main });
  fireEvent.click(button("Close dialog"));
  await waitFor(() => expect(entry).toHaveFocus());
  await openEmpty();
  expect(screen.getByText(/still claim rewards they’ve already earned/)).toBeVisible();
  fireEvent.keyDown(button("Close dialog"), { key: "Escape" });
  await waitFor(() => expect(button(main + " options")).toHaveFocus());
  expect(mockSubmissions).toHaveBeenCalledTimes(1);
  await openEmpty();
  fireEvent.click(button(empty));
  await screen.findByRole("button", { name: "Continue to wallet" });
  expect(screen.getByText(/Storage 0 tCKB.*Network fee 0.001 tCKB/)).toBeVisible();
  expect(mockSubmissions).toHaveBeenLastCalledWith(f.campaignId, false, true);
  fireEvent.click(button("Close dialog"));
  await waitFor(() => expect(button(main + " options")).toHaveFocus());
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
});

it("does not allow the Approved filter to hide outstanding work from the conclusion gate", async () => {
  const f = fixture();
  f.addPending();
  f.mount();
  fireEvent.click(await screen.findByRole("button", { name: "Approved (1)" }));
  await screen.findByText("Direct response");
  expect(button("Pending review (1)")).toBeVisible();
  expect(screen.queryByRole("button", { name: /Conclude/ })).toBeNull();
});

it("resets the dialog scroll and focuses its title only on step changes, including Back", () => {
  const wizard = (step: number, busy = false) => (
    <RewardActionDialog wide busy={busy} title={main} description="Review awards" onClose={jest.fn()}>
      <RewardConclusionSteps step={step} onStep={jest.fn()} locked={busy} />
    </RewardActionDialog>
  );
  const view = render(wizard(2));
  const dialog = screen.getByRole("dialog");
  dialog.scrollTop = 320;
  view.rerender(wizard(2, true));
  expect(dialog.scrollTop).toBe(320);
  for (const step of [3, 2, 1]) {
    dialog.scrollTop = 320;
    view.rerender(wizard(step));
    expect(dialog.scrollTop).toBe(0);
    expect(screen.getByRole("heading", { name: main })).toHaveFocus();
  }
});

it.each([
  ["revocation", "access changed"],
  ["new response", "Review all pending submissions"],
  ["unavailable pool index", "Couldn’t verify campaign results"],
])("rescans after fee preview and stops before signing on %s", async (change, message) => {
  const f = fixture();
  f.mount();
  await openEmpty();
  fireEvent.click(button(empty));
  const next = await screen.findByRole("button", { name: "Continue to wallet" });
  if (change === "revocation") f.updateRole("removed");
  else if (change === "new response") f.addPending();
  else f.client.findCellsPagedNoCache = jest.fn().mockRejectedValue(Error("Unavailable index"));
  fireEvent.click(next);
  expect(await screen.findByRole("alert")).toHaveTextContent(message);
  expect(f.signOnly).not.toHaveBeenCalled();
  expect(f.rawSend).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Continue to wallet" })).toBeNull();
});

it("keeps the original pool balance and saved-receipt link after a simulated no-winner publication", async () => {
  // Use a separate identity so the receipt cannot affect other scenarios.
  const f = fixture({ actor: "22" });
  f.mount();
  await openEmpty();
  fireEvent.click(button(empty));
  fireEvent.click(await screen.findByRole("button", { name: "Continue to wallet" }));
  await screen.findByText(/Results submitted/);
  expect(f.signOnly).toHaveBeenCalledTimes(1);
  expect(f.rawSend).toHaveBeenCalledTimes(1);
  const tx = ccc.Transaction.from(f.rawSend.mock.calls[0][0]);
  expect(decodeRewardWorkflow(tx.outputsData[0])).toMatchObject({
    concluded: true,
    awards: [],
    quotas: [{ quest: 1, balances: [CKB] }],
  });
  expect(tx.inputs.some(input => input.previousOutput.eq(f.campaignCell.outPoint))).toBe(false);
  f.client.findCellsPagedNoCache = jest.fn().mockRejectedValue(Error("Unavailable index"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow","3");
  fireEvent.click(button("Close"));
  await screen.findByText(/Couldn’t verify campaign results/);
  expect(await screen.findByRole("link", { name: /Check saved results/ })).toHaveAttribute(
    "href", "/revamp/rewards/qa/" + f.campaignId + "/results"
  );
  expect(screen.queryByRole("button", { name: /Conclude/ })).toBeNull();
});
