import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { findRewardScreen } from "@/lib/revamp/reward-preview-screens";
import { RewardConclusionPreview } from "../reward-conclusion-preview";
import { RewardWorkflowPreview } from "../reward-workflow-preview";
import { RevampThemeProvider } from "../theme";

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

function open(key: string) {
  const onConclude = jest.fn();
  render(
    <RevampThemeProvider>
      <RewardConclusionPreview screen={findRewardScreen(key)} onClose={jest.fn()} onConclude={onConclude} />
    </RevampThemeProvider>
  );
  return onConclude;
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const checkbox = (name: string) => screen.getByRole("checkbox", { name });
const fill = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });

test.each(["Select winners", "Conclude without winners"])(
  "review-complete opens %s from the menu and restores focus on cancel",
  async (action) => {
    render(
      <RevampThemeProvider>
        <RewardWorkflowPreview screen={findRewardScreen("review-complete")} />
      </RevampThemeProvider>
    );
    expect(screen.getByText("Submission review complete")).toBeVisible();
    const trigger = button(/Conclude campaign/);
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    fireEvent.click(await screen.findByRole("menuitem", { name: action }));
    const dialog = within(await screen.findByRole("dialog"));
    if (action === "Select winners") {
      expect(dialog.getByRole("button", { name: "Continue" })).toBeDisabled();
      expect(dialog.getAllByRole("checkbox")).toHaveLength(3);
      expect(checkbox("Fiber Builder")).not.toBeChecked();
      click("Close dialog");
    } else {
      click("Cancel");
    }
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.queryByRole("dialog")).toBeNull();
  }
);

test("validates Points before reviewing a points-only publication", () => {
  open("awards-points");
  const label = "Quest 1 all winners bonus Points";
  for (const invalid of ["-1", "4294967296"]) {
    fill(label, invalid);
    expect(button("Review rewards")).toBeDisabled();
  }
  fill(label, "400");
  click("Review rewards");
  expect(screen.getAllByRole("columnheader")).toHaveLength(2);
  expect(screen.getByText("800 Points")).toBeVisible();
  expect(button("Publish results")).toBeEnabled();
  click("Back");
  expect(screen.getByLabelText(label)).toHaveValue("400");
});

test("keeps the previous amount only for its own network during preview", async () => {
  open("awards-mainnet");
  const asset = screen.getByLabelText("Quest 1 all winners token 1 asset");
  const amount = "Quest 1 all winners token 1 amount";
  fill(amount, "2");
  fireEvent.keyDown(asset, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: "CKB (Testnet)" }));
  expect(screen.getByLabelText(amount)).toHaveValue("0");
  fill(amount, "0.5");
  fireEvent.keyDown(asset, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: "CKB (Mainnet)" }));
  expect(screen.getByLabelText(amount)).toHaveValue("2");
  click("Review rewards");
  expect(screen.getByText("4 CKB (Mainnet)")).toBeVisible();
  expect(screen.queryByText("1 CKB (Testnet)")).toBeNull();
});

test("describes declared organizer payouts without a funding action", () => {
  open("awards-mainnet");
  expect(screen.getByText(/paid separately by the organizer/)).toBeVisible();
  click("Review rewards");
  expect(screen.getByText("300 CKB (Mainnet)")).toBeVisible();
  expect(screen.getByText(/paid by the organizer, outside CKBoost/)).toBeVisible();
  expect(button("Publish results")).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Fund & conclude" })).toBeNull();
});

test("clears a filtered search without changing either selection and resets it between quests", () => {
  open("winner-search");
  expect(screen.getByRole("status")).toHaveTextContent("1 result");
  expect(checkbox("Jade Lin")).toBeChecked();
  click("Clear search");
  expect(screen.getByLabelText("Search contributors")).toHaveFocus();
  expect(checkbox("Fiber Builder")).toBeChecked();
  fill("Search contributors", "nobody");
  expect(screen.getByText("No contributors match this search.")).toBeVisible();
  click(/Quest 2.*0 selected/);
  expect(screen.getByLabelText("Search contributors")).toHaveValue("");
  expect(checkbox("Jade Lin")).not.toBeChecked();
  click(/Quest 1.*2 selected/);
  fireEvent.click(checkbox("Jade Lin"));
  fireEvent.click(checkbox("Fiber Builder"));
  expect(button("Continue")).toBeDisabled();
});

test("keeps the assigned amounts at each place after a swap, through review, Back and publication", async () => {
  const publish = open("awards-ranked");
  fill("Quest 1 Fiber Builder token 1 amount", "205.5");
  fireEvent.keyDown(screen.getByLabelText("Quest 1 placement 1 winner"), { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: "Jade Lin" }));
  expect(screen.getByLabelText("Quest 1 placement 2 winner")).toHaveTextContent("Fiber Builder");
  expect(screen.getByLabelText("Quest 1 Jade Lin token 1 amount")).toHaveValue("205.5");
  click("Review rewards");
  expect(screen.getByRole("heading", { name: "Conclude campaign" })).toHaveFocus();
  const review = within(screen.getByRole("table"));
  expect(review.getByRole("row", { name: /1. Jade Lin/ })).toHaveTextContent("500205.5");
  expect(review.getByRole("row", { name: /2. Fiber Builder/ })).toHaveTextContent("300100");
  expect(review.getByRole("row", { name: /Quest total/ })).toHaveTextContent("800305.5");
  click("Back");
  expect(screen.getByLabelText("Quest 1 Jade Lin token 1 amount")).toHaveValue("205.5");
  click("Review rewards");
  expect(publish).not.toHaveBeenCalled();
  click("Fund & conclude");
  const [quest] = publish.mock.calls[0][0];
  expect(quest.winners).toEqual(["Jade Lin", "Fiber Builder"]);
  expect(quest.placements[0].amount).toBe("205.5");
});

test("returns to the same award mode when a fourth winner is added", () => {
  open("awards-ranked");
  click("Winners");
  fireEvent.click(checkbox("Noah Park"));
  fireEvent.click(checkbox("Mina Chen"));
  click("Continue");
  expect(screen.getByLabelText("Awards by placement")).toBeDisabled();
  expect(screen.getByLabelText("Same award for all winners")).toBeChecked();
  expect(screen.getByText("1,600 Points")).toBeVisible();
});

test("preserves a single column per asset and accounts for additional tokens per recipient", () => {
  open("awards-same");
  click("+ Add token award");
  click("+ Add token award");
  expect(button("+ Add token award")).toBeDisabled();
  fill("Quest 1 all winners token 2 amount", "3");
  fill("Quest 1 all winners token 3 amount", "1");
  click("Review rewards");
  const table = within(screen.getByRole("table"));
  expect(table.getAllByRole("columnheader", { name: "RUSD" })).toHaveLength(1);
  expect(table.getByRole("row", { name: /Quest total/ })).toHaveTextContent("80030062");
  expect(screen.getByText("6 RUSD")).toBeVisible();
});

test("the no-winner review link expands the empty quest without dropping the other task's awards", () => {
  open("review-no-second-winners");
  expect(button(/Quest 2.*No winners/)).toHaveAttribute("aria-expanded", "true");
  expect(button(/Quest 1.*2 winners/)).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByText("No awards will be published for this quest.")).toBeVisible();
  expect(screen.getByText("800 Points")).toBeVisible();
  expect(screen.getByText("300 CKB (Testnet)")).toBeVisible();
});
