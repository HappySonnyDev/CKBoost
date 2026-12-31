import "@testing-library/jest-dom";
import {useState} from "react";
import {fireEvent, render, screen, waitFor} from "@testing-library/react";
import {readRewardCreationDraft, rewardCreationExample, rewardCreationStorageKey} from "@/lib/revamp/reward-creation";
import {findRewardScreen} from "@/lib/revamp/reward-preview-screens";
import {RewardPreviewModal} from "../reward-preview-ui";
import {RewardDiscoveryPreview} from "../reward-discovery-preview";
import {RewardCreationPreview} from "../reward-creation-preview";
import {RewardConclusionPreview} from "../reward-conclusion-preview";
import {RevampThemeProvider} from "../theme";

function DialogExample() {
  const [open, setOpen] = useState(false);
  return <>
    <button onClick={() => setOpen(true)}>Review</button>
    {open && <RewardPreviewModal title="Modal title" description="Optional description" onClose={() => setOpen(false)}>
      <p>Modal body</p>
      <button onClick={() => setOpen(false)}>Confirm</button>
    </RewardPreviewModal>}
  </>;
}

describe("Reward dialog focus", () => {
  it("uses the current wizard step and decorative checks in the Points review preview", () => {
    render(<RevampThemeProvider>
      <RewardConclusionPreview screen={findRewardScreen("review-points")} onClose={jest.fn()} onConclude={jest.fn()} />
    </RevampThemeProvider>);
    const progress = screen.getByRole("list", {name: "Campaign conclusion progress"});
    expect(progress.querySelectorAll('[data-complete="true"]')).toHaveLength(2);
    expect(progress).not.toHaveTextContent("✓");
    expect(screen.getByRole("button", {name: "Review"})).toHaveAttribute("aria-current", "step");
    fireEvent.click(screen.getByRole("button", {name: "Rewards"}));
    expect(progress.querySelectorAll('[data-complete="true"]')).toHaveLength(1);
    expect(screen.getByRole("button", {name: "Rewards"})).toHaveAttribute("aria-current", "step");
  });

  it("omits the description slot and does not steal focus from the next dialog", async () => {
    function Handoff() {
      const [step, setStep] = useState(0);
      return <>
        <button onClick={() => setStep(1)}>Open</button>
        {step > 0 && <RewardPreviewModal key={step} title={`Step ${step}`} onClose={() => setStep(0)}>
          <button onClick={() => setStep(2)}>Continue</button>
        </RewardPreviewModal>}
      </>;
    }
    render(<RevampThemeProvider><Handoff /></RevampThemeProvider>);
    const opener = screen.getByRole("button", {name:"Open"});
    opener.focus();
    fireEvent.click(opener);
    expect(screen.getByRole("dialog", {name:"Step 1"})).not.toHaveAttribute("aria-describedby");
    fireEvent.click(screen.getByRole("button", {name:"Continue"}));
    await screen.findByRole("dialog", {name:"Step 2"});
    expect(screen.getByRole("button", {name:"Close dialog"})).toHaveFocus();
  });

  it.each(["Escape", "Close dialog", "Confirm"])("restores the launcher on %s", async action => {
    render(<RevampThemeProvider><DialogExample /></RevampThemeProvider>);
    const opener = screen.getByRole("button", {name:"Review"});
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", {name:"Modal title"});
    expect(dialog).toHaveAccessibleDescription("Optional description");
    const close = screen.getByRole("button", {name:"Close dialog"});
    expect(close).toHaveFocus();
    if (action === "Escape") fireEvent.keyDown(close, {key:"Escape"});
    else fireEvent.click(screen.getByRole("button", {name:action}));
    await waitFor(() => expect(opener).toHaveFocus());
    expect(dialog).not.toBeInTheDocument();
  });
});

describe("Reward template preview", () => {
  const applied = "ckboost:reward-ui-applied-template:v1";
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it.each([null, "{broken"])("opens the same Build on CKB draft directly and via the picker with initial session %p", raw => {
    if (raw !== null) sessionStorage.setItem(applied, raw);
    const direct = render(<RevampThemeProvider><RewardCreationPreview screen={findRewardScreen("template-applied")} /></RevampThemeProvider>);
    expect(screen.getByLabelText("Campaign full description")).toHaveDisplayValue(/Fiber Testnet/);
    expect(screen.getByLabelText("Campaign rules")).toHaveDisplayValue(/original work/);
    fireEvent.click(screen.getByRole("button", {name:"Save as draft"}));
    const draft = readRewardCreationDraft(localStorage.getItem(rewardCreationStorageKey))?.draft;
    expect(draft).toMatchObject({title:"Build on CKB: Fiber Basics", reviewers:[], start:"", end:"", quests:[{points:"100",rewards:[]}]});
    expect(sessionStorage.getItem(applied)).toBe(raw);
    direct.unmount();
    render(<RevampThemeProvider><RewardDiscoveryPreview screen={findRewardScreen("choose-template")} onNavigate={jest.fn()} /></RevampThemeProvider>);
    fireEvent.click(screen.getByRole("button", {name:"Use template"}));
    expect(readRewardCreationDraft(sessionStorage.getItem(applied))?.draft).toEqual(draft);
  });

  it("keeps a valid Hackathon selection when opening the applied template screen", () => {
    const picker = render(<RevampThemeProvider><RewardDiscoveryPreview screen={findRewardScreen("choose-template")} onNavigate={jest.fn()} /></RevampThemeProvider>);
    fireEvent.click(screen.getByRole("radio", {name:/Hackathon/}));
    fireEvent.click(screen.getByRole("button", {name:"Use template"}));
    const raw = sessionStorage.getItem(applied);
    picker.unmount();
    render(<RevampThemeProvider><RewardCreationPreview screen={findRewardScreen("template-applied")} /></RevampThemeProvider>);
    expect(screen.getByLabelText("Campaign title")).toHaveValue("CKB Builder Hackathon");
    fireEvent.click(screen.getByRole("button", {name:"Save as draft"}));
    expect(readRewardCreationDraft(localStorage.getItem(rewardCreationStorageKey))?.draft).toEqual(readRewardCreationDraft(raw)?.draft);
    expect(sessionStorage.getItem(applied)).toBe(raw);
  });

  it("returns to the campaign button when the launching menu item is gone", async () => {
    const navigate = jest.fn();
    render(<RevampThemeProvider><RewardDiscoveryPreview screen={findRewardScreen("campaigns")} onNavigate={navigate} /></RevampThemeProvider>);
    const opener = screen.getByRole("button", {name:"Create campaign"});
    fireEvent.keyDown(opener, {key:"ArrowDown"});
    fireEvent.click(await screen.findByRole("menuitem", {name:"From template"}));
    const close = await screen.findByRole("button", {name:"Close dialog"});
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, {key:"Escape"});
    await waitFor(() => expect(opener).toHaveFocus());
    expect(sessionStorage.getItem(applied)).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });

  it.each([
    ["Build on CKB Campaign 1 quest · 1 rule", "Build on CKB: Fiber Basics", 1],
    ["Hackathon 2 quests · 2 rules", "CKB Builder Hackathon", 2],
  ] as const)("applies %s to a fresh campaign", (name, title, count) => {
    const navigate = jest.fn();
    render(<RevampThemeProvider><RewardDiscoveryPreview screen={findRewardScreen("choose-template")} onNavigate={navigate} /></RevampThemeProvider>);
    expect(screen.getAllByRole("radio")[0]).toBeChecked();
    fireEvent.click(screen.getByRole("radio", {name}));
    fireEvent.click(screen.getByRole("button", {name:"Use template"}));
    const draft = readRewardCreationDraft(sessionStorage.getItem(applied))?.draft;
    expect(draft?.title).toBe(title);
    expect(draft?.quests).toHaveLength(count);
    expect(draft?.rules?.split("\n")).toHaveLength(count);
    expect(draft?.reviewers).toEqual([]);
    expect(navigate).toHaveBeenCalledWith("template-applied");
  });

  it("keeps local template content but clears the schedule and reviewers in the applied copy", async () => {
    const draft = {...rewardCreationExample(), title:"Mine", start:"2026-01-01", end:"2026-01-02", rules:"One\nTwo"};
    const raw = JSON.stringify({name:"Saved template", draft});
    localStorage.setItem("ckboost:reward-ui-template:v1", raw);
    render(<RevampThemeProvider><RewardDiscoveryPreview screen={findRewardScreen("choose-template")} onNavigate={jest.fn()} /></RevampThemeProvider>);
    fireEvent.click(await screen.findByRole("radio", {name:"Saved template 1 quest · 2 rules"}));
    fireEvent.click(screen.getByRole("button", {name:"Use template"}));
    const next = readRewardCreationDraft(sessionStorage.getItem(applied))?.draft;
    expect(next?.title).toBe("Mine");
    expect(next?.quests).toEqual(draft.quests);
    expect(next?.start).toBeFalsy();
    expect(next?.end).toBeFalsy();
    expect(next?.reviewers).toEqual([]);
    expect(localStorage.getItem("ckboost:reward-ui-template:v1")).toBe(raw);
  });

  it("keeps the selection open when a new template cannot be applied", () => {
    const navigate = jest.fn();
    render(<RevampThemeProvider><RewardDiscoveryPreview screen={findRewardScreen("choose-template")} onNavigate={navigate} /></RevampThemeProvider>);
    fireEvent.click(screen.getByRole("radio", {name:/Hackathon/}));
    const storage = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage full", "QuotaExceededError");
    });
    try {
      fireEvent.click(screen.getByRole("button", {name:"Use template"}));
      expect(screen.getByRole("alert")).toHaveTextContent(/Check browser storage/);
      expect(screen.getByRole("radio", {name:/Hackathon/})).toBeChecked();
      expect(navigate).not.toHaveBeenCalled();
    } finally {
      storage.mockRestore();
    }
  });
});
