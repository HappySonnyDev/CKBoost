import "@testing-library/jest-dom";
import {useState, type ComponentProps} from "react";
import {fireEvent, render, screen, waitFor} from "@testing-library/react";
import {RevampThemeProvider} from "../theme";
import {ProposalContributionFields} from "../proposal-contribution-fields";

type Props = ComponentProps<typeof ProposalContributionFields>;
const update = jest.fn();
const submit = jest.fn();
function Example({initial, busy = false, errors = {}}: {
  initial?: Partial<Props["fields"]>;
  busy?: boolean;
  errors?: Props["errors"];
}) {
  const [fields, setFields] = useState<Props["fields"]>({
    title: "Fiber payment tutorial", recipient: "", summary: "", rewards: [], expirationSeconds: "2592000", ...initial,
  });
  return <RevampThemeProvider><form onSubmit={event => {event.preventDefault(); submit();}}>
    <ProposalContributionFields fields={fields} errors={errors} busy={busy} update={(key, value) => {
      update(key, value);
      setFields(current => ({...current, [key]: value, ...(key === "recipientMode" ? {recipient: ""} : {})}));
    }}/>
  </form></RevampThemeProvider>;
}

const text = (name: string) => screen.getByRole("textbox", {name}) as HTMLTextAreaElement;
const select = (name: string) => screen.getByRole("combobox", {name});
const button = (name: string) => screen.getByRole("button", {name});
const click = (name: string) => fireEvent.click(button(name));
const option = (name: string) => screen.getByRole("option", {name});
const type = (input: HTMLElement, value: string) => fireEvent.change(input, {target: {value}});
const enter = (input: HTMLElement) => fireEvent.keyDown(input, {key:"Enter"});
const originalScroll = HTMLElement.prototype.scrollIntoView;
beforeAll(() => {HTMLElement.prototype.scrollIntoView = jest.fn();});
afterAll(() => {HTMLElement.prototype.scrollIntoView = originalScroll;});
beforeEach(() => jest.clearAllMocks());

it("offers the four Figma contribution types and switches between address and hash", async () => {
  render(<Example initial={{recipient: "ckt1-example-wallet"}}/>);
  enter(select("Contribution type"));
  await screen.findByRole("option", {name: "Tutorial"});
  expect(screen.getAllByRole("option").map(el => el.textContent)).toEqual(["Analysis", "Tutorial", "Proposal", "Comment"]);
  fireEvent.click(option("Tutorial"));
  expect(update).toHaveBeenLastCalledWith("contributionType", "Tutorial");
  expect(text("Recipient CKB address")).toHaveValue("ckt1-example-wallet");
  enter(select("Input method"));
  fireEvent.click(await screen.findByRole("option", {name: "Lock hash"}));
  expect(update).toHaveBeenLastCalledWith("recipientMode", "lockHash");
  expect(text("Recipient lock hash")).toHaveValue("");
  const hash = "0x" + "1".repeat(64);
  type(text("Recipient lock hash"), hash);
  expect(update).toHaveBeenLastCalledWith("recipient", hash);
  expect(submit).not.toHaveBeenCalled();
});

it("supports multiple tags, custom tags, editing a tag and removing it", async () => {
  render(<Example initial={{contributionType: "Tutorial", additionalTags: ["Fiber"]}}/>);
  fireEvent.click(select("Additional tags"));
  const search = await screen.findByRole("combobox", {name: "Search or add tags"});
  expect(option("Fiber")).toHaveAttribute("aria-selected", "true");
  fireEvent.click(option("Payments"));
  fireEvent.click(option("Education"));
  expect(update).toHaveBeenLastCalledWith("additionalTags", ["Fiber", "Payments", "Education"]);
  type(search, "教程, fiber, New Tag, new tag");
  fireEvent.keyDown(search, {key:"Enter", isComposing:true});
  expect(update).toHaveBeenCalledTimes(2);
  enter(search);
  expect(update).toHaveBeenLastCalledWith("additionalTags", ["Fiber", "Payments", "Education", "教程", "New Tag"]);
  fireEvent.keyDown(search, {key:"Escape"});
  await waitFor(() => expect(select("Additional tags")).toHaveFocus());
  click("Edit tag New Tag");
  const edit = await screen.findByRole("combobox", {name: "Edit tag"});
  expect(edit).toHaveValue("New Tag");
  type(edit, "ＦＩＢＥＲ");
  enter(edit);
  expect(screen.getByRole("alert")).toHaveTextContent("already selected");
  type(edit, "Development");
  enter(edit);
  expect(update).toHaveBeenLastCalledWith("additionalTags", ["Fiber", "Payments", "Education", "教程", "Development"]);
  click("Remove tag Education");
  expect(update).toHaveBeenLastCalledWith("additionalTags", ["Fiber", "Payments", "教程", "Development"]);
  expect(submit).not.toHaveBeenCalled();
});

it("keeps the previous tags when validation fails and allows keyboard selection", async () => {
  render(<Example initial={{contributionType: "Analysis"}}/>);
  fireEvent.keyDown(select("Additional tags"), {key:"ArrowDown"});
  const search = await screen.findByRole("combobox", {name: "Search or add tags"});
  for (const [value, expected] of [["ANALYSIS", "contribution type"],["ＣＫＢＯＯＳＴ:internal", "reserved"],
    ["x".repeat(33), "32"], [Array.from({length:11}, (_,i) => "tag" + i).join(","), "10"]]) {
    type(search, value);
    enter(search);
    expect(screen.getByRole("alert")).toHaveTextContent(expected);
    expect(update).not.toHaveBeenCalled();
  }
  type(search, "");
  fireEvent.keyDown(search, {key:"ArrowUp"});
  expect(search).toHaveAttribute("aria-activedescendant", option("Education").id);
  enter(search);
  expect(update).toHaveBeenLastCalledWith("additionalTags", ["Education"]);
  fireEvent.click(option("Education"));
  expect(update).toHaveBeenLastCalledWith("additionalTags", []);
});

it("keeps the summary separate and preserves the exact edited HTML through preview", async () => {
  render(<Example/>);
  const summary = text("Short description"), full = text("Full description");
  expect(summary).toHaveAttribute("maxlength", "4000");
  type(summary, "A quick guide");
  expect(update).toHaveBeenLastCalledWith("summary", "A quick guide");
  const body = "<p><strong>First</strong><br>Second</p>";
  type(full, body);
  expect(update).toHaveBeenLastCalledWith("fullDescription", body);
  expect(summary).toHaveValue("A quick guide");
  fireEvent.mouseDown(screen.getByRole("tab", {name:"Preview"}), {button:0});
  expect(await screen.findByText("First", {selector:"strong"})).toBeVisible();
  fireEvent.mouseDown(screen.getByRole("tab", {name:"Edit"}), {button:0});
  expect(text("Full description")).toHaveValue(body);
  expect(update).toHaveBeenCalledTimes(2);
  expect(submit).not.toHaveBeenCalled();
});

it("reports the signed event size limit without truncating rich text or losing edits", () => {
  render(<Example/>);
  const body = "<p>" + "x".repeat(3994) + "</p>";
  const full = text("Full description");
  type(full, body);
  expect(full).toHaveValue(body);
  expect(full).toHaveAccessibleDescription(/4,000 characters including formatting/);
  expect(full).toHaveAttribute("aria-invalid", "true");
  type(full, "<p>Shorter</p>");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("displays external field errors, preserves edit values and locks all write controls while busy", () => {
  const initial = {contributionType:"Proposal", additionalTags:["Fiber"], recipient:"ckt", summary:"short", fullDescription:"long"};
  const {rerender} = render(<Example initial={initial} errors={{
    contributionType:"Select a type", additionalTags:"Check tags", recipient:"Check recipient", summary:"Check summary", fullDescription:"Check description",
  }}/>);
  expect(screen.getAllByRole("alert")).toHaveLength(5);
  expect(text("Recipient CKB address")).toHaveAccessibleDescription("Check recipient");
  expect(text("Short description")).toHaveAccessibleDescription("Check summary");
  expect(text("Full description")).toHaveAccessibleDescription("Check description");
  rerender(<Example initial={initial} busy/>);
  expect(select("Contribution type")).toHaveTextContent("Proposal");
  expect(text("Full description")).toHaveValue("long");
  for (const field of [select("Contribution type"), select("Input method"), select("Additional tags"), button("Remove tag Fiber"),
    button("Edit tag Fiber"), text("Recipient CKB address"), text("Short description"), text("Full description"), button("Bold")]) {
    expect(field).toBeDisabled();
  }
  expect(update).not.toHaveBeenCalled();
});
