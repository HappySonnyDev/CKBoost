import "@testing-library/jest-dom";
import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { AwardEditor, WinnerPicker } from "../reward-conclusion-awards";
import { RevampThemeProvider } from "../theme";
import {
  newQuestWinners,
  summarizeWinners,
  type CampaignAsset,
  type CampaignQuest,
  type CampaignSummary,
  type CampaignWinners,
} from "@/lib/revamp/campaign-conclusion";

const quest: CampaignQuest = {
  id: 1,
  title: "Mixed awards",
  candidates: [
    { name: "Fiber Builder", user: "0x11", address: "ckt1wallet03aaaaaa" },
    { name: "Jade Lin", user: "0x22", address: "ckt1wallet03bbbbbb" },
  ],
  funded: 200_000_000n,
  fundedByAsset: { points: 1n, native: 200_000_000n, token: 0n },
};
const full = { ...quest, fundedByAsset: { points: 800n, native: 30_000_000_000n, token: 10n } };

function Editor({ quests = [quest], asset = "native" }: { quests?: CampaignQuest[]; asset?: CampaignAsset }) {
  const [choices, set] = useState(() => quests.map(() => newQuestWinners(asset)));
  const [step, go] = useState(1);
  const update = (index: number, choice: CampaignWinners) => set(choices.map((c, i) => i === index ? choice : c));
  const common = { quests, choices, asset, update };
  let summary: CampaignSummary | null = null;
  let error;
  try {
    summary = summarizeWinners(quests, choices, asset);
  } catch (e) {
    error = (e as Error).message;
  }
  return (
    <RevampThemeProvider>
      {step === 1 ? <WinnerPicker {...common} /> : <AwardEditor {...common} summary={summary} review={step === 3} />}
      {step === 2 && error && <p role="alert">{error}</p>}
      {step !== 1 && <button onClick={() => go(step - 1)}>Back</button>}
      {step === 1 && <button onClick={() => go(2)}>Continue</button>}
      {step === 2 && <button disabled={!summary} onClick={() => go(3)}>Review rewards</button>}
    </RevampThemeProvider>
  );
}

beforeAll(() => {
  Object.assign(window, {
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  });
  Element.prototype.scrollIntoView = jest.fn();
});

const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(button(name));
const input = (name: string) => screen.getByLabelText("Quest 1 " + name);
const fill = (name: string, value: string) => fireEvent.change(input(name), { target: { value } });
function selectBoth() {
  fireEvent.click(screen.getByRole("checkbox", { name: /Fiber Builder/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /Jade Lin/ }));
  expect(screen.getByText("2 selected")).toBeVisible();
  click("Continue");
}
async function choose(field: string, name: string | RegExp) {
  fireEvent.keyDown(input(field), { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name }));
}

test("ranks two approved winners, swaps by place and preserves the exact 1 Point + 2 tCKB split", async () => {
  render(<Editor />);
  selectBoth();
  expect(screen.getByText(/Available for this quest · 1 Point · 2 CKB \(Testnet\)/)).toBeVisible();
  fireEvent.click(screen.getByLabelText("Awards by placement"));
  fill("1st place bonus points", "1");
  fill("1st place amount", "1");
  fill("2nd place amount", "1.00000001");
  expect(button("Review rewards")).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent("funded balance for tCKB");
  fill("2nd place amount", "1");
  fill("2nd place bonus points", "1");
  expect(screen.getByRole("alert")).toHaveTextContent("funded balance for Points");
  fill("2nd place bonus points", "0");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText("1 Point")).toBeVisible();
  expect(screen.getByText("2 CKB (Testnet)")).toBeVisible();
  await choose("1st place", /Jade Lin/);
  click("Review rewards");
  const rows = screen.getAllByRole("row");
  expect(within(rows[1]).getByText(/1\. Jade Lin/)).toBeVisible();
  expect(within(rows[2]).getByText(/2\. Fiber Builder/)).toBeVisible();
  expect(within(rows[1]).getAllByRole("cell").slice(1).map((cell) => cell.textContent)).toEqual(["1", "1"]);
  expect(within(rows[2]).getAllByRole("cell").slice(1).map((cell) => cell.textContent)).toEqual(["0", "1"]);
  click("Back");
  expect(input("1st place bonus points")).toHaveValue("1");
  expect(input("2nd place bonus points")).toHaveValue("0");
  click("Back");
  expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(2);
  click("Continue");
  expect(input("1st place")).toHaveTextContent("Jade Lin");
});

test("supports the two-winner Figma total and separates QAUDT and an organizer declaration", () => {
  render(<Editor quests={[full]} />);
  selectBoth();
  fill("bonus points", "400");
  fill("amount", "150");
  click("Review rewards");
  expect(screen.getByText("800 Points")).toBeVisible();
  expect(screen.getByText("300 CKB (Testnet)")).toBeVisible();
  expect(screen.queryByText(/Mainnet/)).toBeNull();
  click("Back");
  click("Quest 1 add token award");
  expect(input("second reward asset")).toHaveTextContent("QAUDT");
  fill("second amount", "5.5");
  expect(screen.getByRole("alert")).toHaveTextContent("whole number");
  fill("second amount", "6");
  expect(screen.getByRole("alert")).toHaveTextContent("funded balance for QAUDT");
  fill("second amount", "5");
  click("Quest 1 add organizer-paid CKB");
  expect(button("Review rewards")).toBeDisabled();
  fill("organizer-paid CKB", "0.00000001");
  click("Review rewards");
  expect(screen.getByText("10 QAUDT")).toBeVisible();
  expect(screen.getByText("0.00000002 CKB (Mainnet)")).toBeVisible();
  expect(screen.getByText(/Only the declaration/)).toBeVisible();
  expect(screen.getByText("300 CKB (Testnet)")).toBeVisible();
  expect(within(screen.getByRole("table")).getAllByRole("columnheader").slice(0, 5).map(c => c.textContent?.trim()))
    .toEqual(["Winner", "Bonus points", "Testnet CKB", "QAUDT", "CKB (Mainnet)"]);
  click("Back");
  click("Quest 1 remove organizer-paid CKB");
  click("Quest 1 remove token");
  expect(input("amount")).toHaveValue("5");
  expect(screen.getByText("10 QAUDT")).toBeVisible();
  expect(screen.queryByText(/Only the declaration/)).toBeNull();
  expect(screen.queryByText("300 CKB (Testnet)")).toBeNull();
});

test("per-placement network changes only commit visible assets and keep independent drafts", async () => {
  render(<Editor quests={[full]} asset="points" />);
  selectBoth();
  fireEvent.click(screen.getByLabelText("Awards by placement"));
  fill("1st place amount", "0.00000001");
  fill("2nd place amount", "2");
  await choose("1st place reward asset", "CKB (Mainnet)");
  expect(input("1st place amount")).toHaveValue("");
  fill("1st place amount", "3");
  expect(screen.getByText("2 CKB (Testnet)")).toBeVisible();
  expect(screen.getByText("3 CKB (Mainnet)")).toBeVisible();
  await choose("1st place reward asset", "CKB (Testnet)");
  expect(input("1st place amount")).toHaveValue("0.00000001");
  expect(screen.getByText("2.00000001 CKB (Testnet)")).toBeVisible();
  expect(screen.queryByText("3 CKB (Mainnet)")).toBeNull();
  click("Quest 1 1st place add token award");
  fill("1st place second amount", "3");
  fireEvent.keyDown(input("1st place second reward asset"), { key: "ArrowDown" });
  expect(await screen.findByRole("option", { name: "CKB (Testnet)" })).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(screen.getByRole("option", { name: "CKB (Mainnet)" }));
  expect(input("1st place second amount")).toHaveValue("3");
  expect(screen.queryByText("3 QAUDT")).toBeNull();
  expect(input("2nd place amount")).toHaveValue("2");
  click("Quest 1 1st place add token award");
  expect(input("1st place organizer-paid CKB")).toHaveValue("3");
  expect(input("1st place second reward asset")).toHaveTextContent("QAUDT");
  expect(input("1st place second amount")).toHaveValue("3");
  click("Review rewards");
  expect(screen.getByText("3 QAUDT")).toBeVisible();
  expect(screen.getByText("3 CKB (Mainnet)")).toBeVisible();
  click("Back");
  click("Quest 1 1st place second remove token");
  expect(screen.queryByText("3 QAUDT")).toBeNull();
  expect(screen.getByText("3 CKB (Mainnet)")).toBeVisible();
});

test("offers only actual funded tokens, supports a Points-only winner and keeps legacy pools restricted", async () => {
  const view = render(<Editor />);
  selectBoth();
  fireEvent.click(screen.getByLabelText("Awards by placement"));
  await choose("1st place reward asset", "No token");
  expect(input("1st place amount")).toBeDisabled();
  fill("1st place bonus points", "1");
  fill("2nd place amount", "2");
  expect(screen.queryByText(/QAUDT/)).toBeNull();
  expect(button("Review rewards")).toBeEnabled();
  view.unmount();
  render(<Editor quests={[{ ...quest, fundedByAsset: undefined }]} />);
  selectBoth();
  fill("bonus points", "1");
  fill("amount", "1");
  expect(screen.getByRole("alert")).toHaveTextContent("cannot publish bonus Points");
  expect(screen.queryByText(/Available for this quest/)).toBeNull();
});

test("keeps allocations separate when the same winner receives different assets in two quests", () => {
  const second = { ...quest, id: 2, title: "Token quest", fundedByAsset: { native: 0n, points: 2n, token: 5n } };
  render(<Editor quests={[quest, second]} />);
  fireEvent.click(screen.getByRole("checkbox", { name: /Fiber Builder/ }));
  fireEvent.click(screen.getByRole("button", { name: /Quest 2/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /Fiber Builder/ }));
  click("Continue");
  fill("amount", "1.5");
  fill("bonus points", "1");
  fireEvent.click(screen.getByRole("button", { name: /Quest 2/ }));
  expect(screen.getByLabelText("Quest 2 reward asset")).toHaveTextContent("QAUDT");
  fireEvent.change(screen.getByLabelText("Quest 2 amount"), { target: { value: "5" } });
  fireEvent.change(screen.getByLabelText("Quest 2 bonus points"), { target: { value: "2" } });
  click("Review rewards");
  expect(screen.getByText("3 Points")).toBeVisible();
  expect(screen.getByText("1.5 CKB (Testnet)")).toBeVisible();
  expect(screen.getByText("5 QAUDT")).toBeVisible();
  const [one, two] = screen.getAllByRole("table").map((table) => within(table));
  expect(one.getByText("Testnet CKB")).toBeVisible();
  expect(one.queryByText("QAUDT")).toBeNull();
  expect(two.getByText("QAUDT")).toBeVisible();
  expect(two.queryByText("Testnet CKB")).toBeNull();
});

test.each(["", "1st place "])("restores single-pool drafts by network for %sawards", async (prefix) => {
  render(<Editor quests={[{ ...quest, fundedByAsset: undefined }]} />);
  selectBoth();
  if (prefix) {
    fireEvent.click(screen.getByLabelText("Awards by placement"));
    fill("2nd place amount", "1");
  }
  const asset = prefix + "reward asset";
  const amount = prefix + "amount";
  fill(amount, "0.5");
  await choose(asset, "CKB (Mainnet)");
  expect(input(amount)).toHaveValue("");
  fill(amount, "0.2");
  await choose(asset, "CKB (Testnet)");
  expect(input(amount)).toHaveValue("0.5");
  expect(screen.queryByText(/0\.\d+ CKB \(Mainnet\)/)).toBeNull();
  await choose(asset, "CKB (Mainnet)");
  expect(input(amount)).toHaveValue("0.2");
  if (prefix) expect(input("2nd place amount")).toHaveValue("1");
  else {
    click("Quest 1 remove token");
    click("+ Add token award");
    await choose(asset, "CKB (Mainnet)");
    expect(input(amount)).toHaveValue("");
  }
});

test("keeps duplicate names distinguishable after swapping placements", async () => {
  const candidates = quest.candidates.map(c => ({ ...c, name: "Jade Lin" }));
  render(<Editor quests={[{ ...quest, candidates }]} />);
  screen.getAllByRole("checkbox", { name: /Jade Lin/ }).forEach(box => fireEvent.click(box));
  click("Continue");
  fireEvent.click(screen.getByLabelText("Awards by placement"));
  expect(input("1st place")).toHaveTextContent("aaaaaa");
  await choose("1st place", /bbbbbb/);
  expect(input("1st place")).toHaveTextContent("bbbbbb");
  expect(input("2nd place")).toHaveTextContent("aaaaaa");
});

test("explains the organizer payment in the asset menu before selection", async () => {
  render(<Editor quests={[full]} />);
  selectBoth();
  fireEvent.keyDown(input("reward asset"), { key: "ArrowDown" });
  const option = await screen.findByRole("option", { name: "CKB (Mainnet)" });
  expect(option).toHaveAttribute("aria-description", "Paid separately by the organizer.");
  expect(within(option).queryByRole("button")).toBeNull();
  expect(input("reward asset")).toHaveTextContent("CKB (Testnet)");
});

test("same-award network choices retain drafts and never use a declaration to cover missing tCKB", async () => {
  render(<Editor />);
  selectBoth();
  fill("amount", "1");
  await choose("reward asset", "CKB (Mainnet)");
  fill("amount", "9");
  expect(screen.getByText("18 CKB (Mainnet)")).toBeVisible();
  expect(screen.queryByText("2 CKB (Testnet)")).toBeNull();
  click("Quest 1 add token award");
  expect(input("second amount")).toHaveValue("1");
  fill("second amount", "1.00000001");
  expect(button("Review rewards")).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent("funded balance for tCKB");
  fill("second amount", "1");
  click("Review rewards");
  expect(screen.getByText("18 CKB (Mainnet)")).toBeVisible();
  expect(screen.getByText("2 CKB (Testnet)")).toBeVisible();
  click("Back");
  click("Quest 1 remove token");
  expect(input("amount")).toHaveValue("1");
  click("Quest 1 add organizer-paid CKB");
  expect(input("second amount")).toHaveValue("");
  expect(button("Review rewards")).toBeDisabled();
});
