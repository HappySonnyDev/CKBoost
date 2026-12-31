/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "http://localhost:9014"}
 */
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RevampThemeProvider } from "../theme";
import { HomeOnboarding, QaOnboarding } from "../qa-onboarding";
import type { ccc } from "@ckb-ccc/connector-react";
import { createDisplayNameRecord } from "@/lib/profile/profile-data";
import * as avatars from "@/lib/profile/avatar";
import * as crops from "@/lib/revamp/avatar-crop";
import type { ProfileIdentity } from "@/lib/revamp/profile-model";
import { QA_ACHIEVEMENTS_OWNER as admin, QA_ACHIEVEMENTS_PROTOCOL as protocol } from "@/lib/revamp/qa-achievements-pins";
import { savedOnboarding, saveReceipt } from "@/lib/revamp/onboarding-receipts";
import { qaNameEnabled } from "@/lib/revamp/qa-profile-name-scope";
import * as tx from "@/lib/revamp/qa-onboarding-transactions";

type Plan = tx.QaOnboardingPlan;
const hash = (n: string) => ("0x" + n.repeat(64)) as `0x${string}`;
const member = hash("1");
const other = hash("2");
const mockClient = { addressPrefix: "ckt" };
const wallet = (actor: string) => ({
  client: mockClient,
  getRecommendedAddressObj: async () => ({ script: { hash: () => actor } }),
});
let mockSigner: ReturnType<typeof wallet> | undefined;
const mockInvalidate = jest.fn();
const mockQueries = {invalidateQueries: mockInvalidate, setQueryData: jest.fn()};
const mockReadIdentity = jest.fn();

jest.mock("@/lib/profile/avatar", () => ({ __esModule:true, ...jest.requireActual("@/lib/profile/avatar") }));
jest.mock("@/lib/revamp/avatar-crop", () => ({ __esModule:true, ...jest.requireActual("@/lib/revamp/avatar-crop") }));
jest.mock("@ckb-ccc/connector-react", () => ({ ccc: { ...jest.requireActual("@ckb-ccc/core"), useSigner: () => mockSigner } }));
jest.mock("@tanstack/react-query", () => ({ useQueryClient: () => mockQueries }));
jest.mock("@/lib/revamp/profile-model", () => ({
  makeProfileReadScope: () => ({}),
  readProfileIdentity: () => mockReadIdentity(),
  withProfileDeadline: (read: (signal: AbortSignal) => Promise<void>, signal: AbortSignal) => read(signal),
}));
jest.mock("@/lib/revamp/qa-profile-name-scope", () => ({ qaNameEnabled: jest.fn() }));
jest.mock("@/lib/revamp/qa-onboarding-transactions", () => ({
  prepareQaOnboarding: jest.fn(),
  restoreQaOnboarding: jest.fn(),
  signQaOnboarding: jest.fn(),
  cosignQaOnboarding: jest.fn(),
  submitQaOnboarding: jest.fn(),
  confirmQaOnboarding: jest.fn(),
}));
const prepare = jest.mocked(tx.prepareQaOnboarding);
const verify = jest.mocked(tx.restoreQaOnboarding);
const sign = jest.mocked(tx.signQaOnboarding);
const cosign = jest.mocked(tx.cosignQaOnboarding);
const submit = jest.mocked(tx.submitQaOnboarding);
const confirm = jest.mocked(tx.confirmQaOnboarding);
const address = (actor: string) => (actor === member ? "ckt1member" : actor === admin ? "ckt1admin" : "ckt1other");
function identity(actor: string, complete = false): ProfileIdentity {
  return {
    lockHash: actor,
    address: address(actor),
    userTypeId: null,
    lastActiveAt: null,
    displayName: complete ? "Old name" : null,
    verifiedTelegram: false,
    avatar: complete ? "ari" : null,
    userCell: null,
    user: complete ? ({ profile_data: [createDisplayNameRecord("Old name", "ari")] } as ProfileIdentity["user"]) : null,
  };
}
function preview(actor: Plan["lockHash"]): Plan {
  return {
    mode: "create",
    lockHash: actor,
    address: address(actor),
    avatar: "kai",
    name: "Yuqi",
    previousName: null,
    requiresAdmin: actor !== admin,
    transactionHash: hash("3"),
    transactionHex: "0xaa",
    adminRefundShannons: actor === admin ? "0" : "15400000000",
    storageShannons: "11000000000",
    feeShannons: "2758",
    phase: "preview",
  };
}
const signed = (p: Plan): Plan => ({
  ...p,
  phase: p.requiresAdmin && p.phase === "preview" ? "owner-signed" : "signed",
  transactionHex: p.phase === "preview" ? "0xbb" : "0xcc",
});
const attempted = (p: Plan): Plan => ({ ...p, phase: "broadcast-attempted" });
const click = async (name: string) => {
  const button = await screen.findByRole("button", { name });
  await act(async () => {
    fireEvent.click(button);
  });
};
const button = (name: string) => screen.queryByRole("button", { name });
const dismiss = jest.fn();
function page(actor: Plan["lockHash"], mode: "profile" | "home" | "edit" | "avatar" = "edit", complete = false) {
  mockSigner = wallet(actor);
  return (
    <RevampThemeProvider>
      <QaOnboarding
        key={actor}
        identity={identity(actor, complete)}
        home={mode === "home"}
        editing={mode === "edit" || mode === "avatar"}
        avatarOnly={mode === "avatar"}
        dismiss={dismiss}
      />
    </RevampThemeProvider>
  );
}
async function requestReview() {
  const box = await screen.findByRole("textbox", { name: "Display name" });
  fireEvent.change(box, { target: { value: "  Yuqi  " } });
  await click("Continue to wallet");
}
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  jest.resetAllMocks();
  jest.mocked(qaNameEnabled).mockReturnValue(true);
  verify.mockResolvedValue(undefined);
  prepare.mockImplementation(async (signer, name, avatar, guard) => {
    expect(guard()).toBe(true);
    const actor = (await signer.getRecommendedAddressObj()).script.hash();
    return { ...preview(actor), name, avatar };
  });
  sign.mockImplementation(async (_signer, p, guard) => {
    expect(guard()).toBe(true);
    return signed(p);
  });
  cosign.mockImplementation(async (_signer, p, guard) => {
    expect(guard()).toBe(true);
    expect(p.phase).toBe("owner-signed");
    expect(savedOnboarding(p.lockHash, localStorage)).toEqual(p);
    return signed(p);
  });
  submit.mockImplementation(async (_signer, p, guard, save) => {
    expect(guard()).toBe(true);
    expect(p.phase).toBe("signed");
    const result = attempted(p);
    save(result);
    return result;
  });
  confirm.mockResolvedValue({ status: "confirmed", message: "Verified on Testnet." });
});

it("always reads onboarding from the chain and seeds display data only for the current wallet", async () => {
  const cell = {cellOutput:{type:{hash:() => protocol}}, outPoint:{txHash:hash("7"), index:0n}} as unknown as ccc.Cell;
  const home = <RevampThemeProvider><HomeOnboarding actor={member} protocol={cell}/></RevampThemeProvider>;
  mockSigner = wallet(member);
  const own = identity(member, true);
  mockReadIdentity.mockResolvedValueOnce(own).mockResolvedValueOnce(identity(other, true));
  const first = render(home);
  await waitFor(() => expect(mockQueries.setQueryData).toHaveBeenCalledWith(
    ["revamp-profile", "wallet", "ckt", protocol, member, hash("7"), "0", expect.any(Number), expect.any(Number), "identity"], own,
  ));
  first.unmount();
  render(home);
  await waitFor(() => expect(mockReadIdentity).toHaveBeenCalledTimes(2));
  expect(mockQueries.setQueryData).toHaveBeenCalledTimes(1);
  expect(sign).not.toHaveBeenCalled();
});
afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it("limits the automatic welcome to missing details, remembers dismissal per wallet and lets My profile reopen it", async () => {
  const view = render(page(member, "home", true));
  expect(screen.queryByRole("dialog")).toBeNull();
  view.rerender(page(member, "home"));
  await click("Close modal");
  expect(dismiss).toHaveBeenCalledTimes(1);
  view.unmount();
  const next = render(page(member, "home"));
  expect(screen.queryByRole("dialog")).toBeNull();
  next.rerender(page(other, "home"));
  expect(await screen.findByRole("dialog")).toBeVisible();
  next.rerender(page(member, "edit", true));
  expect(await screen.findByRole("textbox")).toHaveValue("Old name");
  expect(button("Ari")).toHaveAttribute("aria-pressed", "true");
  expect(button("Continue to wallet")).toBeDisabled();
  await click("Ren");
  expect(button("Continue to wallet")).toBeEnabled();
  expect(prepare).not.toHaveBeenCalled();
});
it("reviews an avatar change without editing the existing profile name", async () => {
  render(page(member,"avatar",true));
  expect(await screen.findByRole("dialog",{name:"Edit avatar"})).toBeVisible();
  expect(screen.queryByRole("textbox")).toBeNull();
  await click("Ren");
  await click("Continue to wallet");
  expect(prepare).toHaveBeenCalledWith(mockSigner,"Old name","ren",expect.any(Function));
  expect(sign).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

it("never opens the QA editor outside its host scope", () => {
  jest.mocked(qaNameEnabled).mockReturnValue(false);
  render(page(member));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(prepare).not.toHaveBeenCalled();
});
it("keeps the name and avatar after a wallet rejection, without a receipt or a broadcast", async () => {
  sign.mockRejectedValueOnce({ code: 4001 });
  render(page(member));
  await click("Sam");
  await requestReview();
  expect(prepare).toHaveBeenCalledWith(mockSigner, "Yuqi", "sam", expect.any(Function));
  expect(await screen.findByText("ckt1member")).toBeVisible();
  expect(screen.getByText(/110 tCKB additional storage/)).toHaveTextContent("0.00002758 tCKB network fee");
  expect(sign).not.toHaveBeenCalled();
  await click("Sign profile");
  expect(await screen.findByRole("alert")).toHaveTextContent(/cancelled the wallet request/);
  expect(savedOnboarding(member, localStorage)).toBeUndefined();
  expect(submit).not.toHaveBeenCalled();
  await click("Back");
  expect(screen.getByRole("textbox")).toHaveValue("  Yuqi  ");
  expect(screen.getByRole("textbox")).toHaveFocus();
  expect(button("Sam")).toHaveAttribute("aria-pressed", "true");
});
it("blocks invalid display characters before preparing a transaction and clears the hint on correction", async () => {
  render(page(member));
  const field = await screen.findByRole("textbox");
  for (const control of ["\u009f", "\u202e", "\u2067", "\u0001"]) {
    fireEvent.change(field, {target:{value:"Yu"+control+"qi"}});
    expect(field).toHaveAttribute("aria-invalid","true");
    expect(field).toHaveAccessibleDescription(/control|formatting/i);
    expect(button("Continue to wallet")).toBeDisabled();
    fireEvent.submit(field.closest("form")!);
    expect(prepare).not.toHaveBeenCalled();
  }
  fireEvent.change(field,{target:{value:"  雨琪 Yuqi  "}});
  expect(field).not.toHaveAttribute("aria-invalid","true");
  expect(button("Continue to wallet")).toBeEnabled();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("keeps the original and the crop in the current draft across re-edit, cancel and wallet rejection", async () => {
  const file = new File(["test"], "sample.jpg", {type:"image/jpeg"});
  const id = "sha256:" + "1".repeat(64);
  const bytes = Uint8Array.of(255,216,255,217);
  const decode = jest.spyOn(crops,"decodeAvatar").mockImplementation(async () =>
    ({width:480,height:480,close:jest.fn()} as unknown as ImageBitmap));
  const draw = jest.spyOn(crops,"drawAvatar").mockImplementation(()=>{});
  jest.spyOn(crops,"exportAvatar").mockReturnValue("data:image/jpeg;base64,/9j/2Q==");
  jest.spyOn(avatars,"identifyCrop").mockResolvedValue({avatar:id,bytes});
  const before = global.fetch;
  const timeout = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");
  if (!timeout) Object.defineProperty(AbortSignal, "timeout", {
    configurable: true, value: () => new AbortController().signal,
  });
  const rect = jest.spyOn(HTMLElement.prototype,"getBoundingClientRect").mockReturnValue({width:272} as DOMRect);
  const put = jest.fn().mockResolvedValue({ok:true});
  global.fetch = put;
  try {
    render(page(member));
    const field = await screen.findByRole("textbox");
    fireEvent.change(field,{target:{value:"Yuqi"}});
    const choose = async () => {
      fireEvent.change(screen.getByLabelText("Choose a photo"),{target:{files:[file]}});
      await waitFor(()=>expect(button("Use avatar")).toBeEnabled());
    };
    await choose();
    await click("Cancel");
    expect(button("Upload image")).toHaveFocus();
    await choose();
    fireEvent.change(screen.getByRole("slider"), {target:{value:"147"}});
    fireEvent.keyDown(screen.getByRole("group"),{key:"ArrowRight"});
    const {x,y,size} = draw.mock.calls.at(-1)![1];
    await click("Use avatar");
    expect(button("Uploaded photo")).toHaveFocus();
    await click("Uploaded photo");
    await waitFor(()=>expect(screen.getByRole("slider")).toBeEnabled());
    expect(screen.getByRole("slider")).toHaveValue("147");
    expect(draw.mock.calls.at(-1)![1]).toMatchObject({x,y,size});
    fireEvent.change(screen.getByRole("slider"),{target:{value:"160"}});
    await click("Cancel");
    expect(button("Uploaded photo")).toHaveFocus();
    await click("Sam");
    await click("Uploaded photo");
    expect(button("Uploaded photo")).toHaveAttribute("aria-pressed","true");
    expect(screen.queryByRole("slider")).toBeNull();
    await choose();
    await click("Close modal");
    expect(button("Change photo")).toHaveFocus();
    expect(put).not.toHaveBeenCalled();
    await click("Continue to wallet");
    expect(prepare).toHaveBeenCalledWith(mockSigner,"Yuqi",id,expect.any(Function));
    expect(put).not.toHaveBeenCalled();
    expect(screen.getByText(/before the wallet opens/i)).toBeVisible();
    let expire!: (reason: Error) => void;
    put.mockImplementationOnce(() => new Promise((_resolve, reject) => { expire = reject; }));
    await click("Sign profile");
    expect(screen.getByRole("status")).toHaveTextContent(/saving the cropped photo/i);
    expect(button("Sign profile")).toBeNull();
    await act(async () => expire(new DOMException("signal timed out", "TimeoutError")));
    expect(await screen.findByRole("alert")).toHaveTextContent(/photo.*timed out.*no signature/i);
    expect(screen.getByRole("status")).toHaveTextContent("Profile update stopped.");
    expect(put).toHaveBeenCalledTimes(1);
    expect(sign).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(savedOnboarding(member,localStorage)).toBeUndefined();
    expect(button("Sign profile")).toBeEnabled();
    put.mockClear();
    sign.mockRejectedValueOnce({code:4001});
    await click("Sign profile");
    expect(await screen.findByRole("alert")).toHaveTextContent(/cancelled the wallet request/);
    expect(put).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledWith(avatars.avatarUrl(id),expect.objectContaining({method:"PUT",body:bytes}));
    expect(submit).not.toHaveBeenCalled();
    expect(savedOnboarding(member,localStorage)).toBeUndefined();
    await click("Back");
    expect(screen.getByRole("textbox")).toHaveFocus();
    expect(screen.getByRole("textbox")).toHaveValue("Yuqi");
    expect(button("Uploaded photo")).toHaveAttribute("aria-pressed","true");
    await click("Uploaded photo");
    await waitFor(()=>expect(screen.getByRole("slider")).toHaveValue("147"));
    expect(decode).toHaveBeenLastCalledWith(file);
  } finally {
    global.fetch = before;
    if (!timeout) Reflect.deleteProperty(AbortSignal, "timeout");
    rect.mockRestore();
    jest.restoreAllMocks();
  }
});

it("hands off the member-signed receipt to Account 1 only after independent verification and never shows the admin a personal toast", async () => {
  const view = render(page(member));
  await requestReview();
  await click("Sign profile");
  const owner = signed(preview(member));
  expect(savedOnboarding(member, localStorage)).toEqual(owner);
  expect(await screen.findByText(/Switch to QA Account 1/)).toBeVisible();
  expect(button("Sign and submit")).toBeNull();
  expect(submit).not.toHaveBeenCalled();
  view.rerender(page(other, "profile"));
  expect(screen.queryByRole("dialog")).toBeNull();
  let resolve!: () => void;
  verify.mockReturnValueOnce(
    new Promise((r) => {
      resolve = () => r(undefined);
    })
  );
  view.rerender(page(admin, "profile"));
  await waitFor(() => expect(verify).toHaveBeenCalledWith(mockClient, owner));
  expect(button("Sign and submit")).toBeNull();
  await act(async () => resolve());
  expect(await screen.findByText(/reviewing another member/)).toBeVisible();
  expect(screen.getByText("ckt1member")).toBeVisible();
  await click("Sign and submit");
  expect(sign).toHaveBeenLastCalledWith(mockSigner, owner, expect.any(Function), expect.any(Function));
  expect(submit).toHaveBeenCalledTimes(1);
  expect(savedOnboarding(member, localStorage)).toEqual(attempted(signed(owner)));
  await click("Check confirmation");
  expect(await screen.findByRole("status")).toHaveTextContent(/member.*profile update has been confirmed/);
  expect(savedOnboarding(member, localStorage)).toBeUndefined();
  expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["revamp-profile"] });
  const {predicate} = mockInvalidate.mock.calls[1][0];
  const matches = (root: string, ...parts: string[]) => predicate({queryKey: [root, "testnet", protocol, ...parts]});
  expect(matches("public-contributor", member, "tx", "identity")).toBe(true);
  expect(matches("public-contributor", admin, "tx", "identity")).toBe(false);
  expect(matches("revamp-public-tipping", "tx", "people")).toBe(true);
  expect(matches("revamp-public-leaderboard", "tx", "0", "history")).toBe(true);
  expect(matches("revamp-public-leaderboard", "tx", "0", "mints")).toBe(true);
  expect(matches("revamp-public-leaderboard", "tx", "0", "settlement")).toBe(false);
  expect(predicate({queryKey: ["revamp-admin-users", "session", protocol, admin, "records"]})).toBe(true);
  expect(predicate({queryKey: ["revamp-admin-users", "session", other, admin, "records"]})).toBe(false);
  expect(predicate({queryKey: ["revamp-admin-users", "session", protocol, admin, "manual"]})).toBe(false);
  expect(predicate({queryKey: ["revamp-public-tipping", "mainnet", protocol, "tx", "people"]})).toBe(false);
  expect(predicate({queryKey: ["revamp-public-tipping", "testnet", other, "tx", "people"]})).toBe(false);
  expect(sign).toHaveBeenCalledTimes(2);
});
it("discovers a late member signature after switching to Account 1 without prompting the administrator automatically", async () => {
  let finish!: (p: Plan) => void;
  sign.mockReturnValueOnce(new Promise(resolve => {finish = resolve;}));
  const view = render(page(member));
  await requestReview();
  await click("Sign profile");
  view.rerender(page(admin, "profile"));
  expect(screen.queryByRole("dialog")).toBeNull();
  const owner = signed(preview(member));
  await act(async () => finish(owner));
  expect(await screen.findByText(/reviewing another member/)).toBeVisible();
  expect(verify).toHaveBeenCalledWith(mockClient, owner);
  expect(sign).toHaveBeenCalledTimes(1);
  expect(submit).not.toHaveBeenCalled();
});
it("disables another approval while signing and saves a late signature for the old wallet only", async () => {
  let finish!: (p: Plan) => void;
  sign.mockReturnValueOnce(
    new Promise((r) => {
      finish = r;
    })
  );
  const view = render(page(admin));
  await requestReview();
  await click("Sign and submit");
  expect(button("Sign and submit")).toBeNull();
  const guard = sign.mock.calls[0][2];
  expect(guard()).toBe(true);
  view.rerender(page(other, "profile"));
  expect(guard()).toBe(false);
  await act(async () => finish(signed(preview(admin))));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(savedOnboarding(other, localStorage)).toBeUndefined();
  expect(savedOnboarding(admin, localStorage)).toEqual(signed(preview(admin)));
  expect(submit).not.toHaveBeenCalled();
  view.rerender(page(admin, "profile"));
  expect(await screen.findByRole("button", { name: "Submit signed profile" })).toBeVisible();
  await click("Submit signed profile");
  expect(sign).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledTimes(1);
});
it("keeps a fully signed receipt across a failed dry run and reload, then checks an ambiguous broadcast without submitting twice", async () => {
  submit.mockRejectedValueOnce(new Error("Dry run failed."));
  const view = render(page(admin));
  await requestReview();
  await click("Sign and submit");
  expect(await screen.findByRole("alert")).toHaveTextContent("Dry run failed.");
  expect(savedOnboarding(admin, localStorage)?.phase).toBe("signed");
  view.unmount();
  submit.mockImplementationOnce(async (_s, p, _g, save) => {
    save(attempted(p));
    throw Error("Connection lost.");
  });
  const resumed = render(page(admin, "profile"));
  await click("Submit signed profile");
  expect(await screen.findByRole("alert")).toHaveTextContent("Connection lost.");
  expect(savedOnboarding(admin, localStorage)?.phase).toBe("broadcast-attempted");
  resumed.unmount();
  render(page(admin, "profile"));
  confirm.mockResolvedValueOnce({ status: "pending", message: "Waiting for the profile index." });
  await click("Check confirmation");
  expect(await screen.findByRole("status")).toHaveTextContent("Waiting for the profile index.");
  expect(mockInvalidate).not.toHaveBeenCalled();
  expect(savedOnboarding(admin, localStorage)?.phase).toBe("broadcast-attempted");
  await click("Check confirmation");
  expect(await screen.findByRole("status")).toHaveTextContent("Your display name and avatar have been saved.");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(mockInvalidate).toHaveBeenCalledTimes(2);
  expect(sign).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledTimes(2);
  expect(savedOnboarding(admin, localStorage)).toBeUndefined();
});
it("keeps a rejected broadcast checkable and never offers re-signing", async () => {
  saveReceipt(preview(admin), attempted(signed(preview(admin))), localStorage);
  confirm.mockResolvedValueOnce({ status: "rejected", message: "The node rejected this profile." });
  render(page(admin, "profile"));
  await click("Check confirmation");
  expect(await screen.findByRole("alert")).toHaveTextContent("The node rejected this profile.");
  expect(button("Sign and submit")).toBeNull();
  expect(button("Check confirmation")).toBeEnabled();
  expect(sign).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
  expect(savedOnboarding(admin, localStorage)?.phase).toBe("broadcast-attempted");
});
it("blocks malformed signed data until verification succeeds and rejects a competing tab's newer receipt before signing", async () => {
  const owner = signed(preview(member));
  saveReceipt(preview(member), owner, localStorage);
  verify.mockRejectedValueOnce(new Error("Invalid profile signature."));
  render(page(admin, "profile"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Invalid profile signature.");
  expect(button("Sign and submit")).toBeNull();
  await click("Retry verification");
  await screen.findByRole("button", { name: "Sign and submit" });
  saveReceipt(owner, signed(owner), localStorage);
  await click("Sign and submit");
  expect(await screen.findByRole("alert")).toHaveTextContent(/another tab/i);
  expect(sign).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

it("confirms another member's new profile without announcing a change to the administrator", async () => {
  const plan = preview(member);
  const owner = signed(plan);
  const full = signed(owner);
  saveReceipt(plan, owner, localStorage);
  saveReceipt(owner, full, localStorage);
  saveReceipt(full, attempted(full), localStorage);
  render(<><main id="revamp-main" tabIndex={-1} />{page(admin, "profile", true)}</>);
  await click("Check confirmation");
  expect(await screen.findByRole("status")).toHaveTextContent("The member’s profile update has been confirmed.");
  await waitFor(() => expect(screen.getByRole("main")).toHaveFocus());
  expect(screen.queryByText(/your display name and avatar have been saved/i)).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(savedOnboarding(admin, localStorage)).toBeUndefined();
  expect(savedOnboarding(member, localStorage)).toBeUndefined();
  expect(sign).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

it("only displays the success toast after confirmation, then removes it without reopening or signing", async () => {
  const full = signed(preview(admin));
  saveReceipt(preview(admin), full, localStorage);
  saveReceipt(full, attempted(full), localStorage);
  render(page(admin, "profile"));
  const check = await screen.findByRole("button", { name: "Check confirmation" });
  expect(screen.queryByText(/avatar have been saved/)).toBeNull();
  jest.useFakeTimers();
  await act(async () => {
    fireEvent.click(check);
  });
  expect(screen.getByRole("status")).toHaveTextContent("Your display name and avatar have been saved.");
  act(() => {
    jest.advanceTimersByTime(4500);
  });
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(sign).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

it("never restores another wallet's verification result after an account switch", async () => {
  saveReceipt(preview(member), signed(preview(member)), localStorage);
  let resolve!: () => void;
  verify.mockReturnValueOnce(
    new Promise((r) => {
      resolve = () => r(undefined);
    })
  );
  const view = render(page(admin, "profile"));
  await waitFor(() => expect(verify).toHaveBeenCalledTimes(1));
  view.rerender(page(other, "profile"));
  await act(async () => resolve());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("ckt1member")).toBeNull();
  expect(sign).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

it("rechecks a proven conflict, archives the original receipt and restores the member's draft without signing", async () => {
  const owner = signed(preview(member));
  saveReceipt(preview(member), owner, localStorage);
  verify.mockResolvedValue({conflict:hash("7"), role:"QA administrator input"});
  render(page(member, "profile", true));
  await click("Archive and edit");
  expect(verify).toHaveBeenCalledTimes(2);
  expect(savedOnboarding(member, localStorage)).toBeUndefined();
  expect(localStorage.length).toBe(1);
  expect(JSON.parse(localStorage.getItem(localStorage.key(0)!)!)).toEqual({plan:owner, conflict:hash("7")});
  expect(await screen.findByRole("textbox", {name:"Display name"})).toHaveValue("Yuqi");
  expect(button("Continue to wallet")).toBeEnabled();
  expect(prepare).not.toHaveBeenCalled();
  expect(sign).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

it("keeps the original if a conflict cannot be independently reproduced", async () => {
  const owner = signed(preview(member));
  saveReceipt(preview(member), owner, localStorage);
  verify.mockResolvedValueOnce({conflict:hash("7"), role:"QA administrator input"});
  render(page(admin, "profile"));
  await click("Archive receipt");
  expect(await screen.findByRole("alert")).toHaveTextContent(/status changed/i);
  expect(savedOnboarding(member,localStorage)).toEqual(owner);
  expect(sign).not.toHaveBeenCalled();
});

it("shows a verified external submission as ready to check instead of inviting another signature", async () => {
  const owner = signed(preview(member));
  saveReceipt(preview(member), owner, localStorage);
  render(page(member, "profile"));
  const submitted = attempted(signed(owner));
  await screen.findByRole("button", {name:"Check status"});
  verify.mockResolvedValueOnce({submitted});
  await click("Check status");
  expect(await screen.findByRole("button", {name:"Check confirmation"})).toBeEnabled();
  expect(savedOnboarding(member,localStorage)).toEqual(submitted);
  expect(submit).not.toHaveBeenCalled();
  expect(sign).not.toHaveBeenCalled();
});

describe("hosted QA profile service", () => {
  beforeEach(() => {
    jest.replaceProperty(process, "env", {...process.env, NEXT_PUBLIC_QA_PROFILE_AUTO: "1"});
  });

  it("uses the campaign dock through review, wallet, co-signing and CKB without reopening the modal", async () => {
    let release!: () => void;
    sign.mockImplementationOnce(async (_signer, p, _guard, onRequest) => {
      onRequest?.();
      await new Promise<void>(resolve => {release = resolve;});
      return signed(p);
    });
    render(page(member));
    await requestReview();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Waiting")).toBeVisible();
    expect(screen.getByText(/additional storage/)).toBeVisible();
    expect(sign).not.toHaveBeenCalled();
    await click("Sign and submit");
    const progress = () => screen.getByRole("progressbar");
    expect(progress()).toHaveAttribute("aria-valuenow", "1");
    expect(screen.getByText("Sign in your wallet").closest("li")).toHaveAttribute("aria-current", "step");
    await click("Minimize signing progress");
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("wallet");
    await act(async () => release());
    expect(progress()).toHaveAttribute("aria-valuenow", "3");
    await click("Expand signing progress");
    expect(screen.getByText("Confirm on CKB").closest("li")).toHaveAttribute("aria-current", "step");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Review profile")).toBeNull();
    expect(screen.getByText(hash("3"))).toBeVisible();
    await click("Check confirmation");
    expect(progress()).toHaveAttribute("aria-valuenow", "4");
    expect(sign).toHaveBeenCalledTimes(1);
    expect(cosign).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("polls only an attempted broadcast, even when minimized, and stops on confirmation", async () => {
    const full = signed(signed(preview(member)));
    saveReceipt(preview(member), attempted(full), localStorage);
    render(page(member,"profile"));
    await screen.findByRole("button", {name:"Check confirmation"});
    jest.useFakeTimers();
    confirm.mockResolvedValueOnce({status:"pending",message:"2 of 6 confirmations on CKB."});
    await act(async () => fireEvent.click(screen.getByRole("button", {name:"Check confirmation"})));
    expect(screen.getByRole("status")).toHaveTextContent("2 of 6");
    fireEvent.click(screen.getByRole("button", {name:"Minimize signing progress"}));
    await act(async () => {await jest.advanceTimersByTimeAsync(10_000);});
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow","4");
    await act(async () => {await jest.advanceTimersByTimeAsync(20_000);});
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(sign).not.toHaveBeenCalled();
    expect(cosign).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it("uses one member wallet signature and submits only after persisting both signatures", async () => {
    render(page(member));
    await requestReview();
    expect(screen.queryByText(/QA Account 1|administrator|receipt/i)).toBeNull();
    expect(cosign).not.toHaveBeenCalled();
    submit.mockImplementationOnce(async (_signer, p, guard, save) => {
      expect(guard()).toBe(true);
      expect(p).toEqual(signed(signed(preview(member))));
      expect(savedOnboarding(member, localStorage)).toEqual(p);
      save(attempted(p));
      return attempted(p);
    });
    await click("Sign and submit");
    expect(sign).toHaveBeenCalledTimes(1);
    expect(cosign).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(savedOnboarding(member, localStorage)?.phase).toBe("broadcast-attempted");
    await click("Check confirmation");
    expect(await screen.findByRole("status")).toHaveTextContent(/your display name and avatar have been saved/i);
    expect(savedOnboarding(member, localStorage)).toBeUndefined();
  });

  it("retains the member signature on a service failure and retries only on request, even after reload", async () => {
    cosign.mockRejectedValueOnce(Error("Profile verification timed out."));
    const view = render(page(member));
    await requestReview();
    await click("Sign and submit");
    expect(await screen.findByRole("alert")).toHaveTextContent("Profile verification timed out.");
    expect(screen.getByText(/without signing again/i)).toBeVisible();
    expect(savedOnboarding(member, localStorage)).toEqual(signed(preview(member)));
    view.unmount();
    const next = render(page(admin, "profile", true));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(verify).not.toHaveBeenCalled();
    next.rerender(page(member, "profile"));
    await screen.findByRole("button", {name:"Verify and submit"});
    expect(cosign).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
    await click("Verify and submit");
    expect(cosign).toHaveBeenCalledTimes(2);
    expect(sign).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(button("Check confirmation")).toBeEnabled();
  });

  it("never submits for a different account if the service responds after a switch", async () => {
    let finish!: (p: Plan) => void;
    cosign.mockReturnValueOnce(new Promise(resolve => {finish = resolve;}));
    const view = render(page(member));
    await requestReview();
    await click("Sign and submit");
    expect(button("Verify and submit")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("co-signing");
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "2");
    expect(cosign.mock.calls[0][2]()).toBe(true);
    view.rerender(page(admin, "profile"));
    expect(cosign.mock.calls[0][2]()).toBe(false);
    await act(async () => finish(signed(signed(preview(member)))));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(savedOnboarding(admin, localStorage)).toBeUndefined();
    expect(submit).not.toHaveBeenCalled();
    view.rerender(page(member, "profile"));
    await click("Submit signed profile");
    expect(submit).toHaveBeenCalledTimes(1);
    expect(sign).toHaveBeenCalledTimes(1);
    expect(cosign).toHaveBeenCalledTimes(1);
  });

  it("keeps a legacy receipt until the protocol conflict can be verified", async () => {
    const owner = signed(preview(member));
    saveReceipt(preview(member), owner, localStorage);
    verify.mockRejectedValueOnce(new Error("Legacy profile receipt."));
    render(page(member, "profile"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Legacy profile receipt.");
    expect(savedOnboarding(member, localStorage)).toEqual(owner);
    expect(button("Verify and submit")).toBeNull();
    verify.mockResolvedValue({conflict:hash("7"), role:"QA protocol reference"});
    await click("Retry verification");
    await click("Archive and edit");
    expect(await screen.findByRole("textbox")).toHaveValue("Yuqi");
    expect(sign).not.toHaveBeenCalled();
    expect(cosign).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it("skips the service for a self-authorized administrator", async () => {
    render(page(admin));
    await requestReview();
    await click("Sign and submit");
    expect(sign).toHaveBeenCalledTimes(1);
    expect(cosign).not.toHaveBeenCalled();
    expect(submit).toHaveBeenCalledTimes(1);
  });
});
