import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QaProfileNamePage } from "../qa-profile-name-page";
import * as tx from "@/lib/revamp/qa-profile-name-transactions";

const wallet = (hash: string) => ({ getRecommendedAddressObj: async () => ({ script: { hash: () => hash } }) });
let mockSigner: ReturnType<typeof wallet> | undefined;
const mockClient = {};
const mockOpen = jest.fn();
jest.mock("@ckb-ccc/connector-react", () => ({ ccc: {
  fixedPointToString: jest.requireActual("@ckb-ccc/core").fixedPointToString,
  useSigner: () => mockSigner,
  useCcc: () => ({ client: mockClient, open: mockOpen }),
} }));
jest.mock("@/lib/revamp/qa-profile-name-transactions", () => ({
  QA_NAME_ADMIN_HASH: "admin", readQaNameReceipt: jest.fn(), verifyQaNamePlan: jest.fn(),
  signQaNameAdmin: jest.fn(), submitQaName: jest.fn(), confirmQaName: jest.fn(),
}));

const plan: tx.QaNamePlan = {
  mode: "create", address: "ckt1operatorcnfq", previousName: null, name: "Yuqi",
  transactionHash: "0x1234", transactionHex: "0xabc0", storageShannons: "10000000000",
  feeShannons: "1229", adminRefundShannons: "7123456789",
};
const signed: tx.QaNameReceipt = { ...plan, phase: "admin-signed", transactionHex: "0xabc1" };
const attempted: tx.QaNameReceipt = { ...signed, phase: "broadcast-attempted" };
const read = jest.mocked(tx.readQaNameReceipt);
const click = async (name: string) => {
  const action = await screen.findByRole("button", { name });
  await act(async () => { fireEvent.click(action); });
};
const button = (name: string) => screen.queryByRole("button", { name });

beforeEach(() => {
  jest.resetAllMocks();
  mockSigner = wallet("admin");
  read.mockReturnValue(null);
  jest.mocked(tx.verifyQaNamePlan).mockResolvedValue(undefined);
  jest.mocked(tx.signQaNameAdmin).mockImplementation(async () => {
    read.mockReturnValue(signed);
    return signed;
  });
  jest.mocked(tx.submitQaName).mockImplementation(async () => {
    read.mockReturnValue(attempted);
    return attempted;
  });
  jest.mocked(tx.confirmQaName).mockResolvedValue({ status: "confirmed", message: "QA profile confirmed." });
});

it("shows a fixed create plan and requires separate clicks for both the signature and broadcast", async () => {
  let verify!: () => void;
  jest.mocked(tx.verifyQaNamePlan).mockReturnValueOnce(new Promise(resolve => { verify = resolve; }));
  const view = render(<QaProfileNamePage plan={plan} />);
  await waitFor(() => expect(tx.verifyQaNamePlan).toHaveBeenCalledWith(mockClient, plan));
  expect(screen.getByText("Isolated QA · CKB Testnet")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Create a QA profile" })).toBeVisible();
  for (const value of ["No existing profile", plan.name, plan.address, plan.transactionHash,
    "100 tCKB", "0.00001229 tCKB", "71.23456789 tCKB"]) {
    expect(screen.getByText(value)).toBeVisible();
  }
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByText(plan.transactionHex)).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
  await act(async () => verify());
  expect(tx.signQaNameAdmin).not.toHaveBeenCalled();
  await click("Sign as Account 1");
  await screen.findByText(/Both signatures are saved/);
  expect(tx.signQaNameAdmin).toHaveBeenCalledWith(mockSigner, plan, expect.any(Function));
  expect(tx.submitQaName).not.toHaveBeenCalled();
  view.unmount();
  render(<QaProfileNamePage plan={plan} />);
  await click("Submit signed transaction");
  await screen.findByText(/Submission attempted/);
  expect(tx.submitQaName).toHaveBeenCalledWith(mockSigner, signed, expect.any(Function));
  expect(tx.confirmQaName).not.toHaveBeenCalled();
  expect(tx.verifyQaNamePlan).toHaveBeenCalledTimes(1);
  expect(tx.signQaNameAdmin).toHaveBeenCalledTimes(1);
  await click("Check confirmation");
  await screen.findByText("QA profile confirmed.");
  expect(tx.confirmQaName).toHaveBeenCalledWith(mockClient, attempted);
  expect(screen.queryByRole("button")).toBeNull();
});

it("shows both names on rename and retries a failed operator signature check without signing", async () => {
  const rename: tx.QaNamePlan = {
    ...plan, mode: "rename", previousName: "Yuqi", name: "QA Operator", storageShannons: "0",
  };
  jest.mocked(tx.verifyQaNamePlan).mockRejectedValueOnce(Error("Operator signature invalid."));
  render(<QaProfileNamePage plan={rename} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Operator signature invalid.");
  expect(screen.getByRole("heading", { name: "Rename the QA profile" })).toBeVisible();
  expect(screen.getByText("Yuqi")).toBeVisible();
  expect(screen.getByText("QA Operator")).toBeVisible();
  expect(screen.getByText("0 tCKB")).toBeVisible();
  expect(button("Sign as Account 1")).toBeNull();
  await click("Retry checks");
  await screen.findByRole("button", { name: "Sign as Account 1" });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(tx.verifyQaNamePlan).toHaveBeenLastCalledWith(mockClient, rename);
  expect(tx.signQaNameAdmin).not.toHaveBeenCalled();
});

it("blocks signing and submission for other wallets and restores saved approval after switching", async () => {
  mockSigner = undefined;
  const view = render(<QaProfileNamePage plan={plan} />);
  expect(mockOpen).not.toHaveBeenCalled();
  await click("Connect Account 1");
  expect(mockOpen).toHaveBeenCalledTimes(1);
  mockSigner = wallet("other");
  view.rerender(<QaProfileNamePage plan={plan} />);
  await screen.findByRole("button", { name: "Switch to Account 1" });
  expect(button("Sign as Account 1")).toBeNull();
  read.mockReturnValue(signed);
  mockSigner = wallet("operator");
  view.rerender(<QaProfileNamePage plan={plan} />);
  await screen.findByRole("button", { name: "Switch to Account 1" });
  expect(button("Submit signed transaction")).toBeNull();
  mockSigner = wallet("admin");
  view.rerender(<QaProfileNamePage plan={plan} />);
  await screen.findByRole("button", { name: "Submit signed transaction" });
  expect(tx.verifyQaNamePlan).not.toHaveBeenCalled();
  expect(tx.signQaNameAdmin).not.toHaveBeenCalled();
  expect(tx.submitQaName).not.toHaveBeenCalled();
});

it("invalidates an outstanding approval on wallet change and restores a late saved signature", async () => {
  let complete!: (saved: tx.QaNameReceipt) => void;
  const sign = jest.mocked(tx.signQaNameAdmin);
  sign.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
  const view = render(<QaProfileNamePage plan={plan} />);
  await click("Sign as Account 1");
  expect(button("Sign as Account 1")).toBeDisabled();
  const guard = sign.mock.calls[0][2];
  expect(guard()).toBe(true);
  mockSigner = wallet("other");
  view.rerender(<QaProfileNamePage plan={plan} />);
  expect(guard()).toBe(false);
  read.mockReturnValue(signed);
  await act(async () => complete(signed));
  await screen.findByRole("button", { name: "Switch to Account 1" });
  expect(button("Submit signed transaction")).toBeNull();
  mockSigner = wallet("admin");
  view.rerender(<QaProfileNamePage plan={plan} />);
  await screen.findByRole("button", { name: "Submit signed transaction" });
  expect(guard()).toBe(false);
  expect(sign).toHaveBeenCalledTimes(1);
  expect(tx.submitQaName).not.toHaveBeenCalled();
});

it("fails closed on an unreadable receipt or an invalid local QA runtime", async () => {
  read.mockImplementation(() => { throw Error("Invalid saved receipt."); });
  render(<QaProfileNamePage plan={plan} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Invalid saved receipt.");
  expect(button("Sign as Account 1")).toBeNull();
  expect(button("Submit signed transaction")).toBeNull();
  expect(tx.verifyQaNamePlan).not.toHaveBeenCalled();
});

it("discards verification from a previous wallet before enabling the signature", async () => {
  let verify!: () => void;
  jest.mocked(tx.verifyQaNamePlan).mockReturnValueOnce(new Promise(resolve => { verify = resolve; }));
  const view = render(<QaProfileNamePage plan={plan} />);
  await waitFor(() => expect(tx.verifyQaNamePlan).toHaveBeenCalledTimes(1));
  mockSigner = wallet("other");
  view.rerender(<QaProfileNamePage plan={plan} />);
  await screen.findByRole("button", { name: "Switch to Account 1" });
  await act(async () => verify());
  expect(button("Sign as Account 1")).toBeNull();
  expect(tx.signQaNameAdmin).not.toHaveBeenCalled();
});

it("refreshes if another tab advances the receipt before the click", async () => {
  render(<QaProfileNamePage plan={plan} />);
  await screen.findByRole("button", { name: "Sign as Account 1" });
  read.mockReturnValue(signed);
  await click("Sign as Account 1");
  await screen.findByRole("button", { name: "Submit signed transaction" });
  read.mockReturnValue(attempted);
  await click("Submit signed transaction");
  await screen.findByRole("button", { name: "Check confirmation" });
  expect(tx.signQaNameAdmin).not.toHaveBeenCalled();
  expect(tx.submitQaName).not.toHaveBeenCalled();
  expect(tx.confirmQaName).not.toHaveBeenCalled();
});

it("recovers a lost broadcast response and only checks confirmation, even after disconnect and reload", async () => {
  read.mockReturnValue(signed);
  jest.mocked(tx.submitQaName).mockImplementationOnce(async () => {
    read.mockReturnValue(attempted);
    throw Error("Broadcast response lost.");
  });
  const view = render(<QaProfileNamePage plan={plan} />);
  await click("Submit signed transaction");
  expect(await screen.findByRole("alert")).toHaveTextContent("Broadcast response lost.");
  await screen.findByRole("button", { name: "Check confirmation" });
  expect(button("Submit signed transaction")).toBeNull();
  view.unmount();
  mockSigner = undefined;
  jest.mocked(tx.confirmQaName)
    .mockResolvedValueOnce({ status: "unknown", message: "Keep this receipt." })
    .mockResolvedValueOnce({ status: "pending", message: "Waiting for a block." });
  render(<QaProfileNamePage plan={plan} />);
  for (const status of ["Keep this receipt.", "Waiting for a block.", "QA profile confirmed."]) {
    await click("Check confirmation");
    await screen.findByText(status);
    expect(button("Submit signed transaction")).toBeNull();
  }
  expect(tx.verifyQaNamePlan).not.toHaveBeenCalled();
  expect(tx.signQaNameAdmin).not.toHaveBeenCalled();
  expect(tx.submitQaName).toHaveBeenCalledTimes(1);
});

it("shows rejection without offering a second broadcast or signature", async () => {
  read.mockReturnValue(attempted);
  jest.mocked(tx.confirmQaName).mockResolvedValueOnce({ status: "rejected", message: "Node rejected this transaction." });
  render(<QaProfileNamePage plan={plan} />);
  await click("Check confirmation");
  expect(await screen.findByRole("alert")).toHaveTextContent("Node rejected this transaction.");
  expect(button("Submit signed transaction")).toBeNull();
  expect(button("Sign as Account 1")).toBeNull();
});
