import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, fireEvent, render, screen, waitFor} from "@testing-library/react";
import type {AdminTipRow} from "@/lib/revamp/admin-tipping-model";
import {
  communityTipTransport,
  confirmCommunityTipAction,
  prepareCommunityTipAction,
  readCommunityTipCapability,
  type CommunityTipPrepared,
  type CommunityTipReceipt,
} from "@/lib/revamp/community-tipping-transactions";
import {adminUsersFixture, userHash} from "@/lib/revamp/__tests__/admin-users-fixtures";
import {RevampThemeProvider} from "../theme";
import {CheckSavedRejection, TipRejectionModal} from "../tip-rejection";

jest.mock("@ckb-ccc/connector-react", () => ({
  ccc: {...jest.requireActual("@ckb-ccc/core").ccc, useSigner: () => mockSigner},
}));
jest.mock("@/lib/revamp/community-tipping-transactions", () => ({
  communityTipTransport: {read: jest.fn(), sign: jest.fn(), broadcast: jest.fn(), archiveConfirmed: jest.fn()},
  confirmCommunityTipAction: jest.fn(),
  prepareCommunityTipAction: jest.fn(),
  readCommunityTipCapability: jest.fn(),
}));

const {scope, userCell, targetLock} = adminUsersFixture();
const actor = scope.lockHash, other = targetLock.hash();
const row = {id: userHash("4"), status: "pending", cell: userCell()} as AdminTipRow;
const reason = "QA rejection regression check";
const prepared = {
  action: "reject",
  campaignTypeId: row.id,
  actorLockHash: actor,
  transactionHash: userHash("5"),
  previous: {
    outPoint: {txHash: row.cell.outPoint.txHash, index: row.cell.outPoint.index.toString()},
    outputData: row.cell.outputData,
  },
  storageShannons: "4500000000",
  feeShannons: "28140",
} as CommunityTipPrepared;
const signed: CommunityTipReceipt = {
  ...prepared, schema: "ckboost-community-tip-receipt/v1", phase: "signed", transactionHex: "0x1234",
};
const attempted: CommunityTipReceipt = {...signed, phase: "broadcast-attempted"};
const transport = jest.mocked(communityTipTransport);
const prepare = jest.mocked(prepareCommunityTipAction);
const confirm = jest.mocked(confirmCommunityTipAction);
let stored: CommunityTipReceipt | null;

function signerFor(hash = actor) {
  return {
    getRecommendedAddressObj: jest.fn(async () => ({script: {hash: () => hash}})),
    onReplaced: jest.fn<() => void, [() => void]>(() => jest.fn()),
  };
}
let mockSigner: ReturnType<typeof signerFor> | undefined;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {resolve = done;});
  return {resolve, promise};
}

beforeEach(() => {
  jest.resetAllMocks();
  mockSigner = signerFor();
  stored = null;
  jest.mocked(readCommunityTipCapability).mockResolvedValue({available: true, reason: null});
  prepare.mockResolvedValue(prepared);
  transport.read.mockImplementation((id, hash) => id === row.id && hash === actor ? stored : null);
  transport.sign.mockImplementation(async () => (stored = signed));
  transport.broadcast.mockImplementation(async () => (stored = attempted));
  confirm.mockResolvedValue(false);
});

function mount(initialRow = row, initialScope = scope) {
  const client = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: Infinity}}});
  const onClose = jest.fn(), onConfirmed = jest.fn();
  const view = (currentRow: AdminTipRow, currentScope: typeof scope) => (
    <QueryClientProvider client={client}>
      <RevampThemeProvider>
        <TipRejectionModal scope={currentScope} row={currentRow} onClose={onClose} onConfirmed={onConfirmed} />
      </RevampThemeProvider>
    </QueryClientProvider>
  );
  const {rerender, unmount} = render(view(initialRow, initialScope));
  return {
    onClose, onConfirmed, unmount,
    change: (nextRow = initialRow, nextScope = initialScope) => rerender(view(nextRow, nextScope)),
  };
}

const input = () => screen.getByRole("textbox", {name: "Reason for rejection"});
const button = (name: string) => screen.getByRole("button", {name});
async function startReview() {
  fireEvent.change(input(), {target: {value: reason}});
  await waitFor(() => expect(button("Reject proposal")).toBeEnabled());
  fireEvent.click(button("Reject proposal"));
}
async function preview() {
  await startReview();
  return screen.findByRole("button", {name: "Continue to wallet"});
}

describe("rejection cut-off", () => {
  const expiresAt = 1_800_000_060_000;
  const proposal = {...row, expiresAt};
  beforeEach(() => {
    jest.useFakeTimers({now: expiresAt - 60_000});
    prepare.mockResolvedValue({...prepared, expiresAt});
  });
  afterEach(() => {jest.useRealTimers();});

  test.each(["active", "background"])("an open fee review cannot sign at the deadline in an %s tab", async tab => {
    mount(proposal);
    const sign = await preview();
    expect(sign).toBeEnabled();
    if (tab === "active") act(() => {jest.advanceTimersByTime(expiresAt - Date.now());});
    else {
      jest.setSystemTime(expiresAt);
      fireEvent.click(sign);
    }
    expect(await screen.findByText(/This proposal has expired/)).toBeVisible();
    expect(screen.queryByRole("button", {name: "Continue to wallet"})).toBeNull();
    expect(transport.sign).not.toHaveBeenCalled();
    expect(transport.broadcast).not.toHaveBeenCalled();
  });

  test("a signature crossing expiry stays check-only even after a double click", async () => {
    const pending = deferred<CommunityTipReceipt>();
    transport.sign.mockReturnValueOnce(pending.promise);
    const {change} = mount(proposal);
    const sign = await preview();
    fireEvent.click(sign);
    fireEvent.click(sign);
    await waitFor(() => expect(transport.sign).toHaveBeenCalledTimes(1));
    const guard = transport.sign.mock.calls[0][2]!;
    jest.setSystemTime(expiresAt);
    expect(guard()).toBe(false);
    change({...proposal, status:"expired"});
    await act(async () => pending.resolve(stored = {...signed, expiresAt}));
    expect(await screen.findByRole("button", {name: "Check confirmation"})).toBeEnabled();
    expect(screen.queryByRole("button", {name: "Submit saved signature"})).toBeNull();
    fireEvent.click(button("Check confirmation"));
    expect(screen.getByRole("status")).toHaveTextContent(/Checking the saved rejection/);
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow","2");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/No broadcast attempt is recorded/));
    expect(screen.queryByText(/Awaiting six canonical/)).toBeNull();
    expect(stored?.phase).toBe("signed");
    expect(transport.archiveConfirmed).not.toHaveBeenCalled();
    expect(transport.sign).toHaveBeenCalledTimes(1);
    expect(transport.broadcast).not.toHaveBeenCalled();
  });

  test.each([true, false])("a late wallet result after expiry restores only an actual same-page receipt (saved %s)", async saved => {
    const pending = deferred<void>();
    transport.sign.mockImplementationOnce(async () => {
      await pending.promise;
      // The transport can save the signature before its final session check fails.
      if (saved) stored = {...signed, expiresAt};
      throw new Error("Session closed");
    });
    const page = mount(proposal);
    fireEvent.click(await preview());
    await waitFor(() => expect(transport.sign).toHaveBeenCalledTimes(1));
    jest.setSystemTime(expiresAt);
    page.unmount();
    const open = jest.fn();
    render(<RevampThemeProvider>
      <CheckSavedRejection id={row.id} actor={actor} onOpen={open} />
      <CheckSavedRejection id={row.id} actor={other} onOpen={open} />
    </RevampThemeProvider>);
    expect(screen.queryByRole("button")).toBeNull();
    await act(async () => {pending.resolve();});
    if (saved) {
      fireEvent.click(button("Check saved rejection"));
      expect(open).toHaveBeenCalledTimes(1);
    } else {
      expect(screen.queryByRole("button")).toBeNull();
    }
    expect(transport.sign).toHaveBeenCalledTimes(1);
    expect(transport.broadcast).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
  });

  test("a signed receipt that advances during the check reports the recorded attempt", async () => {
    stored = signed;
    const pending = deferred<boolean>();
    confirm.mockReturnValueOnce(pending.promise);
    mount({...proposal, status:"expired"});
    fireEvent.click(await screen.findByRole("button", {name:"Check confirmation"}));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    stored = attempted;
    await act(async () => pending.resolve(false));
    expect(screen.getByRole("status")).toHaveTextContent(/Awaiting six canonical/);
    expect(transport.broadcast).not.toHaveBeenCalled();
    expect(transport.sign).not.toHaveBeenCalled();
  });

  test("an old unsent signature cannot be sent from a suspended tab", async () => {
    stored = {...signed, expiresAt:null};
    mount(proposal);
    const send = await screen.findByRole("button", {name:"Submit saved signature"});
    await waitFor(() => expect(send).toBeEnabled());
    jest.setSystemTime(expiresAt);
    fireEvent.click(send);
    expect(await screen.findByText(/This proposal has expired/)).toBeVisible();
    expect(button("Check confirmation")).toBeEnabled();
    expect(transport.sign).not.toHaveBeenCalled();
    expect(transport.broadcast).not.toHaveBeenCalled();
  });

  test("an attempted rejection stays checkable after expiry without duplicate requests", async () => {
    stored = attempted;
    jest.setSystemTime(expiresAt);
    const pending = deferred<boolean>();
    confirm.mockReturnValueOnce(pending.promise);
    const {onClose, onConfirmed} = mount({...proposal, status:"expired"});
    const check = await screen.findByRole("button", {name:"Check confirmation"});
    fireEvent.click(check);
    fireEvent.click(check);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    await act(async () => pending.resolve(true));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirmed).toHaveBeenCalledTimes(1);
    expect(transport.archiveConfirmed).toHaveBeenCalledTimes(1);
    expect(transport.broadcast).not.toHaveBeenCalled();
    expect(transport.sign).not.toHaveBeenCalled();
  });

  test("the recovery shortcut follows the original admin account and proposal only", () => {
    stored = attempted;
    const open = jest.fn();
    const view = (wallet: typeof actor) => <RevampThemeProvider>
      <CheckSavedRejection id={row.id} actor={wallet} onOpen={open} />
    </RevampThemeProvider>;
    const {rerender} = render(view(actor));
    fireEvent.click(button("Check saved rejection"));
    expect(open).toHaveBeenCalledTimes(1);
    rerender(view(other));
    expect(screen.queryByRole("button")).toBeNull();
    stored = {...attempted,action:"resubmit"};
    rerender(view(actor));
    expect(screen.queryByRole("button")).toBeNull();
  });
});

test("previews rejection storage, fee and payer before requesting a wallet signature", async () => {
  mount();
  expect(screen.getByRole("dialog", {name: "Reject proposal?"})).toBeVisible();
  expect(await preview()).toBeEnabled();
  expect(screen.getByText("Additional proposal storage: 45 tCKB")).toBeVisible();
  expect(screen.getByText("Network fee: 0.0002814 tCKB")).toBeVisible();
  expect(screen.getByText("Paid by: Signing admin wallet")).toBeVisible();
  expect(prepare).toHaveBeenCalledWith(scope, mockSigner, "reject", {row, reason, expectedActor: actor});
  fireEvent.change(input(), {target: {value: "A new reason"}});
  expect(button("Reject proposal")).toBeEnabled();
  expect(screen.queryByText(/Network fee/)).toBeNull();
  expect(transport.sign).not.toHaveBeenCalled();
  expect(transport.broadcast).not.toHaveBeenCalled();
});

test.each(["create", "resubmit"] as const)("never processes an existing %s receipt as a rejection", async (action) => {
  stored = {...signed, action};
  mount();
  expect(await screen.findByRole("alert")).toHaveTextContent(/different proposal action/);
  expect(screen.queryByRole("button", {name: "Submit saved signature"})).toBeNull();
  expect(screen.queryByRole("button", {name: "Check confirmation"})).toBeNull();
  fireEvent.click(button("Retry recovery"));
  expect(await screen.findByRole("alert")).toHaveTextContent(/original workflow/);
  expect(prepare).not.toHaveBeenCalled();
  expect(transport.sign).not.toHaveBeenCalled();
  expect(transport.broadcast).not.toHaveBeenCalled();
  expect(transport.archiveConfirmed).not.toHaveBeenCalled();
});

test("recovery errors block replacements and retry restores the original receipt without signing", async () => {
  stored = signed;
  transport.read.mockImplementationOnce(() => {throw new Error("Unreadable receipt");});
  mount();
  expect(await screen.findByRole("alert")).toHaveTextContent("Unreadable receipt");
  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.click(button("Retry recovery"));
  const submit = await screen.findByRole("button", {name: "Submit saved signature"});
  await waitFor(() => expect(submit).toBeEnabled());
  expect(transport.broadcast).not.toHaveBeenCalled();
  fireEvent.click(submit);
  expect(await screen.findByText(/Submitted. Check confirmation/)).toBeVisible();
  expect(transport.broadcast).toHaveBeenCalledWith(mockSigner, row.id, actor, expect.any(Function));
  expect(transport.sign).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", {name: "Submit saved signature"})).toBeNull();
});

test("does not broadcast a different action inserted after recovery", async () => {
  stored = signed;
  mount();
  const submit = await screen.findByRole("button", {name: "Submit saved signature"});
  await waitFor(() => expect(submit).toBeEnabled());
  stored = {...signed, action: "resubmit"};
  fireEvent.click(submit);
  expect(await screen.findByRole("alert")).toHaveTextContent(/different proposal action/);
  expect(transport.broadcast).not.toHaveBeenCalled();
  expect(transport.sign).not.toHaveBeenCalled();
});

test.each([
  {action: "create" as const},
  {actorLockHash: other},
  {campaignTypeId: userHash("0")},
  {previous: null},
])("rejects an unrelated preview %j before signing", async (changed) => {
  prepare.mockResolvedValue({...prepared, ...changed});
  mount();
  await startReview();
  expect(await screen.findByRole("alert")).toHaveTextContent("The wallet or proposal changed");
  expect(screen.queryByRole("button", {name: "Continue to wallet"})).toBeNull();
  expect(transport.sign).not.toHaveBeenCalled();
});

test("proposal ID alone cannot authorize an old signed rejection against a resubmitted cell", async () => {
  stored = signed;
  mount({...row, cell: userCell(userHash("8"))});
  expect(await screen.findByRole("button", {name: "Submit saved signature"})).toBeDisabled();
  expect(button("Check confirmation")).toBeEnabled();
  expect(transport.broadcast).not.toHaveBeenCalled();
});

test("a late wallet lookup cannot restore another account's receipt or allow preparation while loading", async () => {
  const pending = deferred<Awaited<ReturnType<NonNullable<typeof mockSigner>["getRecommendedAddressObj"]>>>();
  mockSigner!.getRecommendedAddressObj.mockReturnValueOnce(pending.promise);
  const {change} = mount();
  fireEvent.change(input(), {target: {value: reason}});
  expect(button("Reject proposal")).toBeDisabled();
  mockSigner = signerFor(other);
  change();
  await waitFor(() => expect(transport.read).toHaveBeenCalledWith(row.id, other));
  await act(async () => pending.resolve({script: {hash: () => actor}}));
  expect(transport.read).not.toHaveBeenCalledWith(row.id, actor);
  expect(input()).toHaveValue("");
  expect(prepare).not.toHaveBeenCalled();
});

test("changing a proposal during preparation invalidates the late preview even if its ID is reused", async () => {
  const pending = deferred<CommunityTipPrepared>();
  prepare.mockReturnValueOnce(pending.promise);
  const {change} = mount();
  await startReview();
  await waitFor(() => expect(prepare).toHaveBeenCalledTimes(1));
  change({...row, cell: userCell(userHash("8"))});
  await act(async () => pending.resolve(prepared));
  expect(input()).toHaveValue("");
  expect(screen.queryByRole("button", {name: "Continue to wallet"})).toBeNull();
  expect(transport.sign).not.toHaveBeenCalled();
});

test("the public read scope binds rejection to the actual wallet and detects silent account changes before signing", async () => {
  const publicScope = {...scope, walletLock: scope.protocolCell.cellOutput.lock, lockHash: scope.protocolCell.cellOutput.lock.hash()};
  mount(row, publicScope);
  const sign = await preview();
  expect(prepare).toHaveBeenCalledWith(publicScope, mockSigner, "reject", {row, reason, expectedActor: actor});
  mockSigner!.getRecommendedAddressObj.mockResolvedValue({script: {hash: () => other}});
  fireEvent.click(sign);
  await waitFor(() => expect(transport.read).toHaveBeenCalledWith(row.id, other));
  expect(input()).toHaveValue("");
  expect(transport.sign).not.toHaveBeenCalled();
});

test.each(["replacement", "same connector", "unmount", "proposal"])("an in-flight signature cannot broadcast after %s", async (changeType) => {
  const pending = deferred<CommunityTipReceipt>();
  transport.sign.mockReturnValueOnce(pending.promise);
  const {change, unmount} = mount();
  fireEvent.click(await preview());
  await waitFor(() => expect(transport.sign).toHaveBeenCalledTimes(1));
  const guard = transport.sign.mock.calls[0][2]!;
  expect(guard()).toBe(true);
  if (changeType === "unmount") unmount();
  else if (changeType === "proposal") change({...row, id: userHash("9")});
  else if (changeType === "same connector") {
    mockSigner!.getRecommendedAddressObj.mockResolvedValue({script: {hash: () => other}});
    act(() => mockSigner!.onReplaced.mock.calls[0][0]());
  } else {
    mockSigner = signerFor(other);
    change();
  }
  expect(guard()).toBe(false);
  await act(async () => pending.resolve(signed));
  expect(transport.broadcast).not.toHaveBeenCalled();
  if (changeType !== "unmount") expect(input()).toHaveValue("");
});

test("a receipt appearing after fee review takes precedence over a fresh signature", async () => {
  mount();
  const sign = await preview();
  stored = attempted;
  fireEvent.click(sign);
  expect(await screen.findByRole("button", {name: "Check confirmation"})).toBeEnabled();
  expect(transport.sign).not.toHaveBeenCalled();
  expect(transport.broadcast).not.toHaveBeenCalled();
});

test("checks exact saved bytes and action again after signing before broadcasting", async () => {
  transport.sign.mockImplementationOnce(async () => {
    stored = {...signed, transactionHex: "0x5678"};
    return signed;
  });
  mount();
  fireEvent.click(await preview());
  expect(await screen.findByRole("alert")).toHaveTextContent(/missing or changed/);
  expect(transport.broadcast).not.toHaveBeenCalled();
});

test("an attempted broadcast remains check-only after timeout and is archived only after confirmation", async () => {
  transport.broadcast.mockImplementationOnce(async () => {
    stored = attempted;
    throw new Error("Broadcast timed out");
  });
  const {onClose, onConfirmed} = mount();
  fireEvent.click(await preview());
  expect(await screen.findByRole("alert")).toHaveTextContent("Broadcast timed out");
  expect(screen.queryByRole("button", {name: "Submit saved signature"})).toBeNull();
  expect(screen.queryByRole("button", {name: "Continue to wallet"})).toBeNull();
  expect(transport.broadcast).toHaveBeenCalledWith(mockSigner, row.id, actor, expect.any(Function));
  const guard = transport.broadcast.mock.calls[0][3]!;
  expect(guard()).toBe(false);
  fireEvent.click(button("Check confirmation"));
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/Awaiting six canonical/));
  expect(confirm).toHaveBeenCalledWith(scope, attempted);
  expect(transport.archiveConfirmed).not.toHaveBeenCalled();
  confirm.mockResolvedValueOnce(true);
  fireEvent.click(button("Check confirmation"));
  await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(transport.archiveConfirmed).toHaveBeenCalledWith(scope.client, attempted, expect.any(Function));
  expect(transport.sign).toHaveBeenCalledTimes(1);
  expect(transport.broadcast).toHaveBeenCalledTimes(1);
});

test("a late confirmation cannot archive a signature for the replaced session", async () => {
  const pending = deferred<boolean>();
  confirm.mockReturnValueOnce(pending.promise);
  stored = attempted;
  const {change, onClose, onConfirmed} = mount();
  fireEvent.click(await screen.findByRole("button", {name: "Check confirmation"}));
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
  mockSigner = undefined;
  change();
  await act(async () => pending.resolve(true));
  expect(transport.archiveConfirmed).not.toHaveBeenCalled();
  expect(onConfirmed).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

test("a non-QA network cannot read or submit a saved rejection", async () => {
  stored = signed;
  mount(row, {...scope, network: "mainnet"});
  expect(screen.getByText(/independent QA Testnet/)).toBeVisible();
  expect(transport.read).not.toHaveBeenCalled();
  expect(readCommunityTipCapability).not.toHaveBeenCalled();
  expect(button("Reject proposal")).toBeDisabled();
});

test.each([null, signed])("a missing or rolled-back attempted receipt blocks replacement even on retry (%#)", async (replacement) => {
  stored = attempted;
  mount();
  const check = await screen.findByRole("button", {name: "Check confirmation"});
  stored = replacement;
  fireEvent.click(check);
  expect(await screen.findByRole("alert")).toHaveTextContent(/missing or changed/);
  fireEvent.click(button("Retry recovery"));
  expect(await screen.findByRole("alert")).toHaveTextContent(/missing or changed/);
  expect(screen.queryByRole("button", {name: "Submit saved signature"})).toBeNull();
  expect(screen.queryByRole("button", {name: "Reject proposal"})).toBeNull();
  expect(transport.sign).not.toHaveBeenCalled();
  expect(transport.broadcast).not.toHaveBeenCalled();
  stored = attempted;
  fireEvent.click(button("Retry recovery"));
  expect(await screen.findByRole("button", {name: "Check confirmation"})).toBeEnabled();
});

test("in-flight broadcast loses its guard on disconnect and late notices do not reach the new account", async () => {
  const pending = deferred<CommunityTipReceipt>();
  transport.broadcast.mockReturnValueOnce(pending.promise);
  const {change} = mount();
  fireEvent.click(await preview());
  await waitFor(() => expect(transport.broadcast).toHaveBeenCalledTimes(1));
  const guard = transport.broadcast.mock.calls[0][3]!;
  expect(guard()).toBe(true);
  mockSigner = undefined;
  change();
  expect(guard()).toBe(false);
  await act(async () => pending.resolve(attempted));
  expect(screen.queryByText(/Submitted. Check confirmation/)).toBeNull();
  expect(button("Reject proposal")).toBeDisabled();
});

test("a confirmed receipt that changed to another action while waiting is not archived", async () => {
  stored = attempted;
  confirm.mockImplementationOnce(async () => {
    stored = {...attempted, action: "create"};
    return true;
  });
  const {onClose, onConfirmed} = mount();
  fireEvent.click(await screen.findByRole("button", {name: "Check confirmation"}));
  expect(await screen.findByRole("alert")).toHaveTextContent(/different proposal action/);
  expect(transport.archiveConfirmed).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(onConfirmed).not.toHaveBeenCalled();
});

test("closing the modal invalidates the wallet lookup even before the parent removes it", async () => {
  const pending = deferred<{script: {hash: () => typeof actor}}>();
  mockSigner!.getRecommendedAddressObj.mockReturnValueOnce(pending.promise);
  const {onClose} = mount();
  fireEvent.click(button("Close dialog"));
  expect(onClose).toHaveBeenCalledTimes(1);
  await act(async () => pending.resolve({script: {hash: () => actor}}));
  expect(transport.read).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
});

test("a wallet switch during a signed response without a connector event prevents the handoff to broadcast", async () => {
  transport.sign.mockImplementationOnce(async () => {
    stored = signed;
    mockSigner!.getRecommendedAddressObj.mockResolvedValue({script: {hash: () => other}});
    return signed;
  });
  mount();
  fireEvent.click(await preview());
  await waitFor(() => expect(transport.read).toHaveBeenCalledWith(row.id, other));
  expect(transport.sign).toHaveBeenCalledTimes(1);
  expect(transport.broadcast).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", {name: "Submit saved signature"})).toBeNull();
});
