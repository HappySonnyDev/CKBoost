import "@testing-library/jest-dom";
import {useState} from "react";
import {fireEvent, render, screen, within} from "@testing-library/react";
import {newCreationModel, newCreationQuest} from "@/lib/revamp/creation-model";
import {CREATION_CKB, CREATION_TOKEN_MAX, summarizeCreationRewards, type CreationRewardRow} from "@/lib/revamp/creation-rewards";
import {CreationFundingSummary, CreationQuestRewards} from "../creation-rewards";
import {RevampThemeProvider} from "../theme";

const token = {id: "test", symbol: "QAUDT", decimals: 0, max: CREATION_TOKEN_MAX};
const assets = [CREATION_CKB, token];
const native = {id: 7, asset: "ckb", amount: "100", count: "20"};
const udt = {id: 9, asset: token.id, amount: "10", count: "10"};
const quest = (id: number, ...rewards: CreationRewardRow[]) => ({...newCreationQuest(id), rewards});

function Editor() {
  const [rows, setRows] = useState<CreationRewardRow[]>([]);
  const model = {...newCreationModel(), quests: [quest(8, ...rows)]};
  return <RevampThemeProvider>
    <CreationQuestRewards quest={model.quests[0]} index={0} assets={assets} disabled={false}
      errors={summarizeCreationRewards(model.quests, assets).errors} onChange={setRows}/>
    <CreationFundingSummary model={model} assets={assets}/>
  </RevampThemeProvider>;
}

it("adds and removes independent reward rows while preserving the quest labels and initial amounts", () => {
  render(<Editor/>);
  const add = screen.getByRole("button", {name: "Add token reward"});
  expect(screen.queryByRole("region", {name: "Upfront funding"})).toBeNull();
  fireEvent.click(add);
  expect(screen.getByText("Fixed token reward")).toBeVisible();
  expect(screen.getByLabelText("Quest 1 reward 1 asset")).toHaveTextContent("tCKB");
  fireEvent.click(add);
  expect(screen.getByText("Fixed token rewards")).toBeVisible();
  expect(screen.getByLabelText("Quest 1 reward 2 asset")).toHaveTextContent("QAUDT");
  expect(screen.getByText("100 tCKB + 1 QAUDT")).toBeVisible();
  expect(add).toBeDisabled();
  fireEvent.click(screen.getByRole("button", {name: "Remove quest 1 reward 1"}));
  expect(screen.getByLabelText("Quest 1 reward 1 asset")).toHaveTextContent("QAUDT");
  expect(add).toBeEnabled();
});

it("shows errors beside the affected amount or count and updates without a launch attempt", () => {
  render(<Editor/>);
  fireEvent.click(screen.getByRole("button", {name: "Add token reward"}));
  const amount = screen.getByLabelText("Quest 1 reward 1 amount");
  const count = screen.getByLabelText("Quest 1 reward 1 upfront submissions");
  fireEvent.change(amount, {target: {value: "62"}});
  expect(amount).toBeInvalid();
  expect(within(amount.parentElement!).getByRole("alert")).toHaveTextContent("63 tCKB");
  fireEvent.change(amount, {target: {value: "72.99999999"}});
  expect(amount).toBeValid();
  expect(count).toBeInvalid();
  expect(within(count.parentElement!).getByRole("alert")).toHaveTextContent("73 tCKB across all quests");
  expect(screen.queryByText("Quest 1")).toBeNull();
  fireEvent.change(count, {target: {value: "2"}});
  expect(count).toBeValid();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText("2 rewards × 72.99999999 tCKB")).toBeVisible();
  expect(screen.getAllByText("145.99999998 tCKB")).toHaveLength(2);
});

it("groups the funding lines by quest, shows one combined total and discloses extra costs for review", () => {
  const model = {...newCreationModel(), quests: [quest(8, native, udt), quest(2, udt)]};
  const {rerender} = render(<CreationFundingSummary model={model} assets={assets}/>);
  const summary = screen.getByRole("region", {name: "Upfront funding"});
  expect(within(summary).getByText("2,000 tCKB + 200 QAUDT")).toBeVisible();
  const first = within(screen.getByText("Quest 1").parentElement!);
  expect(first.getByText("20 rewards × 100 tCKB")).toBeVisible();
  expect(first.getByText("2,000 tCKB")).toBeVisible();
  expect(first.getByText("10 rewards × 10 QAUDT")).toBeVisible();
  expect(first.getByText("100 QAUDT")).toBeVisible();
  expect(within(screen.getByText("Quest 2").parentElement!).getByText("100 QAUDT")).toBeVisible();
  expect(screen.queryByText(/Token-cell storage/)).toBeNull();
  rerender(<CreationFundingSummary review model={model} assets={assets}/>);
  expect(screen.getByText(/Token-cell storage and the network fee/)).toBeVisible();
});

it("accepts a combined native deposit, with exact large token amounts and original quest numbering", () => {
  const model = {...newCreationModel(), quests: [
    quest(7), quest(2, {...native, amount: "63", count: "1"}),
    quest(3, {...native, amount: "63", count: "1"}, {...udt, amount: "9007199254740993", count: "1"}),
  ]};
  render(<CreationFundingSummary model={model} assets={assets}/>);
  expect(screen.queryByText("Quest 1")).toBeNull();
  expect(screen.getByText("Quest 2")).toBeVisible();
  expect(screen.getByText("Quest 3")).toBeVisible();
  expect(screen.getByText("126 tCKB + 9,007,199,254,740,993 QAUDT")).toBeVisible();
});
