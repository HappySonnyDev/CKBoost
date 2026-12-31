import "@testing-library/jest-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { LaunchDock, type Launch } from "../creation-launch-dock";

const txHash = "0x8c41ea85d9" + "1".repeat(36) + "dd9f2a1b3785c0a3f2";
const shortHash = "0x8c41ea85d9...dd9f2a1b3785c0a3f2";
const eventId = "nevent1" + "d".repeat(120) + "8j2p";
const campaignId = "0x" + "a".repeat(64);
const explorer = "https://example.test/transaction/";
const storage: Launch = {stage:"storage", detail:"Uploading campaign content…", minimized:false};
const props = {
  onCancel: jest.fn(), onCheck: jest.fn(), onContinue: jest.fn(), onMinimize: jest.fn(),
  editing:false, explorer,
};
const button = (name:string) => screen.getByRole("button", {name});

describe("Campaign launch progress", () => {
  beforeEach(()=>jest.clearAllMocks());

  it("only offers cancellation during active storage without a recorded transaction", () => {
    const view = render(<LaunchDock {...props} launch={storage}/>);
    fireEvent.click(button("Cancel"));
    expect(props.onCancel).toHaveBeenCalledTimes(1);
    view.rerender(<LaunchDock {...props} launch={{...storage, minimized:true}}/>);
    expect(button("Cancel")).toBeEnabled();
    for (const patch of [{error:"Failed"}, {txHash}, {stage:"wallet" as const, txHash}]) {
      view.rerender(<LaunchDock {...props} launch={{...storage, ...patch}}/>);
      expect(screen.queryByRole("button", {name:"Cancel"})).toBeNull();
    }
    view.rerender(<LaunchDock {...props} launch={storage} onCancel={undefined}/>);
    expect(screen.queryByRole("button", {name:"Cancel"})).toBeNull();
    expect(props.onContinue).not.toHaveBeenCalled();
  });

  it("explains how to reject an outstanding wallet request without clearing the publishing lock", () => {
    render(<LaunchDock {...props} launch={{...storage,stage:"wallet",minimized:true}}/>);
    fireEvent.click(button("Cancel"));
    expect(screen.getByRole("status")).toHaveTextContent("Reject the signature request in your wallet");
    expect(props.onCancel).not.toHaveBeenCalled();
    expect(props.onContinue).not.toHaveBeenCalled();
    fireEvent.click(button("Back"));
    expect(button("Cancel")).toBeEnabled();
  });

  it.each([false,true])("closes confirmed progress without losing the receipt (minimized %s)", minimized=>{
    const launch: Launch={...storage,stage:"confirmed",txHash,campaignId,minimized};
    const view=render(<LaunchDock {...props} launch={launch}/>);
    fireEvent.click(button("Close publishing progress"));
    expect(screen.queryByRole("region")).toBeNull();
    expect(props.onContinue).not.toHaveBeenCalled();
    fireEvent.click(button("Show receipt"));
    if(minimized) expect(props.onMinimize).toHaveBeenCalledTimes(1);
    view.rerender(<LaunchDock {...props} launch={{...launch,minimized:false}}/>);
    expect(button("Show full CKB transaction ID")).toHaveTextContent(shortHash);
    expect(screen.getByRole("link",{name:"View campaign"})).toBeVisible();
  });

  it("follows each supplied stage and keeps references and campaign links hidden until confirmation", () => {
    const view = render(<LaunchDock {...props} launch={storage}/>);
    const stages = ["storage", "wallet", "broadcast", "confirming"] as const;
    stages.forEach((stage, index)=>{
      const launch = {...storage, stage, campaignId, references:[{id:eventId, label:"Campaign cover"}]};
      view.rerender(<LaunchDock {...props} launch={launch}/>);
      expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", String(index));
      const steps = screen.getAllByRole("listitem");
      expect(steps[index]).toHaveAttribute("aria-current", "step");
      expect(screen.queryAllByText("Done")).toHaveLength(index);
      expect(screen.queryAllByText("Queued")).toHaveLength(3-index);
      expect(screen.getByText("In progress")).toBeVisible();
      expect(screen.queryByText("Nostr event IDs")).toBeNull();
      expect(screen.queryByText("View campaign")).toBeNull();
    });
  });

  it("keeps the original transaction available after minimizing, reopening, or encountering an error", () => {
    const launch: Launch = {...storage, stage:"confirming", txHash, error:"Could not check the saved transaction."};
    const view = render(<LaunchDock {...props} launch={launch}/>);
    expect(screen.getByRole("alert")).toHaveTextContent(launch.error!);
    expect(screen.getByText("Stopped")).toBeVisible();
    expect(screen.queryByText("In progress")).toBeNull();
    fireEvent.click(button("Minimize publishing progress"));
    expect(props.onMinimize).toHaveBeenCalledTimes(1);
    view.rerender(<LaunchDock {...props} launch={{...launch,minimized:true}}/>);
    expect(screen.queryByText("Check confirmation")).toBeNull();
    fireEvent.click(button("Expand publishing progress"));
    view.rerender(<LaunchDock {...props} launch={launch}/>);
    expect(screen.getByText(txHash)).toBeVisible();
    expect(screen.getByRole("link", {name:"View on Explorer"})).toHaveAttribute("href",explorer+txHash);
    fireEvent.click(button("Retry confirmation"));
    expect(props.onCheck).toHaveBeenCalledTimes(1);
    expect(props.onContinue).not.toHaveBeenCalled();
    expect(props.onCancel).not.toHaveBeenCalled();
  });

  it("expands each confirmed reference independently and selects the full ID on keyboard focus", () => {
    const references = [
      {label:"Campaign description", id:eventId},
      {label:"Campaign cover", id:"nevent1" + "e".repeat(120) + "5k9m"},
      {label:"Quest 1", id:"nevent1" + "f".repeat(120) + "3v7c"},
    ];
    render(<LaunchDock {...props} launch={{...storage,stage:"confirmed",txHash,campaignId,references}}/>);
    const links = screen.getAllByRole("link", {name:"View on Nostr"});
    expect(links).toHaveLength(3);
    references.forEach(({label,id}, index) => {
      expect(button(`Show full ${label}`)).toHaveTextContent(["nevent1…8j2p","nevent1…5k9m","nevent1…3v7c"][index]);
      expect(links[index]).toHaveAttribute("href", "https://njump.me/" + id);
    });
    expect(button("Show full CKB transaction ID")).toHaveTextContent(shortHash);
    expect(screen.getByRole("link", {name:"View on Explorer"})).toHaveAttribute("href", explorer + txHash);
    for (const {label, id} of [...references, {label:"CKB transaction ID", id:txHash}]) {
      const toggle = button(`Show full ${label}`);
      expect(toggle).toHaveAttribute("type", "button");
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByText(id)).toBeNull();
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      const full = screen.getByText(id);
      expect(full).toBeVisible();
      expect(toggle).toHaveAttribute("aria-controls",full.id);
      full.focus();
      expect(full).toHaveFocus();
      expect(window.getSelection()?.toString()).toBe(id);
      fireEvent.click(button(`Hide full ${label}`));
      expect(screen.queryByText(id)).toBeNull();
    }
    expect(props.onContinue).not.toHaveBeenCalled();
    expect(props.onCheck).not.toHaveBeenCalled();
  });

  describe("copy feedback", () => {
    const writeText = jest.fn();
    const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    beforeEach(() => {
      writeText.mockReset();
      Object.defineProperty(navigator, "clipboard", {value:{writeText},configurable:true});
    });
    afterEach(() => {
      if (previous) Object.defineProperty(navigator, "clipboard",previous);
      else Reflect.deleteProperty(navigator, "clipboard");
    });

    it("clears feedback when the publishing stage or transaction changes", async () => {
      const launch: Launch = {...storage, stage:"confirming", txHash};
      const view = render(<LaunchDock {...props} launch={launch}/>);
      fireEvent.click(button("Copy CKB transaction ID"));
      expect(await screen.findByText("Copied.")).toBeVisible();
      view.rerender(<LaunchDock {...props} launch={{...launch, stage:"confirmed"}}/>);
      expect(screen.queryByText("Copied.")).toBeNull();
      expect(screen.getByText(shortHash)).toBeVisible();

      writeText.mockRejectedValueOnce(new Error("Denied"));
      fireEvent.click(button("Copy CKB transaction ID"));
      expect(await screen.findByText(/Unable to copy/)).toBeVisible();
      const nextHash = "0x" + "2".repeat(64);
      view.rerender(<LaunchDock {...props} launch={{...launch, stage:"confirmed", txHash:nextHash}}/>);
      expect(screen.queryByText(/Unable to copy/)).toBeNull();
      expect(screen.queryByText(txHash)).toBeNull();
      expect(button("Show full CKB transaction ID")).toHaveAttribute("aria-expanded","false");
      fireEvent.click(button("Show full CKB transaction ID"));
      expect(screen.getByText(nextHash)).toBeVisible();
    });

    it("ignores a clipboard write that finishes after confirmation", async () => {
      let finish!: () => void;
      const pending = new Promise<void>(resolve => { finish = resolve; });
      writeText.mockReturnValueOnce(pending);
      const launch: Launch = {...storage, stage:"confirming", txHash};
      const view = render(<LaunchDock {...props} launch={launch}/>);
      fireEvent.click(button("Copy CKB transaction ID"));
      expect(writeText).toHaveBeenCalledWith(txHash);
      view.rerender(<LaunchDock {...props} launch={{...launch, stage:"confirmed"}}/>);
      await act(async () => { finish(); await pending; });
      expect(screen.queryByText("Copied.")).toBeNull();
      expect(screen.getByText("Campaign created · Under review")).toBeVisible();
    });

    it("displays and copies exact confirmed references and flags clipboard errors", async () => {
      writeText.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("Denied"));
      const launch: Launch = {...storage, stage:"confirmed", txHash, campaignId,
        references:[{label:"Campaign description",id:eventId}]};
      render(<LaunchDock {...props} launch={launch}/>);
      expect(screen.getByText("nevent1…8j2p")).toBeVisible();
      expect(screen.getByText(shortHash)).toBeVisible();
      expect(screen.getByText("Campaign created · Under review")).toBeVisible();
      expect(screen.getByText("Public listing depends on platform approval.")).toBeVisible();
      expect(screen.getByRole("link", {name:"View on Nostr"})).toHaveAttribute("href","https://njump.me/"+eventId);
      expect(screen.getByRole("link", {name:"View campaign"})).toHaveAttribute("href","/revamp/campaign/"+campaignId);
      fireEvent.click(button("Copy Campaign description"));
      expect(await screen.findByText("Copied.")).toBeVisible();
      expect(writeText).toHaveBeenCalledWith(eventId);
      fireEvent.click(button("Copy CKB transaction ID"));
      expect(await screen.findByText(/Unable to copy/)).toBeVisible();
      expect(writeText).toHaveBeenCalledWith(txHash);
      expect(screen.getByText(txHash)).toBeVisible();
      expect(screen.queryByText(eventId)).toBeNull();
      expect(screen.queryByText("Check confirmation")).toBeNull();
      fireEvent.click(button("Create another campaign"));
      expect(props.onContinue).toHaveBeenCalledTimes(1);
    });

    it("reveals the full local event on clipboard failure without linking out to a Nostr explorer", async () => {
      writeText.mockRejectedValueOnce(new Error("Denied"));
      render(<LaunchDock {...props} launch={{...storage,stage:"confirmed",localContent:true,
        references:[{label:"Quest 1",id:eventId}]}}/>);
      fireEvent.click(button("Copy Quest 1"));
      expect(await screen.findByText(/Unable to copy/)).toBeVisible();
      expect(writeText).toHaveBeenCalledWith(eventId);
      expect(screen.queryByRole("link")).toBeNull();
      const full = screen.getByText(eventId);
      expect(full).toBeVisible();
      full.focus();
      expect(window.getSelection()?.toString()).toBe(eventId);
      fireEvent.click(button("Hide full Quest 1"));
      expect(screen.queryByText(/Unable to copy/)).toBeNull();
    });
  });

  it("does not claim a new listing or invent Nostr references for an update without event IDs", () => {
    render(<LaunchDock {...props} editing launch={{...storage, stage:"confirmed",txHash}}/>);
    expect(screen.getByText("Changes confirmed")).toBeVisible();
    expect(screen.queryByText(/Under review/)).toBeNull();
    expect(screen.queryByText("Nostr event IDs")).toBeNull();
    expect(screen.queryByText("View campaign")).toBeNull();
    fireEvent.click(button("Reload campaign"));
    expect(props.onContinue).toHaveBeenCalledTimes(1);
  });
});

it("keeps local acceptance event IDs off public Nostr explorers", () => {
  render(<LaunchDock {...props} launch={{...storage,stage:"confirmed",txHash,localContent:true,references:[{label:"Quest 1",id:eventId}]}}/>);
  expect(screen.getByText("Local QA event IDs")).toBeVisible();
  fireEvent.click(button("Show full Quest 1"));
  expect(screen.getByText(eventId)).toBeVisible();
  expect(screen.queryByText("View on Nostr")).toBeNull();
  expect(screen.getByRole("link",{name:"View on Explorer"})).toHaveAttribute("href",explorer+txHash);
});

it("retries preparation only before submission and checks recorded transactions instead",()=>{
  const onRetry=jest.fn(), onCheck=jest.fn();
  const failed={...storage,error:"Network unavailable"};
  const dock=(hash?:string)=><LaunchDock {...props} onRetry={onRetry} onCheck={onCheck} launch={{...failed,txHash:hash}}/>;
  const view=render(dock());
  fireEvent.click(button("Retry"));
  expect(onRetry).toHaveBeenCalledTimes(1);
  view.rerender(dock(txHash));
  expect(screen.queryByRole("button",{name:"Retry"})).toBeNull();
  fireEvent.click(button("Retry confirmation"));
  expect(onRetry).toHaveBeenCalledTimes(1);
  expect(onCheck).toHaveBeenCalledTimes(1);
});

it.each(["broadcast","confirming"] as const)("does not retry a %s timeout without a hash",stage=>{
  render(<LaunchDock {...props} onRetry={jest.fn()} launch={{...storage,stage,error:"RPC timeout"}}/>);
  expect(screen.queryByRole("button",{name:"Retry"})).toBeNull();
});
