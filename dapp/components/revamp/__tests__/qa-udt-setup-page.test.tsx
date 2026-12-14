import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QaUdtSetupPage } from "../qa-udt-setup-page";
import * as setup from "@/lib/revamp/qa-udt-setup";
import type { QaUdtSetupPrepared, QaUdtSetupReceipt } from "@/lib/revamp/qa-udt-setup";

let mockSigner: unknown = {};
let mockReceipts: Record<string, unknown> = {};
let mockRetired: unknown=null;
let mockNeedsRepair=false;
const mockOpen = jest.fn();
jest.mock("@ckb-ccc/connector-react", () => ({ ccc: {
  ...jest.requireActual("@ckb-ccc/core"), useSigner: () => mockSigner, useCcc: () => ({ open: mockOpen }),
} }));
jest.mock("@/lib/revamp/qa-udt-setup", () => ({
  QA_UDT_METADATA: { name: "CKBoost QA Test Token", symbol: "QAUDT", decimals: 0, mintBaseUnits: "1000" },
  readQaUdtSetupReceipt: (stage: string) => mockReceipts[stage] ?? null,
  prepareQaUdtSetup: jest.fn(), signQaUdtSetup: jest.fn(),
  broadcastQaUdtSetup: jest.fn(), checkQaUdtSetup: jest.fn(),
  qaUdtRegistrationNeedsRepair:()=>mockNeedsRepair, retireFailedQaUdtRegistration:jest.fn(), readRetiredQaUdtRegistration:()=>mockRetired,
}));

const prepared = {
  stage: "mint", transactionHash: "0xreviewed", feeShannons: "1000",
  storageIncreaseShannons: "14400000000", tokenTypeHash: "0xdefinition", inputCount: 1,
} as unknown as QaUdtSetupPrepared;
function saved(phase: "signed" | "broadcast-attempted", stage = prepared.stage): QaUdtSetupReceipt {
  return { ...prepared, stage, schema: "ckboost-qa-udt-setup-receipt/v1",
    profileHash: "0x4faf44b759bbcd6218fdb86acb3a27b28c1d41a867c21a60d0b169745563ee06",
    ownerLockHash: "0xf3da4d6310b03c2c62f3ce5d6b1573da3432549b7e2faa78d84e4a6e7b245192", phase };
}

beforeEach(() => {
  mockSigner = {};
  mockReceipts = {};mockRetired=null;mockNeedsRepair=false;
  jest.clearAllMocks();
  jest.mocked(setup.prepareQaUdtSetup).mockResolvedValue(prepared);
  jest.mocked(setup.signQaUdtSetup).mockImplementation(async () => {
    const receipt = saved("signed");
    mockReceipts.mint = receipt;
    return receipt;
  });
  jest.mocked(setup.broadcastQaUdtSetup).mockImplementation(async (_signer, stage) => {
    mockReceipts[stage] = saved("broadcast-attempted", stage);
    return mockReceipts[stage] as QaUdtSetupReceipt;
  });
});

test("mount restores public receipts only; review is read-only and exposes the next explicit action", async () => {
  render(<QaUdtSetupPage />);
  expect(setup.prepareQaUdtSetup).not.toHaveBeenCalled();
  expect(setup.signQaUdtSetup).not.toHaveBeenCalled();
  expect(setup.broadcastQaUdtSetup).not.toHaveBeenCalled();
  expect(setup.checkQaUdtSetup).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Confirm & sign" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  await screen.findByLabelText("Token transaction review");
  expect(screen.getByText("144 tCKB")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Confirm & sign" })).toBeEnabled();
  expect(setup.signQaUdtSetup).not.toHaveBeenCalled();
});

test("one explicit confirmation saves the signature before one broadcast; repeated clicks do not duplicate it", async () => {
  const order: string[] = [];
  let finish!: (value: QaUdtSetupReceipt) => void;
  jest.mocked(setup.signQaUdtSetup).mockImplementation(() => {
    order.push("sign");
    return new Promise(resolve => { finish = resolve; });
  });
  jest.mocked(setup.broadcastQaUdtSetup).mockImplementation(async (_signer, stage) => {
    order.push("broadcast");
    expect(mockReceipts[stage]).toMatchObject({ phase: "signed" });
    const receipt = saved("broadcast-attempted", stage);
    mockReceipts[stage] = receipt;
    return receipt;
  });
  render(<QaUdtSetupPage />);
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  const confirm = await screen.findByRole("button", { name: "Confirm & sign" });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  expect(order).toEqual(["sign"]);
  await act(async () => {
    const receipt = saved("signed");
    mockReceipts.mint = receipt;
    finish(receipt);
  });
  await screen.findByRole("button", { name: "Check confirmation" });
  expect(order).toEqual(["sign", "broadcast"]);
  expect(screen.queryByRole("button", { name: "Confirm & sign" })).not.toBeInTheDocument();
});

test("storage or signature failure never broadcasts", async () => {
  jest.mocked(setup.signQaUdtSetup).mockRejectedValue(Error("Cannot save signed receipt"));
  render(<QaUdtSetupPage />);
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm & sign" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Cannot save signed receipt");
  expect(setup.broadcastQaUdtSetup).not.toHaveBeenCalled();
});

test("lost acknowledgement retains attempted receipt and offers only Check", async () => {
  jest.mocked(setup.broadcastQaUdtSetup).mockImplementation(async (_signer, stage) => {
    mockReceipts[stage] = { ...prepared, phase: "broadcast-attempted" };
    throw Error("Network acknowledgement lost");
  });
  render(<QaUdtSetupPage />);
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm & sign" }));
  await screen.findByRole("alert");
  expect(screen.getByRole("button", { name: "Check confirmation" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Submit saved signature" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Confirm & sign" })).not.toBeInTheDocument();
  expect(setup.broadcastQaUdtSetup).toHaveBeenCalledTimes(1);
});

test("registration is shown only after explicit successful minting confirmation", async () => {
  mockReceipts.mint = { ...prepared, phase: "broadcast-attempted" };
  jest.mocked(setup.checkQaUdtSetup).mockResolvedValue({
    status: "confirmed", transactionHash: "0xreviewed", tokenTypeHash: "0xdefinition", message: "Definition confirmed.",
  });
  render(<QaUdtSetupPage />);
  expect(screen.queryByRole("button", { name: "Continue to registration" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Check confirmation" }));
  fireEvent.click(await screen.findByRole("button", { name: "Continue to registration" }));
  expect(screen.getByRole("heading", { name: "2. Register with QA" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Review transaction" })).toBeEnabled();
  expect(setup.signQaUdtSetup).not.toHaveBeenCalled();
});

test("wallet changes and unmounts invalidate late reviews and prevent automatic submission", async () => {
  let finish!: (value: QaUdtSetupPrepared) => void;
  jest.mocked(setup.prepareQaUdtSetup).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const view = render(<QaUdtSetupPage />);
  fireEvent.click(screen.getByRole("button", { name: "Review transaction" }));
  mockSigner = { changed: true };
  view.rerender(<QaUdtSetupPage />);
  await act(async () => finish(prepared));
  await waitFor(() => expect(screen.getByRole("button", { name: "Review transaction" })).toBeEnabled());
  expect(screen.queryByRole("button", { name: "Confirm & sign" })).not.toBeInTheDocument();
  view.unmount();
  expect(setup.signQaUdtSetup).not.toHaveBeenCalled();
  expect(setup.broadcastQaUdtSetup).not.toHaveBeenCalled();
});

test("reconnecting after Continue allows rechecking minting instead of trapping registration", async () => {
  mockReceipts.mint = { ...prepared, phase: "broadcast-attempted" };
  jest.mocked(setup.checkQaUdtSetup).mockResolvedValue({
    status: "confirmed", transactionHash: "0xreviewed", tokenTypeHash: "0xdefinition", message: "Definition confirmed.",
  });
  const view = render(<QaUdtSetupPage />);
  fireEvent.click(screen.getByRole("button", { name: "Check confirmation" }));
  fireEvent.click(await screen.findByRole("button", { name: "Continue to registration" }));
  mockSigner = { reconnected: true };
  view.rerender(<QaUdtSetupPage />);
  expect(screen.getByRole("heading", { name: "1. Mint QA test tokens" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Check confirmation" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Check confirmation" }));
  fireEvent.click(await screen.findByRole("button", { name: "Continue to registration" }));
  expect(screen.getByRole("button", { name: "Review transaction" })).toBeEnabled();
  expect(setup.signQaUdtSetup).not.toHaveBeenCalled();
});

test("legacy signed registration offers explicit correction and never automatically signs or broadcasts",async()=>{
 const previous=saved("signed","register");mockReceipts.register=previous;mockNeedsRepair=true;
 jest.mocked(setup.retireFailedQaUdtRegistration).mockImplementation(async()=>{mockRetired=previous;delete mockReceipts.register;mockNeedsRepair=false;return previous;});jest.mocked(setup.prepareQaUdtSetup).mockResolvedValue({...prepared,stage:"register",storageIncreaseShannons:"7200000000"});
 render(<QaUdtSetupPage/>);const repair=await screen.findByRole("button",{name:"Prepare corrected registration"});expect(screen.queryByRole("button",{name:"Submit saved signature"})).not.toBeInTheDocument();expect(setup.retireFailedQaUdtRegistration).not.toHaveBeenCalled();fireEvent.click(repair);await screen.findByLabelText("Token transaction review");expect(screen.getByText("72 tCKB")).toBeInTheDocument();expect(screen.getByText("Archived registration signature")).toBeInTheDocument();expect(setup.retireFailedQaUdtRegistration).toHaveBeenCalledTimes(1);expect(setup.signQaUdtSetup).not.toHaveBeenCalled();expect(setup.broadcastQaUdtSetup).not.toHaveBeenCalled();expect(screen.getByRole("button",{name:"Confirm & sign"})).toBeEnabled();
});
test("an ambiguous correction error retains the old receipt and requires no new wallet action",async()=>{
 mockReceipts.register=saved("signed","register");mockNeedsRepair=true;jest.mocked(setup.retireFailedQaUdtRegistration).mockRejectedValue(Error("RPC timeout; signed receipt retained"));render(<QaUdtSetupPage/>);fireEvent.click(await screen.findByRole("button",{name:"Prepare corrected registration"}));expect(await screen.findByRole("alert")).toHaveTextContent("signed receipt retained");expect(mockReceipts.register).toBeDefined();expect(setup.prepareQaUdtSetup).not.toHaveBeenCalled();expect(setup.signQaUdtSetup).not.toHaveBeenCalled();expect(setup.broadcastQaUdtSetup).not.toHaveBeenCalled();
});
