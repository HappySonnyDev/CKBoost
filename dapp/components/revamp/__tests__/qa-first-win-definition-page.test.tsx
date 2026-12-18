import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QaFirstWinDefinitionPage, QaTelegramDefinitionPage } from "../qa-first-win-definition-page";
import TelegramRoute from "@/app/revamp/qa/telegram-badge-definition/page";
import * as api from "@/lib/revamp/qa-first-win-definition";
import { QA_ACHIEVEMENTS_OWNER } from "@/lib/revamp/qa-achievements-model";

let mockSigner: unknown;
const mockOpen = jest.fn();
let mockHost = "localhost:9014";
let mockEnabled = true;
jest.mock("next/headers", () => ({headers: async () => ({get: (key: string) => key === "host" ? mockHost : null})}));
jest.mock("next/navigation", () => ({notFound: () => { throw Error("404"); }}));
jest.mock("@/lib/revamp/qa-telegram", () => ({qaTelegramEnabled: () => mockEnabled}));
jest.mock("@ckb-ccc/connector-react", () => ({ ccc: {
  ...jest.requireActual("@ckb-ccc/core"), useSigner: () => mockSigner, useCcc: () => ({ open: mockOpen }),
} }));
jest.mock("@/lib/revamp/qa-first-win-definition", () => ({
  readQaFirstWinDefinitionReceipt: jest.fn(), prepareQaFirstWinDefinition: jest.fn(),
  signQaFirstWinDefinition: jest.fn(), broadcastQaFirstWinDefinition: jest.fn(), checkQaFirstWinDefinition: jest.fn(),
  readQaTelegramDefinitionReceipt: jest.fn(), prepareQaTelegramDefinition: jest.fn(),
  signQaTelegramDefinition: jest.fn(), broadcastQaTelegramDefinition: jest.fn(), checkQaTelegramDefinition: jest.fn(),
}));

const wallet = (hash: string) => ({ getRecommendedAddressObj: async () => ({ script: { hash: () => hash } }) });
const plan = {
  transactionHash: "0xabc", previousDefinitionCount: 1, preservedReceiverCount: 2,
  feeShannons: "1229", storageIncreaseShannons: "4700000000",
} as unknown as api.QaFirstWinDefinitionPrepared;
const saved = (phase: api.QaFirstWinDefinitionReceipt["phase"]) =>
  ({ ...plan, phase } as unknown as api.QaFirstWinDefinitionReceipt);
const read = jest.mocked(api.readQaFirstWinDefinitionReceipt);
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  jest.resetAllMocks();
  mockSigner = wallet(QA_ACHIEVEMENTS_OWNER);
  read.mockReturnValue(null);
  jest.mocked(api.prepareQaFirstWinDefinition).mockResolvedValue(plan);
});

it("shows only connect while disconnected and blocks non-owner reviews", async () => {
  mockSigner = undefined;
  const page = render(<QaFirstWinDefinitionPage />);
  click("Connect Account 1");
  expect(mockOpen).toHaveBeenCalledTimes(1);
  mockSigner = wallet("0xwrong");
  page.rerender(<QaFirstWinDefinitionPage />);
  click("Review definition");
  expect(await screen.findByRole("alert")).toHaveTextContent("2rlz");
  expect(api.prepareQaFirstWinDefinition).not.toHaveBeenCalled();
});

it("shows costs and retained grants before signing and never submits automatically", async () => {
  jest.mocked(api.signQaFirstWinDefinition).mockImplementation(async () => {
    read.mockReturnValue(saved("signed"));
    return saved("signed");
  });
  jest.mocked(api.broadcastQaFirstWinDefinition).mockImplementation(async () => {
    read.mockReturnValue(saved("broadcast-attempted"));
    return saved("broadcast-attempted");
  });
  render(<QaFirstWinDefinitionPage />);
  click("Review definition");
  expect(await screen.findByText("47 tCKB")).toBeVisible();
  expect(screen.getByText("0.00001229 tCKB")).toBeVisible();
  expect(screen.getByText("2")).toBeVisible();
  expect(api.signQaFirstWinDefinition).not.toHaveBeenCalled();
  click("Sign definition");
  expect(await screen.findByText("Submit saved definition")).toBeVisible();
  expect(api.signQaFirstWinDefinition).toHaveBeenCalledTimes(1);
  expect(api.broadcastQaFirstWinDefinition).not.toHaveBeenCalled();
  click("Submit saved definition");
  expect(await screen.findByText(/Submission attempted/)).toBeVisible();
  expect(screen.queryByText("Submit saved definition")).toBeNull();
  expect(api.broadcastQaFirstWinDefinition).toHaveBeenCalledTimes(1);
});

it("restores the saved operation, checks without a wallet, then stops at confirmed", async () => {
  mockSigner = undefined;
  read.mockReturnValue(saved("broadcast-attempted"));
  jest.mocked(api.checkQaFirstWinDefinition).mockResolvedValue({
    status: "confirmed", transactionHash: "0xabc", achievementTypeHash: "0xaaa", confirmations: "6", message: "Ready.",
  });
  render(<QaFirstWinDefinitionPage />);
  click("Check confirmation");
  expect(await screen.findByText("Registration confirmed")).toBeVisible();
  expect(screen.queryByRole("button")).toBeNull();
  expect(api.signQaFirstWinDefinition).not.toHaveBeenCalled();
  expect(api.broadcastQaFirstWinDefinition).not.toHaveBeenCalled();
});

it("discards a late review after switching wallets", async () => {
  let complete!: (plan: api.QaFirstWinDefinitionPrepared) => void;
  jest.mocked(api.prepareQaFirstWinDefinition).mockImplementation(() => new Promise(resolve => { complete = resolve; }));
  const page = render(<QaFirstWinDefinitionPage />);
  click("Review definition");
  await waitFor(() => expect(api.prepareQaFirstWinDefinition).toHaveBeenCalledTimes(1));
  mockSigner = wallet("0xwrong");
  page.rerender(<QaFirstWinDefinitionPage />);
  await act(async () => complete(plan));
  expect(screen.queryByText("Sign definition")).toBeNull();
});

it("blocks another signature when storage is corrupt", () => {
  read.mockImplementation(() => { throw Error("Receipt invalid"); });
  render(<QaFirstWinDefinitionPage />);
  expect(screen.getByRole("alert")).toHaveTextContent("Receipt invalid");
  expect(screen.queryByRole("button")).toBeNull();
});

describe("isolated Telegram Verification registration", () => {
  const env = process.env.NODE_ENV;
  const review = {...plan, schema: "ckboost-qa-telegram-definition-prepared/v1", previousDefinitionCount: 2,
    preservedReceiverCount: 4} as const;
  const restore = jest.mocked(api.readQaTelegramDefinitionReceipt);
  beforeEach(() => {
    mockHost = "localhost:9014";
    mockEnabled = true;
    Object.assign(process.env, {NODE_ENV: "development"});
    restore.mockReturnValue(null);
  });
  afterEach(() => { Object.assign(process.env, {NODE_ENV: env}); });

  it("only opens the QA tool on the designated development host and release", async () => {
    expect((await TelegramRoute()).type).toBe(QaTelegramDefinitionPage);
    mockEnabled = false;
    await expect(TelegramRoute()).rejects.toThrow("404");
    mockEnabled = true;
    for (const host of ["localhost:9004", "127.0.0.1:9014", "example.org:9014"]) {
      mockHost = host;
      await expect(TelegramRoute()).rejects.toThrow("404");
    }
    mockHost = "localhost:9014";
    Object.assign(process.env, {NODE_ENV: "production"});
    await expect(TelegramRoute()).rejects.toThrow("404");
  });

  it("reviews 2 → 3 and restores only this tool's receipt across wallet changes", async () => {
    jest.mocked(api.prepareQaTelegramDefinition).mockResolvedValue(review);
    const signed = {...review, phase: "signed", schema: "ckboost-qa-telegram-definition-receipt/v1"} as api.QaTelegramDefinitionReceipt;
    jest.mocked(api.signQaTelegramDefinition).mockImplementation(async () => {
      restore.mockReturnValue(signed);
      return signed;
    });
    const page = render(<QaTelegramDefinitionPage />);
    expect(screen.getByRole("heading", {name: "Register Telegram Verification"})).toBeVisible();
    expect(screen.getByText(/First Submission and First Quest Win records/)).toBeVisible();
    click("Review definition");
    expect(await screen.findByText("2 → 3")).toBeVisible();
    expect(screen.getByText("4")).toBeVisible();
    expect(api.signQaTelegramDefinition).not.toHaveBeenCalled();
    click("Sign definition");
    expect(await screen.findByText("Submit saved definition")).toBeVisible();
    expect(api.broadcastQaTelegramDefinition).not.toHaveBeenCalled();
    mockSigner = undefined;
    page.rerender(<QaTelegramDefinitionPage />);
    expect(screen.queryByText("Sign definition")).toBeNull();
    expect(screen.getByText("Check confirmation")).toBeVisible();
    expect(read).not.toHaveBeenCalled();
    expect(api.signQaFirstWinDefinition).not.toHaveBeenCalled();
  });
});
