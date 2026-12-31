import "@testing-library/jest-dom";
import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CreationCategories } from "../creation-categories";

jest.mock("../theme",()=>({useRevampTheme:()=>({portalContainer:document.body,theme:"dark"})}));

const trigger = () => screen.getByRole("button", {name: "Campaign categories"});
const query = () => screen.findByRole("combobox", {name: "Search categories"});
const option = (name:string) => screen.getByRole("option", {name});
const searchFor = (input:HTMLElement, value:string) => fireEvent.change(input, {target:{value}});
const remove = (value:string) => screen.getByRole("button", {name:"Remove category "+value});
const labels = () => screen.getAllByRole("option").map(node=>node.textContent);

function Example({initial = [], suggestions = [], disabled = false, change}:{
  initial?:string[]; suggestions?:string[]; disabled?:boolean; change?:(labels:string[])=>void;
}) {
  const [values,setValues] = useState(initial);
  return <CreationCategories values={values} suggestions={suggestions} disabled={disabled}
    onChange={next=>{setValues(next);change?.(next);}}/>;
}

describe("Organizer category selector", () => {
  it("shows all topics, checks selected choices, filters without committing and restores the full list",async()=>{
    const change=jest.fn();
    render(<Example initial={["Fiber"]} change={change}/>);
    fireEvent.click(trigger());
    const search=await query();
    expect(search).toHaveFocus();
    expect(screen.getByRole("listbox")).toHaveAttribute("aria-multiselectable","true");
    const topics=["AI","Development","Education","Fiber","Hackathon"];
    expect(labels()).toEqual(topics);
    expect(option("Fiber")).toHaveAttribute("aria-selected","true");
    searchFor(search,"eDu");
    expect(labels()).toEqual(["Education"]);
    expect(option("Education")).toHaveAttribute("aria-selected","false");
    fireEvent.click(screen.getByRole("button",{name:"Clear category search"}));
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    expect(labels()).toEqual(topics);
    expect(change).not.toHaveBeenCalled();
    searchFor(search,"edu");
    fireEvent.click(option("Education"));
    expect(change).toHaveBeenLastCalledWith(["Fiber","Education"]);
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.click(trigger());
    expect(await query()).toHaveValue("");
    expect(option("Education")).toHaveAttribute("aria-selected","true");
    fireEvent.click(option("Education"));
    expect(change).toHaveBeenLastCalledWith(["Fiber"]);
    expect(remove("Fiber")).toBeVisible();
    fireEvent.click(remove("Fiber"));
    expect(change).toHaveBeenLastCalledWith([]);
    expect(screen.getByText("Select categories")).toBeVisible();
    expect(trigger()).toHaveFocus();
  });

  it("opens from the keyboard, wraps across options, selects on Enter and cancels on Escape",async()=>{
    const change=jest.fn();
    render(<Example change={change}/>);
    fireEvent.keyDown(trigger(),{key:"ArrowDown"});
    const search=await query();
    fireEvent.keyDown(search,{key:"ArrowUp"});
    expect(search).toHaveAttribute("aria-activedescendant",option("Hackathon").id);
    fireEvent.keyDown(search,{key:"ArrowDown"});
    expect(search).toHaveAttribute("aria-activedescendant",option("AI").id);
    fireEvent.keyDown(search,{key:"Enter"});
    expect(change).toHaveBeenLastCalledWith(["AI"]);
    await waitFor(()=>expect(trigger()).toHaveFocus());
    fireEvent.click(trigger());
    const next=await query();
    searchFor(next,"new label");
    fireEvent.keyDown(next,{key:"Escape"});
    await waitFor(()=>expect(trigger()).toHaveFocus());
    expect(change).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("deduplicates scoped suggestions and comma-separated free text, without adding partial IME input",async()=>{
    const change=jest.fn();
    render(<Example initial={["Fiber"]} suggestions={["AI","Privacy","privacy"," fiber "]} change={change}/>);
    fireEvent.click(trigger());
    const search=await query();
    expect(labels()).toEqual(["AI","Development","Education","Fiber","Hackathon","Privacy"]);
    searchFor(search,"FIBER, Privacy, 学习, privacy, ,学习");
    expect(screen.getByRole("status")).toHaveTextContent("No matching categories");
    fireEvent.keyDown(search,{key:"Enter",isComposing:true});
    expect(change).not.toHaveBeenCalled();
    fireEvent.click(option("Add “Privacy, 学习”"));
    expect(change).toHaveBeenCalledWith(["Fiber","Privacy","学习"]);
    fireEvent.click(trigger());
    searchFor(await query(),"Privacy, fiber,");
    expect(await query()).toHaveValue("");
    expect(option("Privacy")).toHaveAttribute("aria-selected","true");
    expect(change).toHaveBeenCalledTimes(1);
  });

  it("closes on an outside click without committing the search",async()=>{
    const change=jest.fn();
    render(<Example change={change}/>);
    fireEvent.click(trigger());
    searchFor(await query(),"No such category");
    await waitFor(()=>expect(screen.getByRole("status")).toBeVisible());
    fireEvent.pointerDown(document.body,{pointerType:"mouse"});
    await waitFor(()=>expect(screen.queryByRole("listbox")).toBeNull());
    expect(change).not.toHaveBeenCalled();
  });

  it("preserves visible labels while disabled and offers no mutation controls",()=>{
    const change=jest.fn();
    render(<Example initial={["Fiber","Education"]} disabled change={change}/>);
    expect(trigger()).toBeDisabled();
    expect(screen.getByText("Fiber")).toBeVisible();
    expect(screen.getByText("Education")).toBeVisible();
    expect(screen.queryByRole("button",{name:/Remove category/})).toBeNull();
    fireEvent.click(trigger());
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(change).not.toHaveBeenCalled();
  });
});

it("creates custom tags with space or comma and keeps focus for the next tag", async () => {
  const change = jest.fn();
  render(<Example change={change}/>);
  fireEvent.click(trigger());
  const search = await query();
  searchFor(search,"Dev");
  fireEvent.keyDown(search,{key:" "});
  expect(change).toHaveBeenLastCalledWith(["Dev"]);
  expect(search).toHaveFocus();
  searchFor(search,"学习");
  fireEvent.keyDown(search,{key:",",isComposing:true});
  expect(change).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(search,{key:","});
  expect(change).toHaveBeenLastCalledWith(["Dev","学习"]);
  searchFor(search,"dev AI ai ");
  expect(change).toHaveBeenLastCalledWith(["Dev","学习","AI"]);
  expect(search).toHaveValue("");
});
