import "@testing-library/jest-dom";
import {useState} from "react";
import {fireEvent, render, screen} from "@testing-library/react";
import {DescriptionEditor} from "../description-editor";
import {ContributorRichText} from "../contributor-rich-text";

function Editor({initial="Hello CKB"}:{initial?:string}){
  const [value,setValue]=useState(initial);
  return <DescriptionEditor aria-label="Full description" value={value} onValueChange={setValue}/>;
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
  expect(field()).toHaveValue("Hello _CKB_");
  fireEvent.click(button("Italic"));
  expect(field()).toHaveValue("Hello CKB");
});
it.each([["Align left","left"],["Align center","center"],["Align right","right"],["Justify","justify"]])("applies %s to a paragraph and keeps inline Markdown editable", (action,align)=>{
  render(<Editor/>);
  select(6,9);
  fireEvent.click(button(action));
  const paragraph=(text:string)=>align==="left"?text:`<p align="${align}">${text}</p>`;
  expect(field()).toHaveValue(paragraph("Hello CKB"));
  fireEvent.click(button("Bold"));
  expect(field()).toHaveValue(paragraph("Hello **CKB**"));
  const {container}=render(<ContributorRichText content={field().value}/>);
  if(align!=="left") expect(container.querySelector("p")).toHaveStyle({textAlign:align});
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
  fireEvent.click(button("Increase indent"));
  expect(field()).toHaveValue("  - one\n  - two\nthree");
  fireEvent.click(button("Decrease indent"));
  expect(field()).toHaveValue("- one\n- two\nthree");
});
it("opens the link editor at the selection and restores focus on cancel",()=>{
  render(<Editor/>);
  select(6,9);
  fireEvent.keyDown(field(),{key:"k",metaKey:true});
  expect(screen.getByLabelText("Link text")).toHaveValue("CKB");
  fireEvent.keyDown(screen.getByLabelText("Link URL"),{key:"Escape"});
  expect(field()).toHaveFocus();
  expect(field()).toHaveValue("Hello CKB");
  fireEvent.click(button("Insert image"));
  expect(screen.getByLabelText("Alt text")).toHaveValue("CKB");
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
  fireEvent.click(button("Undo edit"));
  expect(field()).toHaveValue("Hello CKB");
});
it("keeps typed edits undoable but isolates externally loaded drafts",()=>{
  function Workspace(){
    const [value,setValue]=useState("old");
    return <><DescriptionEditor aria-label="Full description" value={value} onValueChange={setValue}/><button onClick={()=>setValue("new")}>Switch draft</button></>;
  }
  render(<Workspace/>);
  fireEvent.change(field(),{target:{value:"changed"}});
  expect(button("Undo edit")).toBeEnabled();
  fireEvent.click(button("Undo edit"));
  expect(field()).toHaveValue("old");
  expect(button("Redo edit")).toBeEnabled();
  fireEvent.click(button("Switch draft"));
  expect(field()).toHaveValue("new");
  expect(button("Undo edit")).toBeDisabled();
  expect(button("Redo edit")).toBeDisabled();
});
it("supports toolbar arrow navigation and respects disabled mode",()=>{
  const change=jest.fn();
  const view=render(<DescriptionEditor aria-label="Full description" value="first" onValueChange={change}/>);
  button("Bold").focus();
  fireEvent.keyDown(button("Bold"),{key:"End"});
  expect(button("Formatting help")).toHaveFocus();
  fireEvent.click(button("Formatting help"));
  expect(screen.getByText(/Select text to format/)).toBeVisible();
  view.rerender(<DescriptionEditor aria-label="Full description" value="other" disabled onValueChange={change}/>);
  expect(field()).toBeDisabled();
  expect(button("Undo edit")).toBeDisabled();
  fireEvent.click(button("Bold"));
  expect(change).not.toHaveBeenCalled();
});
