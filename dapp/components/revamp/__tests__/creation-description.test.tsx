import "@testing-library/jest-dom";
import {useState} from "react";
import {fireEvent, render, screen} from "@testing-library/react";
import {CreationDescription} from "../creation-description";
import {ContributorRichText} from "../contributor-rich-text";

function Editor({initial="Hello CKB"}:{initial?:string}){
  const [value,setValue]=useState(initial);
  return <CreationDescription value={value} onChange={setValue}/>;
}
const field=()=>screen.getByRole<HTMLTextAreaElement>("textbox",{name:"Full description"});
const button=(name:string)=>screen.getByRole("button",{name});
function select(start:number,end:number){
  field().focus();
  field().setSelectionRange(start,end);
}

it("formats the real selection, restores focus and supports keyboard undo/redo",()=>{
  render(<Editor/>);
  select(6,9);
  fireEvent.click(button("Bold"));
  expect(field()).toHaveValue("Hello **CKB**");
  expect(field()).toHaveFocus();
  expect([field().selectionStart,field().selectionEnd]).toEqual([8,11]);
  fireEvent.keyDown(field(),{key:"z",metaKey:true});
  expect(field()).toHaveValue("Hello CKB");
  fireEvent.keyDown(field(),{key:"Z",ctrlKey:true,shiftKey:true});
  expect(field()).toHaveValue("Hello **CKB**");
  fireEvent.click(button("Clear formatting"));
  expect(field()).toHaveValue("Hello CKB");
  fireEvent.keyDown(field(),{key:"i",ctrlKey:true});
  expect(field()).toHaveValue("Hello *CKB*");
  fireEvent.click(button("Italic"));
  expect(field()).toHaveValue("Hello CKB");
});
it.each([["Align left","left"],["Align center","center"],["Align right","right"],["Justify","justify"]])("applies %s to a paragraph and keeps inline Markdown editable", (action,align)=>{
  render(<Editor/>);
  select(6,9);
  fireEvent.click(button(action));
  expect(field()).toHaveValue(`<p align="${align}">Hello CKB</p>`);
  fireEvent.click(button("Bold"));
  expect(field()).toHaveValue(`<p align="${align}">Hello **CKB**</p>`);
  const {container}=render(<ContributorRichText content={field().value}/>);
  expect(container.querySelector("p")).toHaveStyle({textAlign:align});
  expect(container.querySelector("strong")).toHaveTextContent("CKB");
  fireEvent.click(button("Align right"));
  expect(field()).toHaveValue('<p align="right">Hello **CKB**</p>');
});
it("aligns multiple selected lines individually and clears their formatting",()=>{
  render(<Editor initial={"one\ntwo\nthree"}/>);
  select(0,8);
  fireEvent.click(button("Align center"));
  expect(field()).toHaveValue('<p align="center">one</p>\n<p align="center">two</p>\nthree');
  fireEvent.click(button("Clear formatting"));
  expect(field()).toHaveValue("one\ntwo\nthree");
});
it("formats only selected lines, without including the following line",()=>{
  render(<Editor initial={"one\ntwo\nthree"}/>);
  select(0,8);
  fireEvent.click(button("Numbered list"));
  expect(field()).toHaveValue("1. one\n2. two\nthree");
  fireEvent.click(button("Bulleted list"));
  expect(field()).toHaveValue("- one\n- two\nthree");
  fireEvent.click(button("Indent"));
  expect(field()).toHaveValue("  - one\n  - two\nthree");
  fireEvent.click(button("Outdent"));
  expect(field()).toHaveValue("- one\n- two\nthree");
});
it("inserts links and images as text and selects the URL for replacement",()=>{
  render(<Editor/>);
  select(6,9);
  fireEvent.keyDown(field(),{key:"k",metaKey:true});
  expect(field()).toHaveValue("Hello [CKB](https://)");
  expect(field().value.slice(field().selectionStart,field().selectionEnd)).toBe("https://");
  fireEvent.click(button("Undo"));
  fireEvent.click(button("Image"));
  expect(field()).toHaveValue("Hello ![CKB](https://)");
  expect(screen.queryByRole("img")).toBeNull();
});
it("pastes only plain text, never interpreting clipboard HTML",()=>{
  render(<Editor/>);
  select(6,9);
  const getData=jest.fn((type:string)=>type==="text/plain"?"a\r\nb":"<img src=x>");
  fireEvent.paste(field(),{clipboardData:{getData}});
  expect(field()).toHaveValue("Hello a\nb");
  expect(getData).toHaveBeenCalledTimes(1);
  expect(getData).toHaveBeenCalledWith("text/plain");
  fireEvent.click(button("Undo"));
  expect(field()).toHaveValue("Hello CKB");
});
it("keeps typed edits undoable but isolates externally loaded drafts",()=>{
  function Workspace(){
    const [value,setValue]=useState("old");
    return <><CreationDescription value={value} onChange={setValue}/><button onClick={()=>setValue("new")}>Switch draft</button></>;
  }
  render(<Workspace/>);
  fireEvent.change(field(),{target:{value:"changed"}});
  expect(button("Undo")).toBeEnabled();
  fireEvent.click(button("Undo"));
  expect(field()).toHaveValue("old");
  expect(button("Redo")).toBeEnabled();
  fireEvent.click(button("Switch draft"));
  expect(field()).toHaveValue("new");
  expect(button("Undo")).toBeDisabled();
  expect(button("Redo")).toBeDisabled();
});
it("supports toolbar arrow navigation and respects disabled mode",()=>{
  const change=jest.fn();
  const view=render(<CreationDescription value="first" onChange={change}/>);
  button("Bold").focus();
  fireEvent.keyDown(button("Bold"),{key:"End"});
  expect(button("Markdown help")).toHaveFocus();
  fireEvent.click(button("Markdown help"));
  expect(screen.getByText(/Select text to format/)).toBeVisible();
  view.rerender(<CreationDescription value="other" disabled onChange={change}/>);
  expect(field()).toBeDisabled();
  expect(button("Undo")).toBeDisabled();
  fireEvent.click(button("Bold"));
  expect(change).not.toHaveBeenCalled();
});
