import "@testing-library/jest-dom";
import { randomUUID } from "node:crypto";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { newCreationModel, newCreationQuest } from "@/lib/revamp/creation-model";
import { saveCreationDraft, saveCreationTemplate } from "@/lib/revamp/creation-store";
import { HomeCreateMenu } from "../home-create-menu";
import { RevampThemeProvider } from "../theme";

const menu = (scope = "account-1") =>
  <RevampThemeProvider><HomeCreateMenu key={scope} scope={scope} /></RevampThemeProvider>;

async function openChooser() {
  const trigger = screen.getByRole("button", {name: "Create campaign"});
  fireEvent.keyDown(trigger, {key:"ArrowDown"});
  expect(await screen.findByRole("menuitem", {name:"Blank campaign"})).toHaveAttribute("href", "/revamp/campaigns/new#blank");
  fireEvent.click(screen.getByRole("menuitem", {name:"From template"}));
  await screen.findByRole("dialog", {name:"Choose a campaign template"});
  return trigger;
}

describe("homepage campaign creation", () => {
  beforeAll(() => Object.defineProperty(crypto, "randomUUID", {configurable:true, value:randomUUID}));
  beforeEach(() => localStorage.clear());

  it("goes straight to creation when this account has no templates", () => {
    saveCreationDraft("account-1", "existing", newCreationModel(), true);
    saveCreationTemplate("account-2", "Private", newCreationModel());
    render(menu());
    expect(screen.getByRole("link", {name:"Create campaign"})).toHaveAttribute("href", "/revamp/campaigns/new#blank");
    expect(screen.queryByRole("button", {name:"Create campaign"})).not.toBeInTheDocument();
  });

  it("shows actual counts and switches the selected local ID without putting contents in the URL", async () => {
    const first = saveCreationTemplate("account-1", "Hackathon", {...newCreationModel(),rules:["One","Two"],quests:[newCreationQuest(1),newCreationQuest(2)]});
    const second = saveCreationTemplate("account-1", "Build on CKB", {...newCreationModel(),rules:["One"]});
    render(menu());
    const trigger = await openChooser();
    const href = () => screen.getByRole("link", {name:"Use template"}).getAttribute("href");
    expect(screen.getByRole("radio", {name:/Build on CKB 1 quest · 1 rule/})).toBeChecked();
    expect(href()).toBe("/revamp/campaigns/new#template=" + second.id);
    fireEvent.click(screen.getByRole("radio", {name:/Hackathon 2 quests · 2 rules/}));
    expect(screen.getByRole("radio", {name:/Hackathon/})).toBeChecked();
    expect(href()).toBe("/revamp/campaigns/new#template=" + first.id);
    fireEvent.click(screen.getByRole("button", {name:"Close modal"}));
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("dismisses the choice immediately when switching accounts", async () => {
    saveCreationTemplate("account-1", "Private", newCreationModel());
    const view = render(menu());
    await openChooser();
    view.rerender(menu("account-2"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText("Private")).not.toBeInTheDocument();
    expect(screen.getByRole("link", {name:"Create campaign"})).toBeInTheDocument();
  });

  it("keeps focus inside the chooser and returns it to Create campaign on Escape", async () => {
    saveCreationTemplate("account-1", "Build on CKB Campaign", newCreationModel());
    render(menu());
    const trigger = await openChooser();
    const close = screen.getByRole("button", {name:"Close modal"});
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, {key:"Tab", shiftKey:true});
    const apply = screen.getByRole("link", {name:"Use template"});
    expect(apply).toHaveFocus();
    fireEvent.keyDown(apply, {key:"Tab"});
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, {key:"Escape"});
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
