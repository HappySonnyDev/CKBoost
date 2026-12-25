import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QaTelegramPage } from "../qa-telegram-page";
import { isLocalQa, readTelegramProof } from "@/lib/revamp/qa-telegram";
import * as tx from "@/lib/revamp/qa-telegram-transactions";

const wallet = (hash: string) => ({getRecommendedAddressObj: async () => ({script:{hash: () => hash}})});
let mockSigner = wallet("admin");
const mockClient = {};
let mockReceipt: tx.QaTelegramReceipt | null;
jest.mock("@ckb-ccc/connector-react", () => ({ccc:{
  useSigner: () => mockSigner, useCcc: () => ({client:mockClient}),
  fixedPointToString: () => "0.001",
}}));
jest.mock("@/lib/revamp/qa-achievements-model", () => ({QA_ACHIEVEMENTS_OWNER:"admin"}));
jest.mock("@/lib/revamp/qa-telegram", () => ({
  isLocalQa: jest.fn(), readTelegramProof: jest.fn(), MEMBER_LOCK:"member",
}));
jest.mock("@/lib/revamp/qa-telegram-transactions", () => ({
  prepareQaTelegram: jest.fn(), signQaTelegramAdmin: jest.fn(), signQaTelegramMember: jest.fn(),
  submitQaTelegram: jest.fn(), confirmQaTelegram: jest.fn(), readQaTelegramReceipt: () => mockReceipt,
}));

const proof = {chatTag:"4611686018427387904", expiresAt: Date.now() + 1800000};
const plan: tx.QaTelegramPrepared = {
  chatTag:proof.chatTag, feeShannons:"100000", transactionHash:"0x00", transactionHex:"0xaa",
};
const save = (phase:tx.QaTelegramReceipt["phase"]) => (mockReceipt = {...plan, phase});
const click = async (name:string) => {
  const button = await screen.findByRole("button",{name});
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
};
beforeEach(() => {
  jest.resetAllMocks();
  mockSigner = wallet("admin");
  mockReceipt = null;
  jest.mocked(isLocalQa).mockReturnValue(true);
  jest.mocked(readTelegramProof).mockResolvedValue(proof);
  jest.mocked(tx.prepareQaTelegram).mockResolvedValue(plan);
  jest.mocked(tx.signQaTelegramAdmin).mockImplementation(async () => save("admin-signed"));
  jest.mocked(tx.signQaTelegramMember).mockImplementation(async () => save("contributor-signed"));
  jest.mocked(tx.submitQaTelegram).mockImplementation(async () => save("broadcast-attempted"));
  jest.mocked(tx.confirmQaTelegram).mockResolvedValue({status:"confirmed", message:"Six confirmations."});
});

test("outside local QA verification stays disabled", async () => {
  jest.mocked(isLocalQa).mockReturnValue(false);
  render(<QaTelegramPage/>);
  expect(await screen.findByRole("alert")).toHaveTextContent("localhost");
  expect(screen.getByRole("button")).toBeDisabled();
  expect(readTelegramProof).not.toHaveBeenCalled();
});

test("each wallet reviews one saved transaction and submission is always separate", async () => {
  mockSigner = wallet("member");
  const view = render(<QaTelegramPage/>);
  expect(readTelegramProof).not.toHaveBeenCalled();
  await click("Check Telegram verification");
  await screen.findByText(/Switch to Account 1/);
  expect(tx.prepareQaTelegram).not.toHaveBeenCalled();
  mockSigner = wallet("admin");
  view.rerender(<QaTelegramPage/>);
  await click("Review profile update");
  await screen.findByText("0.001 tCKB");
  expect(tx.signQaTelegramAdmin).not.toHaveBeenCalled();
  await click("Sign admin approval");
  await screen.findByText(/Switch to Account 2/);
  expect(readTelegramProof).toHaveBeenCalledTimes(3);
  expect(tx.signQaTelegramMember).not.toHaveBeenCalled();
  view.unmount();
  mockSigner = wallet("member");
  render(<QaTelegramPage/>);
  await click("Sign profile update");
  await screen.findByText(/Both signatures are saved/);
  expect(tx.submitQaTelegram).not.toHaveBeenCalled();
  await click("Submit signed update");
  await click("Check confirmation");
  expect(await screen.findByRole("link",{name:"Create a proposal"})).toHaveAttribute("href","/revamp/tipping/new");
  expect(tx.submitQaTelegram).toHaveBeenCalledTimes(1);
  expect(tx.signQaTelegramAdmin).toHaveBeenCalledTimes(1);
  expect(tx.signQaTelegramMember).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button")).toBeNull();
});

test.each(["expired", "replaced"])("a %s proof invalidates the preview before the wallet prompt", async reason => {
  render(<QaTelegramPage/>);
  await click("Check Telegram verification");
  await click("Review profile update");
  if (reason === "expired") jest.mocked(readTelegramProof).mockRejectedValueOnce(new Error("Expired"));
  else jest.mocked(readTelegramProof).mockResolvedValueOnce({...proof, chatTag:"other"});
  await click("Sign admin approval");
  await screen.findByRole("alert");
  expect(screen.queryByText("0.001 tCKB")).toBeNull();
  expect(tx.signQaTelegramAdmin).not.toHaveBeenCalled();
  await click("Check Telegram verification");
  await screen.findByRole("button",{name:"Review profile update"});
});

test("switching wallets while preparing suppresses an obsolete preview", async () => {
  let resolve!: (value:tx.QaTelegramPrepared) => void;
  jest.mocked(tx.prepareQaTelegram).mockReturnValueOnce(new Promise(done => {resolve = done;}));
  const view = render(<QaTelegramPage/>);
  await click("Check Telegram verification");
  await click("Review profile update");
  await waitFor(() => expect(tx.prepareQaTelegram).toHaveBeenCalled());
  mockSigner = wallet("member");
  view.rerender(<QaTelegramPage/>);
  await act(async () => resolve(plan));
  expect(screen.queryByText("0.001 tCKB")).toBeNull();
  expect(tx.signQaTelegramAdmin).not.toHaveBeenCalled();
});

test("restoring an uncertain submission permits only a confirmation check", async () => {
  save("broadcast-attempted");
  jest.mocked(tx.confirmQaTelegram).mockResolvedValueOnce({status:"unknown",message:"Keep receipt."});
  render(<QaTelegramPage/>);
  await click("Check confirmation");
  await screen.findByText("Keep receipt.");
  expect(screen.getAllByRole("button")).toHaveLength(1);
  await click("Check confirmation");
  await screen.findByRole("link",{name:"Create a proposal"});
  expect(tx.submitQaTelegram).not.toHaveBeenCalled();
  expect(readTelegramProof).not.toHaveBeenCalled();
});
