import "@testing-library/jest-dom";
import {fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import {ccc} from "@ckb-ccc/connector-react";
import type {PublicContributor} from "@/lib/revamp/public-leaderboard-model";
import {ContributorIdentity} from "../community-shared";
import {RevampThemeProvider} from "../theme";

// Keep the real popover, portal, links and tip button. No wallet or remote queries.
jest.mock("@/lib/revamp/use-public-leaderboard", () => ({usePublicLeaderboard: () => ({scope: null})}));
jest.mock("@tanstack/react-query", () => ({useQuery: () => ({data: null})}));
jest.mock("@/lib/revamp/profile-model", () => ({}));
jest.mock("@/lib/revamp/profile-badges", () => ({}));

const person: PublicContributor = {
  name: "Ada Lee", address: "ckt1-example-contributor", lockHash: `0x${"ab".repeat(32)}`,
  lock: ccc.Script.from({codeHash: `0x${"cd".repeat(32)}`, hashType: "type", args: "0x"}),
  telegram: false, submissions: [], userTypeId: null,
};
const profile = `/revamp/contributors/${person.lockHash}`;
const observer = globalThis.ResizeObserver;
beforeAll(() => { globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }; });
afterAll(() => { globalThis.ResizeObserver = observer; });

function setup(own = false) {
  const onTip = jest.fn();
  render(<RevampThemeProvider><ContributorIdentity person={person} own={own} onTip={onTip}/></RevampThemeProvider>);
  return {onTip, trigger: screen.getByRole("button", {name: "Ada Lee profile preview"})};
}

it("keeps the name linked, opens a keyboard preview and restores focus on Escape", async () => {
  const {trigger} = setup();
  expect(screen.getByRole("link", {name: "Ada Lee"})).toHaveAttribute("href", profile);
  trigger.focus();
  expect(trigger).toHaveAttribute("type", "button");
  // jsdom needs the native keyboard activation click dispatched explicitly.
  fireEvent.click(trigger, {detail: 0});
  const card = await screen.findByRole("dialog", {name: "Ada Lee profile"});
  expect(within(card).getByRole("link", {name: "View details"})).toHaveAttribute("href", profile);
  await waitFor(() => expect(card.contains(document.activeElement)).toBe(true));
  fireEvent.keyDown(document.activeElement!, {key: "Escape"});
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(card).not.toBeInTheDocument();
});

it("opens the avatar on click and closes the card when tipping another contributor", async () => {
  const {trigger, onTip} = setup();
  fireEvent.click(trigger);
  const card = await screen.findByRole("dialog");
  fireEvent.click(within(card).getByRole("button", {name: "Send tip"}));
  expect(onTip).toHaveBeenCalledTimes(1);
  expect(onTip).toHaveBeenCalledWith(person);
  expect(card).not.toBeInTheDocument();
});

it("shows the current contributor without a self-tip action and toggles closed", async () => {
  const {trigger, onTip} = setup(true);
  expect(screen.getByText("You")).toBeVisible();
  fireEvent.click(trigger);
  const card = await screen.findByRole("dialog");
  expect(within(card).queryByRole("button", {name: "Send tip"})).not.toBeInTheDocument();
  fireEvent.click(trigger);
  expect(card).not.toBeInTheDocument();
  expect(onTip).not.toHaveBeenCalled();
});

it("keeps a mouse preview open when the avatar is clicked to interact", async () => {
  const {trigger} = setup();
  // jsdom does not expose PointerEvent in every version.
  fireEvent(trigger, Object.assign(new MouseEvent("pointerover", {bubbles: true}), {pointerType: "mouse"}));
  const card = await screen.findByRole("dialog");
  expect(card.contains(document.activeElement)).toBe(false);
  fireEvent.click(trigger);
  expect(card).toHaveFocus();
  fireEvent.keyDown(card, {key: "Escape"});
  await waitFor(() => expect(trigger).toHaveFocus());
});
