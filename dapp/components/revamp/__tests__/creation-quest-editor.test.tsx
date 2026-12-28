import "@testing-library/jest-dom";
import {useState, type ComponentProps} from "react";
import {fireEvent, render, screen, within} from "@testing-library/react";
import type {CreationQuest} from "@/lib/revamp/creation-model";
import {CreationQuestEditor} from "../creation-quest-editor";
import {RevampThemeProvider} from "../theme";

const sample: CreationQuest = {
  id: 8, title: "Complete the Fiber multi-hop tutorial", description: "Send a payment.",
  difficulty: 2, minutes: "45", points: "100", quota: "10", ckb: "0", nextSubtaskId: 20,
  subtasks: [
    {id: 6, title: "Proof", type: "url", description: "Paste a link.", required: true, evidence: "Keep"},
    {id: 9, title: "Personal reflection", type: "text", description: "Share a lesson.", required: false, evidence: ""},
  ],
};
type Props = ComponentProps<typeof CreationQuestEditor>;
function Editor({quest: initial = sample, onChange, ...props}: Partial<Props>) {
  const [quest, setQuest] = useState(initial);
  return <RevampThemeProvider>
    <CreationQuestEditor quest={quest} index={0} total={1} errors={{}} disabled={false}
      onDelete={jest.fn()} onMove={jest.fn()} {...props}
      onChange={next => {setQuest(next); onChange?.(next);}}/>
  </RevampThemeProvider>;
}
const button = (name: string) => screen.getByRole("button", {name});

it("shows the live quest title, points and independent response counts on collapse", () => {
  render(<Editor savedQuest={sample}/>);
  fireEvent.click(button("Collapse quest 1"));
  expect(button(`Quest #1 · ${sample.title}`)).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByText("100 points · 2 subtasks · 1 required response")).toBeVisible();
  fireEvent.click(button(`Quest #1 · ${sample.title}`));
  expect(screen.getByText("Subtask #2")).toBeVisible();
  expect(screen.getByLabelText("Quest 1 subtask 2 title")).toHaveValue("Personal reflection");
  const controls = screen.getAllByRole("checkbox", {name: "Required response"});
  fireEvent.click(controls[1]);
  expect(controls[0]).toBeChecked();
  expect(controls[1]).toBeChecked();
  fireEvent.change(screen.getByLabelText("Quest 1 title"), {target: {value: "Changed"}});
  fireEvent.change(screen.getByLabelText("Quest 1 points"), {target: {value: "01"}});
  fireEvent.click(button("Collapse quest 1"));
  expect(button("Quest #1 · Changed")).toBeVisible();
  expect(screen.getByText("1 point · 2 subtasks · 2 required responses")).toBeVisible();
  fireEvent.click(button("Expand quest 1"));
  for (const name of ["Delete quest", "Delete subtask 1 from quest 1"]) {
    expect(button(name)).toHaveTextContent(/^$/);
    const icon = button(name).querySelector('svg[data-glyph="trash"]');
    expect(icon).toHaveAttribute("fill", "currentColor");
    expect(icon?.querySelector("path")).toBeInTheDocument();
  }
  fireEvent.click(button("Delete subtask 1 from quest 1"));
  expect(screen.getByRole("dialog",{name:"Delete subtask #1?"})).toBeVisible();
  fireEvent.click(button("Delete subtask"));
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(button("Collapse quest 1"));
  expect(screen.getByText("1 point · 1 subtask · 0 required responses")).toBeVisible();
});

it("uses the compact summary in a list and keeps edit actions available on expand", () => {
  const move = jest.fn();
  render(<Editor savedQuest={sample} total={2} onMove={move}/>);
  fireEvent.click(button("Collapse quest 1"));
  expect(screen.getByText("100 points · 2 subtasks")).toBeVisible();
  expect(button("Delete quest")).toHaveTextContent(/^$/);
  fireEvent.click(button(`Quest #1 ${sample.title}`));
  expect(button("Delete quest")).toBeEnabled();
  fireEvent.keyDown(button("Move quest 1"), {key:"ArrowUp"});
  expect(move).not.toHaveBeenCalled();
  fireEvent.keyDown(button("Move quest 1"), {key:"ArrowDown"});
  expect(move).toHaveBeenCalledWith(1);
});

it("links each invalid field to its own hint and keeps the warning visible on collapse", () => {
  const quest = {...sample, subtasks:[{...sample.subtasks[0], title:"", description:""}]};
  const errors = {"quest.8.subtask.6.title":"Enter a subtask title.", "quest.8.subtask.6.description":"Enter subtask instructions."};
  render(<Editor quest={quest} index={1} total={2} errors={errors}/>);
  const title = screen.getByLabelText("Quest 2 subtask 1 title");
  expect(title).toHaveAccessibleDescription("This field is required.");
  expect(title).toHaveAttribute("placeholder", "Enter a subtask title");
  expect(screen.getByLabelText("Quest 2 subtask 1 instructions")).toHaveAccessibleDescription("Enter subtask instructions.");
  fireEvent.click(button("Collapse quest 2"));
  expect(screen.getByText("Complete required fields")).toBeVisible();
});

it("wraps titles without storing line breaks and preserves multiline instructions", () => {
  const changed = jest.fn();
  render(<Editor onChange={changed}/>);
  const title = screen.getByLabelText("Quest 1 title");
  const long = "A".repeat(132);
  fireEvent.change(title, {target:{value:`${long}\n示例`}});
  expect(title).toHaveValue(`${long} 示例`);
  fireEvent.change(screen.getByLabelText("Quest 1 subtask 1 instructions"), {target:{value:"Payment\nProof"}});
  expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({
    title:`${long} 示例`, subtasks:[expect.objectContaining({description:"Payment\nProof"}), sample.subtasks[1]],
  }));
});

it("adds and edits independent subtasks without recycling IDs", () => {
  const changed = jest.fn();
  render(<Editor quest={{...sample, subtasks: []}} onChange={changed}/>);
  expect(screen.queryByText("Clear fields")).not.toBeInTheDocument();
  fireEvent.click(button("Add subtask"));
  fireEvent.click(button("Add subtask"));
  const first = within(screen.getByRole("group", {name: "Quest 1 subtask 1"}));
  const second = within(screen.getByRole("group", {name: "Quest 1 subtask 2"}));
  fireEvent.click(first.getByRole("checkbox"));
  expect(second.getByRole("checkbox")).toBeChecked();
  fireEvent.click(button("Delete subtask 1 from quest 1"));
  expect(screen.getByRole("dialog",{name:"Delete subtask #1?"})).toBeVisible();
  fireEvent.click(button("Delete subtask"));
  fireEvent.click(button("Add subtask"));
  expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({
    nextSubtaskId: 23, subtasks: [expect.objectContaining({id: 21, required: true}), expect.objectContaining({id: 22, required: true})],
  }));
});

it("opens the right quest and targets the stable subtask ID once per validation request", () => {
  const errors = {"quest.8.subtask.9.description": "Enter subtask instructions."};
  const request = {key: "quest.8.subtask.9.description"};
  const {rerender} = render(<Editor index={1} total={2} errors={errors}/>);
  fireEvent.click(button("Collapse quest 2"));
  rerender(<Editor index={1} total={2} errors={errors} focusError={{key:"quest.80.title"}}/>);
  expect(button("Expand quest 2")).toBeVisible();
  rerender(<Editor index={1} total={2} errors={errors} focusError={request}/>);
  const field = screen.getByLabelText("Quest 2 subtask 2 instructions");
  expect(field).toHaveFocus();
  expect(field).toHaveAttribute("aria-invalid", "true");
  fireEvent.click(button("Collapse quest 2"));
  expect(button("Expand quest 2")).toBeVisible();
  rerender(<Editor index={1} total={2} errors={errors} focusError={{...request}}/>);
  expect(screen.getByLabelText("Quest 2 subtask 2 instructions")).toHaveFocus();
});

it("focuses the invalid reward field using the stable reward ID", () => {
  render(<Editor quest={{...sample, rewards:[{id: 7, asset:"ckb", amount:"100", count:"-1"}]}}
    rewardAssets={[{id:"ckb", symbol:"tCKB", decimals:8, max:1n << 64n}]} focusError={{key:"quest.8.reward.7.count"}}/>);
  expect(screen.getByLabelText("Quest 1 reward 1 upfront submissions")).toHaveFocus();
});

it("clears editable fields and can undo without losing rewards, identities or response settings", () => {
  const quest = {...sample, longDescription:"Detailed instructions", rewards:[{id: 4, asset:"ckb", amount:"100", count:"2"}]};
  const changed = jest.fn();
  render(<Editor quest={quest} savedQuest={sample} onChange={changed}/>);
  fireEvent.click(button("Clear fields"));
  expect(changed).toHaveBeenLastCalledWith({...quest, title:"", description:"", longDescription:"", minutes:"", points:"", difficulty:1,
    subtasks:quest.subtasks.map(task => ({...task, title:"", description:""}))});
  fireEvent.click(button("Undo"));
  expect(changed).toHaveBeenLastCalledWith(quest);
  fireEvent.click(button("Clear fields"));
  fireEvent.change(screen.getByLabelText("Quest 1 title"), {target:{value:"New quest"}});
  expect(screen.queryByRole("button", {name:"Undo"})).toBeNull();
});

it("keeps response requirements and destructive controls locked when submissions exist", () => {
  const quest = {...sample, original: {} as CreationQuest["original"], requiredLocked: true, deletionBlockedReason:"Has submissions."};
  render(<Editor quest={quest}/>);
  fireEvent.click(button("Collapse quest 1"));
  fireEvent.click(button("Expand quest 1"));
  expect(screen.getByLabelText("Quest 1 title")).toBeEnabled();
  expect(button("Delete quest")).toBeDisabled();
  expect(button("Add subtask")).toBeDisabled();
  expect(button("Delete subtask 1 from quest 1")).toBeDisabled();
  expect(button("Clear fields")).toBeDisabled();
  for (const control of screen.getAllByRole("checkbox")) expect(control).toBeDisabled();
});

it("keeps the read-only overview expandable without exposing any edit actions", () => {
  const changed = jest.fn();
  render(<Editor readOnly index={1} total={2} savedQuest={sample} onChange={changed} rewardAssets={[]}/>);
  fireEvent.click(button("Expand quest 2"));
  expect(screen.getByLabelText("Quest 2 title")).toBeDisabled();
  expect(screen.getByLabelText("Quest 2 subtask 1 response type")).toBeDisabled();
  expect(screen.queryByRole("button", {name: /delete|move|add|undo|clear/i})).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Quest 2 title"), {target:{value:"No write"}});
  fireEvent.click(button("Collapse quest 2"));
  expect(button(`Quest #2 · ${sample.title}`)).toBeVisible();
  expect(changed).not.toHaveBeenCalled();
});

it("keeps quest and subtask HTML independent when switching between Edit and Preview", () => {
  render(<Editor/>);
  for (const name of ["Quest 1 long description", "Quest 1 subtask 1 instructions"]) {
    const input = screen.getByRole("textbox", {name});
    const editor = within(input.closest<HTMLElement>("[data-description-editor]")!);
    fireEvent.change(input, {target:{value:`<p><strong>${name}</strong></p>`}});
    fireEvent.mouseDown(editor.getByRole("tab",{name:"Preview"}), {button:0});
    expect(editor.getByRole("tabpanel").querySelector("strong")).toHaveTextContent(name);
    fireEvent.mouseDown(editor.getByRole("tab",{name:"Edit"}), {button:0});
    expect(input).toHaveValue(`<p><strong>${name}</strong></p>`);
  }
});

it("reorders subtasks with their IDs, contents and response settings intact", () => {
  const change = jest.fn();
  render(<Editor onChange={change}/>);
  fireEvent.keyDown(button("Move subtask 1 in quest 1"), {key:"ArrowDown"});
  expect(change).toHaveBeenCalledWith({...sample, subtasks:[sample.subtasks[1],sample.subtasks[0]]});
  expect(screen.getByLabelText("Quest 1 subtask 1 title")).toHaveValue(sample.subtasks[1].title);
  expect(screen.queryByText("Unsaved changes")).toBeNull();
});

it("marks the drop edge while dragging, cancels on Escape and reorders on release", () => {
  const changed = jest.fn();
  render(<Editor onChange={changed}/>);
  const grip = button("Move subtask 1 in quest 1");
  Object.assign(grip, {setPointerCapture: jest.fn(), hasPointerCapture: () => true, releasePointerCapture: jest.fn()});
  const first = grip.closest("[data-reorder-item]")!;
  const second = button("Move subtask 2 in quest 1").closest("[data-reorder-item]")!;
  jest.spyOn(first, "getBoundingClientRect").mockReturnValue({top:120, height:80} as DOMRect);
  jest.spyOn(second, "getBoundingClientRect").mockReturnValue({top:220, height:80} as DOMRect);
  const pointer = (type: string, clientY: number) => fireEvent(grip, Object.assign(
    new MouseEvent(type, {bubbles:true, clientY}), {pointerId:7, isPrimary:true}
  ));
  const frame = jest.spyOn(window, "requestAnimationFrame").mockReturnValue(42);
  try {
    pointer("pointerdown", 140);
    pointer("pointermove", 280);
    frame.mock.calls[0][0](0);
    expect(second).toHaveAttribute("data-drop-edge", "after");
    expect(changed).not.toHaveBeenCalled();
    fireEvent.keyDown(window, {key:"Escape"});
    expect(second).not.toHaveAttribute("data-drop-edge");
    pointer("pointerup", 280);
    expect(changed).not.toHaveBeenCalled();
    pointer("pointerdown", 140);
    pointer("pointerup", 280);
    expect(screen.getByLabelText("Quest 1 subtask 1 title")).toHaveValue("Personal reflection");
    expect(second).not.toHaveAttribute("data-drop-edge");
  } finally {
    frame.mockRestore();
  }
});
