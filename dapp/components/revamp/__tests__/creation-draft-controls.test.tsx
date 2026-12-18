import "@testing-library/jest-dom";
import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { newCreationModel } from "@/lib/revamp/creation-model";
import {
  CreationDraftDialog, CreationTemplatesMenu, LeaveCampaignDialog, SaveTemplateDialog,
} from "../creation-draft-controls";

jest.mock("../theme",()=>({useRevampTheme:()=>({portalContainer:document.body,theme:"dark"})}));

const button = (name:string) => screen.getByRole("button", {name});
const draft = {id:"1", title:"Build on CKB Campaign", updatedAt:Date.now(), saved:newCreationModel()};
const second = {id:"2", title:"Community onboarding", updatedAt:Date.now(), autosaved:newCreationModel()};

describe("Campaign draft controls", () => {
  it("only requests a replacement when the selected draft is explicitly resumed", () => {
    const onResume = jest.fn(), onClose = jest.fn();
    render(<CreationDraftDialog drafts={[draft, second]} disabled={false} onResume={onResume} onClose={onClose}/>);
    expect(screen.getByRole("radio", {name:/Build on CKB Campaign/})).toBeChecked();
    expect(screen.getByText(/^Last saved today at/)).toBeVisible();
    fireEvent.click(screen.getByRole("radio", {name:/Community onboarding/}));
    expect(screen.getByText(/^Autosaved today at/)).toBeVisible();
    expect(onResume).not.toHaveBeenCalled();
    fireEvent.click(button("Resume editing"));
    expect(onResume).toHaveBeenCalledWith(second);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not resume when permission expires or the selected record disappears", () => {
    const props = {onResume:jest.fn(), onClose:jest.fn()};
    const view = render(<CreationDraftDialog {...props} drafts={[draft]} disabled/>);
    expect(button("Resume editing")).toBeDisabled();
    view.rerender(<CreationDraftDialog {...props} drafts={[second]} disabled={false}/>);
    expect(button("Resume editing")).toBeDisabled();
    view.rerender(<CreationDraftDialog {...props} drafts={[]} disabled={false}/>);
    expect(screen.getByText(/No drafts saved/)).toBeVisible();
    fireEvent.click(button("Close dialog"));
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(props.onResume).not.toHaveBeenCalled();
  });

  it("allows saving a campaign template but disables applying templates for existing campaigns", async () => {
    const onUse = jest.fn(), onSave = jest.fn();
    render(<CreationTemplatesMenu disabled={false} canApply={false} onUse={onUse} onSave={onSave}/>);
    fireEvent.keyDown(button("Templates"), {key:"Enter"});
    const use = await screen.findByRole("menuitem", {name:"Use existing template"});
    expect(use).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(use);
    expect(onUse).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("menuitem", {name:"Save current as template"}));
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("uses the compact menu and restores focus to its trigger after the template dialog closes", async () => {
    function Example() {
      const [open, setOpen] = useState(false);
      return <>
        <CreationTemplatesMenu compact disabled={false} canApply onSave={()=>setOpen(true)} onUse={jest.fn()}/>
        {open && <SaveTemplateDialog initialName="" disabled={false} onSave={jest.fn()} onClose={()=>setOpen(false)}/>}
      </>;
    }
    render(<Example/>);
    const trigger = button("More actions");
    trigger.focus();
    fireEvent.keyDown(trigger, {key:"Enter"});
    expect(await screen.findByRole("menuitem", {name:"Use template"})).toBeVisible();
    const item = screen.getByRole("menuitem", {name:"Save as template"});
    act(()=>item.focus());
    fireEvent.click(item);
    const dialog = await screen.findByRole("dialog");
    await waitFor(()=>expect(dialog).toContainElement(document.activeElement as HTMLElement));
    fireEvent.keyDown(dialog, {key:"Escape"});
    await waitFor(()=>expect(trigger).toHaveFocus());
  });

  it("requires a nonblank name, trims it, and preserves input and errors when saving fails", () => {
    const onSave = jest.fn().mockImplementationOnce(()=>{throw new Error("Not enough storage.");});
    render(<SaveTemplateDialog initialName="Hackathon" disabled={false} onClose={jest.fn()} onSave={onSave}/>);
    const name = screen.getByLabelText("Template name");
    expect(name).toHaveValue("Hackathon");
    fireEvent.change(name, {target:{value:"  "}});
    expect(button("Save template")).toBeDisabled();
    fireEvent.change(name, {target:{value:"  Build  "}});
    fireEvent.click(button("Save template"));
    expect(onSave).toHaveBeenCalledWith("Build");
    expect(screen.getByRole("alert")).toHaveTextContent("Not enough storage.");
    expect(name).toHaveValue("  Build  ");
    fireEvent.change(name, {target:{value:"New template"}});
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(button("Save template"));
    expect(onSave).toHaveBeenLastCalledWith("New template");
  });

  it("blocks saving after loss of edit access, even if a form submit is sent", () => {
    const onSave = jest.fn();
    render(<SaveTemplateDialog initialName="Build" disabled onClose={jest.fn()} onSave={onSave}/>);
    expect(button("Save template")).toBeDisabled();
    const field = screen.getByLabelText("Template name");
    expect(field).toBeDisabled();
    fireEvent.submit(field.closest("form")!);
    expect(onSave).not.toHaveBeenCalled();
  });

  it.each([
    ["Close dialog", "onClose"],
    ["Do not save", "onDiscard"],
    ["Save draft and exit", "onSave"],
  ])("invokes only the intended action for %s", (label, action) => {
    const props = {onClose:jest.fn(), onDiscard:jest.fn(), onSave:jest.fn()};
    render(<LeaveCampaignDialog {...props} disabled={false}/>);
    fireEvent.click(button(label));
    for (const [name, handler] of Object.entries(props)) {
      expect(handler).toHaveBeenCalledTimes(name === action ? 1 : 0);
    }
  });
});
