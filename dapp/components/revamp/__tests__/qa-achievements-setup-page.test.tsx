import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QaAchievementsSetupPage } from "../qa-achievements-setup-page";
import * as setup from "@/lib/revamp/qa-achievements-transactions";
import type { QaAchievementSetupPrepared, QaAchievementSetupReceipt } from "@/lib/revamp/qa-achievements-transactions";

let mockSigner: unknown = {};
let mockReceipts: Record<string, unknown> = {};
const mockOpen = jest.fn();
jest.mock("@ckb-ccc/connector-react", () => ({ ccc: {
  ...jest.requireActual("@ckb-ccc/core"), useSigner: () => mockSigner, useCcc: () => ({ open: mockOpen }),
} }));
jest.mock("@/lib/revamp/qa-achievements-transactions", () => ({
  readQaAchievementSetupReceipt: (stage: string) => mockReceipts[stage] ?? null,
  prepareQaAchievementSetup: jest.fn(), signQaAchievementSetup: jest.fn(),
  broadcastQaAchievementSetup: jest.fn(), checkQaAchievementSetup: jest.fn(),
}));

const prepared = {
  stage: "initialize", transactionHash: "0xreviewed", feeShannons: "1000",
  storageIncreaseShannons: "20000000000", achievementTypeHash: "0xdefinition", inputCount: 1,
} as unknown as QaAchievementSetupPrepared;
function saved(phase: "signed" | "broadcast-attempted", stage = prepared.stage): QaAchievementSetupReceipt {
  return { ...prepared, stage, schema: "ckboost-qa-achievement-setup-receipt/v1",
    profileHash: "0x4faf44b759bbcd6218fdb86acb3a27b28c1d41a867c21a60d0b169745563ee06",
    ownerLockHash: "0xf3da4d6310b03c2c62f3ce5d6b1573da3432549b7e2faa78d84e4a6e7b245192", phase };
}

beforeEach(() => {
  mockSigner = {};
  mockReceipts = {};
  jest.clearAllMocks();
  jest.mocked(setup.prepareQaAchievementSetup).mockResolvedValue(prepared);
  jest.mocked(setup.signQaAchievementSetup).mockImplementation(async () => {
    const receipt = saved("signed");
    mockReceipts.initialize = receipt;
    return receipt;
  });
  jest.mocked(setup.broadcastQaAchievementSetup).mockImplementation(async (_signer, stage) => {
    mockReceipts[stage] = saved("broadcast-attempted", stage);
    return mockReceipts[stage] as QaAchievementSetupReceipt;
  });
});

test("mount restores public receipts only; review is read-only and exposes the next explicit action", async () => {
  render(<QaAchievementsSetupPage />);
  expect(setup.prepareQaAchievementSetup).not.toHaveBeenCalled();
  expect(setup.signQaAchievementSetup).not.toHaveBeenCalled();
  expect(setup.broadcastQaAchievementSetup).not.toHaveBeenCalled();
  expect(setup.checkQaAchievementSetup).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Confirm & sign" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  await screen.findByLabelText("Transaction review");
  expect(screen.getByText("200 tCKB")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Confirm & sign" })).toBeEnabled();
  expect(setup.signQaAchievementSetup).not.toHaveBeenCalled();
});

test("one explicit confirmation saves the signature before one broadcast; repeated clicks do not duplicate it", async () => {
  const order: string[] = [];
  let finish!: (value: QaAchievementSetupReceipt) => void;
  jest.mocked(setup.signQaAchievementSetup).mockImplementation(() => {
    order.push("sign");
    return new Promise(resolve => { finish = resolve; });
  });
  jest.mocked(setup.broadcastQaAchievementSetup).mockImplementation(async (_signer, stage) => {
    order.push("broadcast");
    expect(mockReceipts[stage]).toMatchObject({ phase: "signed" });
    const receipt = saved("broadcast-attempted", stage);
    mockReceipts[stage] = receipt;
    return receipt;
  });
  render(<QaAchievementsSetupPage />);
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  const confirm = await screen.findByRole("button", { name: "Confirm & sign" });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  expect(order).toEqual(["sign"]);
  await act(async () => {
    const receipt = saved("signed");
    mockReceipts.initialize = receipt;
    finish(receipt);
  });
  await screen.findByRole("button", { name: "Check confirmation" });
  expect(order).toEqual(["sign", "broadcast"]);
  expect(screen.queryByRole("button", { name: "Confirm & sign" })).not.toBeInTheDocument();
});

test("storage or signature failure never broadcasts", async () => {
  jest.mocked(setup.signQaAchievementSetup).mockRejectedValue(Error("Cannot save signed receipt"));
  render(<QaAchievementsSetupPage />);
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm & sign" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Cannot save signed receipt");
  expect(setup.broadcastQaAchievementSetup).not.toHaveBeenCalled();
});

test("lost acknowledgement retains attempted receipt and offers only Check", async () => {
  jest.mocked(setup.broadcastQaAchievementSetup).mockImplementation(async (_signer, stage) => {
    mockReceipts[stage] = { ...prepared, phase: "broadcast-attempted" };
    throw Error("Network acknowledgement lost");
  });
  render(<QaAchievementsSetupPage />);
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm & sign" }));
  await screen.findByRole("alert");
  expect(screen.getByRole("button", { name: "Check confirmation" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Submit saved signature" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Confirm & sign" })).not.toBeInTheDocument();
  expect(setup.broadcastQaAchievementSetup).toHaveBeenCalledTimes(1);
});

test("registration is shown only after explicit successful initialization confirmation", async () => {
  mockReceipts.initialize = { ...prepared, phase: "broadcast-attempted" };
  jest.mocked(setup.checkQaAchievementSetup).mockResolvedValue({
    status: "confirmed", transactionHash: "0xreviewed", achievementTypeHash: "0xdefinition", message: "Definition confirmed.",
  });
  render(<QaAchievementsSetupPage />);
  expect(screen.queryByRole("button", { name: "Continue to registration" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Check confirmation" }));
  fireEvent.click(await screen.findByRole("button", { name: "Continue to registration" }));
  expect(screen.getByRole("heading", { name: "2. Register with QA" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Review transaction" })).toBeEnabled();
  expect(setup.signQaAchievementSetup).not.toHaveBeenCalled();
});

test("wallet changes and unmounts invalidate late reviews and prevent automatic submission", async () => {
  let finish!: (value: QaAchievementSetupPrepared) => void;
  jest.mocked(setup.prepareQaAchievementSetup).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const view = render(<QaAchievementsSetupPage />);
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  mockSigner = { changed: true };
  view.rerender(<QaAchievementsSetupPage />);
  await act(async () => finish(prepared));
  await waitFor(() => expect(screen.getByRole("button", { name: "Review transaction" })).toBeEnabled());
  expect(screen.queryByRole("button", { name: "Confirm & sign" })).not.toBeInTheDocument();
  view.unmount();
  expect(setup.signQaAchievementSetup).not.toHaveBeenCalled();
  expect(setup.broadcastQaAchievementSetup).not.toHaveBeenCalled();
});

test("reconnecting after Continue allows rechecking initialization instead of trapping registration", async () => {
  mockReceipts.initialize = { ...prepared, phase: "broadcast-attempted" };
  jest.mocked(setup.checkQaAchievementSetup).mockResolvedValue({
    status: "confirmed", transactionHash: "0xreviewed", achievementTypeHash: "0xdefinition", message: "Definition confirmed.",
  });
  const view = render(<QaAchievementsSetupPage />);
  fireEvent.click(screen.getByRole("button", { name: "Check confirmation" }));
  fireEvent.click(await screen.findByRole("button", { name: "Continue to registration" }));
  mockSigner = { reconnected: true };
  view.rerender(<QaAchievementsSetupPage />);
  expect(screen.getByRole("heading", { name: "1. Create the achievement" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Check confirmation" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Check confirmation" }));
  fireEvent.click(await screen.findByRole("button", { name: "Continue to registration" }));
  expect(screen.getByRole("button", { name: "Review transaction" })).toBeEnabled();
  expect(setup.signQaAchievementSetup).not.toHaveBeenCalled();
});
