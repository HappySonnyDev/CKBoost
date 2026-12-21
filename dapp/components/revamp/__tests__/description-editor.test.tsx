import "@testing-library/jest-dom";
import {useState} from "react";
import {fireEvent, render, screen} from "@testing-library/react";
import {DescriptionEditor} from "../description-editor";
import {ContributorRichText} from "../contributor-rich-text";
import {format} from "../description-format";

function Example() {
  const [value, setValue] = useState("First\nSecond");
  return <DescriptionEditor aria-label="Description" value={value} onValueChange={setValue}/>;
}
const button = (name:string) => screen.getByRole("button",{name});
const field = () => screen.getByRole("textbox",{name:"Description"}) as HTMLTextAreaElement;

it("formats a selection, preserves the caret, and undoes and redoes changes",()=>{
  render(<Example/>);
  expect(button("Undo edit")).toBeDisabled();
  field().setSelectionRange(0,5);
  fireEvent.click(button("Bold"));
  expect(field()).toHaveValue("**First**\nSecond");
  expect([field().selectionStart,field().selectionEnd]).toEqual([2,7]);
  fireEvent.click(button("Undo edit"));
  expect(field()).toHaveValue("First\nSecond");
  fireEvent.click(button("Redo edit"));
  fireEvent.click(button("Clear formatting"));
  expect(field()).toHaveValue("First\nSecond");
  fireEvent.change(field(),{target:{value:"Typed"}});
  fireEvent.keyDown(field(),{key:"z",metaKey:true});
  expect(field()).toHaveValue("First\nSecond");
});

it("toggles whole-line lists, indentation and alignment",()=>{
  const lines = {text:"First\nSecond",start:0,end:12};
  const list = format(lines,"list-ordered");
  expect(list.text).toBe("1. First\n2. Second");
  expect(format(format(list,"indent-increase"),"indent-decrease").text).toBe(list.text);
  expect(format(list,"list").text).toBe("- First\n- Second");
  const center = format(lines,"align-center");
  expect(format(center,"align-left")).toEqual(lines);
  const {container} = render(<ContributorRichText content={format(center,"align-right").text}/>);
  expect(container.querySelector('[style]')).toHaveStyle({textAlign:"right"});
});

it("renders the supported marks without copying untrusted styles",()=>{
  const {container}=render(<ContributorRichText content={'<div align="evil" style="position:fixed">bad</div>\n\n~~gone~~ <u>line</u>'}/>);
  expect(container.querySelector("del")).toHaveTextContent("gone");
  expect(container.querySelector("u")).toHaveTextContent("line");
  expect(container.querySelector("[style]")).toBeNull();
});

it.each(["link","image"])("inserts an HTTP %s using selected text and rejects unsafe URLs",kind=>{
  render(<Example/>);
  field().setSelectionRange(0,5);
  fireEvent.click(button("Insert "+kind));
  const url=screen.getByPlaceholderText("https://");
  fireEvent.change(url,{target:{value:"javascript:alert(1)"}});
  expect(button("Insert")).toBeDisabled();
  fireEvent.change(url,{target:{value:"https://example.com/guide"}});
  fireEvent.click(button("Insert"));
  expect(field()).toHaveValue((kind==="image"?"!":"")+"[First](https://example.com/guide)\nSecond");
});

it("resets history when loading a different saved description",()=>{
  const props={onValueChange:jest.fn(),"aria-label":"Description"};
  const view=render(<DescriptionEditor {...props} value="One"/>);
  fireEvent.click(button("Bold"));
  view.rerender(<DescriptionEditor {...props} value="Two"/>);
  expect(button("Undo edit")).toBeDisabled();
});

it("previews the current draft without losing text, selection or undo history", () => {
  render(<Example/>);
  const editor = field();
  editor.setSelectionRange(0,5);
  fireEvent.click(button("Bold"));
  fireEvent.mouseDown(screen.getByRole("tab",{name:"Preview"}), {button:0});
  expect(screen.getByRole("tabpanel",{name:"Preview"}).querySelector("strong")).toHaveTextContent("First");
  expect(editor).not.toBeVisible();
  fireEvent.mouseDown(screen.getByRole("tab",{name:"Edit"}), {button:0});
  expect(field()).toHaveValue("**First**\nSecond");
  expect([field().selectionStart,field().selectionEnd]).toEqual([2,7]);
  fireEvent.click(button("Undo edit"));
  expect(field()).toHaveValue("First\nSecond");
});

it("shows an empty preview and strips unsafe content from the next preview", () => {
  render(<Example/>);
  const switchTo = (name:string) => fireEvent.mouseDown(screen.getByRole("tab",{name}),{button:0});
  fireEvent.change(field(),{target:{value:" "}});
  switchTo("Preview");
  expect(screen.getByText("Nothing to preview yet.")).toBeVisible();
  switchTo("Edit");
  fireEvent.change(field(),{target:{value:"[Unsafe](javascript:alert(1))"}});
  switchTo("Preview");
  expect(screen.getByRole("tabpanel")).toHaveTextContent("Unsafe");
  expect(screen.queryByRole("link")).toBeNull();
});

it("keeps the mobile shortcuts visible and preserves selection through More", () => {
  const original = window.matchMedia;
  window.matchMedia = jest.fn().mockReturnValue({matches:true, addEventListener:jest.fn(), removeEventListener:jest.fn()});
  try {
    render(<Example/>);
    for (const label of ["Bold", "Italic", "Insert link", "Bulleted list"]) {
      expect(button(label)).toBeVisible();
    }
    expect(screen.queryByRole("button", {name:"Underline"})).toBeNull();
    field().setSelectionRange(0,5);
    fireEvent.click(button("More formatting options"));
    expect(button("Formatting help")).toBeVisible();
    fireEvent.click(button("Underline"));
    expect(field()).toHaveValue("<u>First</u>\nSecond");
    expect(button("More formatting options")).toHaveAttribute("aria-expanded","false");
    fireEvent.click(button("More formatting options"));
    fireEvent.click(button("Undo edit"));
    expect(field()).toHaveValue("First\nSecond");
  } finally {
    window.matchMedia = original;
  }
});
