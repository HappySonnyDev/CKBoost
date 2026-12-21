import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReviewDataset } from "@/lib/revamp/use-submission-review";
import {
  prepareCampaignResults,
  publishCampaignResults,
  readCampaignWinners,
  readConclusionScope,
} from "@/lib/revamp/campaign-conclusion-action";
import CampaignConclusionActions from "../reward-conclusion-actions";

jest.mock("../theme", () => ({ useRevampTheme: () => ({ portalContainer: null }) }));
jest.mock("@/lib/revamp/campaign-conclusion-action", () => ({
  readConclusionScope: jest.fn(),
  readCampaignWinners: jest.fn(),
  prepareCampaignResults: jest.fn(),
  publishCampaignResults: jest.fn(),
}));

async function openPicker(quests?: Awaited<ReturnType<typeof readCampaignWinners>>) {
  jest.mocked(readConclusionScope).mockResolvedValue({
    asset: "points", canPublish: true, href: "/results",
  } as Awaited<ReturnType<typeof readConclusionScope>>);
  const first = { name: "Same name", user: "0x11" as const, address: "ckt1abc111111" };
  const second = { name: "Same name", user: "0x22" as const, address: "ckt1abc222222" };
  jest.mocked(readCampaignWinners).mockResolvedValue(quests ?? [
    { id: 21, title: "First task", funded: 2n, candidates: [first, second] },
    { id: 48, title: "Second task", funded: 2n, candidates: [first] },
    { id: 57, title: "Empty task", funded: 0n, candidates: [] },
  ]);
  render(<CampaignConclusionActions data={{} as ReviewDataset} onRefresh={jest.fn()} />);
  fireEvent.click(await screen.findByText("Conclude campaign"));
  await screen.findByRole("checkbox", { name: /111111/ });
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const candidate = (suffix: RegExp) => screen.getByRole("checkbox", { name: suffix });

afterEach(() => {
  expect(prepareCampaignResults).not.toHaveBeenCalled();
  expect(publishCampaignResults).not.toHaveBeenCalled();
  jest.clearAllMocks();
});

it("selects by user, preserves hidden selections and disables Continue on removing the final winner", async () => {
  await openPicker();
  expect(button(/First task.*0 selected/)).toHaveAttribute("aria-pressed", "true");
  expect(button("Continue")).toBeDisabled();
  fireEvent.click(candidate(/111111/));
  expect(candidate(/222222/)).not.toBeChecked();
  expect(button("Continue")).toBeEnabled();
  const search = screen.getByLabelText("Search contributors");
  fireEvent.change(search, { target: { value: " 0x22 " } });
  fireEvent.click(candidate(/222222/));
  expect(button(/First task.*2 selected/)).toBeVisible();
  fireEvent.change(search, { target: { value: "no matches" } });
  expect(screen.getByText("No contributors match this search.")).toBeVisible();
  expect(button("Continue")).toBeEnabled();
  fireEvent.click(button("Clear search"));
  expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(2);
  fireEvent.click(candidate(/111111/));
  expect(button(/First task.*1 selected/)).toBeVisible();
  expect(candidate(/222222/)).toBeChecked();
  fireEvent.click(candidate(/222222/));
  expect(button(/First task.*0 selected/)).toBeVisible();
  expect(button("Continue")).toBeDisabled();
});

it("keeps a single selection reversible and enables Rewards with two approved contributors", async () => {
  await openPicker();
  fireEvent.click(candidate(/111111/));
  expect(button(/First task.*1 selected/)).toBeVisible();
  expect(button("Continue")).toBeEnabled();
  fireEvent.click(candidate(/111111/));
  expect(button(/First task.*0 selected/)).toBeVisible();
  expect(button("Continue")).toBeDisabled();
  fireEvent.click(candidate(/111111/));
  fireEvent.click(candidate(/222222/));
  fireEvent.click(button("Continue"));
  expect(button(/First task.*2 winners/)).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByLabelText("Quest 1 bonus points")).toBeVisible();
  fireEvent.click(button("Back"));
  expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(2);
  fireEvent.click(button(/Second task/));
  expect(screen.queryByRole("checkbox", { name: /222222/ })).toBeNull();
  expect(candidate(/111111/)).not.toBeChecked();
});

it("caps awards across quests even with filtered results, and frees slots on deselection", async () => {
  const candidates = Array.from({ length: 33 }, (_, i) => ({
    user: `0x${(i + 1).toString(16).padStart(2, "0")}` as const,
    name: `Contributor ${i + 1}`,
    address: "ckt1wallet" + (111111 + i),
  }));
  await openPicker([1, 2].map((id) => ({ id, title: `Task ${id}`, funded: 33n, candidates })));
  for (const checkbox of screen.getAllByRole("checkbox")) fireEvent.click(checkbox);
  fireEvent.click(button(/Task 2/));
  for (const checkbox of screen.getAllByRole("checkbox").slice(0, 31)) fireEvent.click(checkbox);
  expect(button(/Task 1.*33 selected/)).toBeVisible();
  expect(button(/Task 2.*31 selected/)).toBeVisible();
  expect(button("Continue")).toBeEnabled();
  expect(screen.getByRole("alert")).toHaveTextContent(/64 awards/);
  fireEvent.change(screen.getByLabelText("Search contributors"), { target: { value: "111143" } });
  expect(candidate(/111143/)).toBeDisabled();
  fireEvent.click(button(/Task 1/));
  fireEvent.click(candidate(/111111/));
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(button(/Task 2/));
  expect(candidate(/111111/)).toBeChecked();
  expect(candidate(/111143/)).toBeEnabled();
  fireEvent.click(candidate(/111143/));
  expect(candidate(/111142/)).toBeDisabled();
  expect(button(/Task 1.*32 selected/)).toBeVisible();
  expect(button(/Task 2.*32 selected/)).toBeVisible();
  fireEvent.click(button("Continue"));
  expect(screen.getByLabelText("Awards by placement")).toBeDisabled();
  fireEvent.click(button("Back"));
  expect(screen.getByRole("alert")).toHaveTextContent(/64 awards/);
});

it("counts the same contributor independently by quest and retains both choices on Back", async () => {
  await openPicker();
  fireEvent.click(candidate(/111111/));
  fireEvent.change(screen.getByLabelText("Search contributors"), { target: { value: "111111" } });
  fireEvent.click(button(/Second task/));
  expect(screen.getByLabelText("Search contributors")).toHaveValue("");
  expect(candidate(/111111/)).not.toBeChecked();
  fireEvent.click(candidate(/111111/));
  fireEvent.click(button(/Empty task/));
  expect(screen.getByText("No approved contributors for this quest.")).toBeVisible();
  expect(button(/Empty task.*0 selected/)).toBeVisible();
  fireEvent.click(button("Continue"));
  fireEvent.click(button("Back"));
  expect(button(/First task.*1 selected/)).toBeVisible();
  expect(button(/Second task.*1 selected/)).toBeVisible();
  fireEvent.click(candidate(/111111/));
  expect(button("Continue")).toBeEnabled();
  fireEvent.click(button(/Second task/));
  expect(candidate(/111111/)).toBeChecked();
  fireEvent.click(candidate(/111111/));
  expect(button("Continue")).toBeDisabled();
});
