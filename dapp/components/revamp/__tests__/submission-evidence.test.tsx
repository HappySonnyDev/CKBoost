import { fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { SafeEvidenceValue, SubmissionNostrEvidence, SubmissionResponseFields } from "../submission-evidence";

describe("safe submission evidence", () => {
  it("uses the complete event reference and only marks successful Nostr reads as verified", () => {
    const neventId = "nevent1" + "q".repeat(220);
    const event = {neventId, eventId: "a".repeat(64)};
    const page = render(<SubmissionNostrEvidence events={[event]} />);
    expect(screen.getByText("Storage verified")).toBeVisible();
    expect(screen.getByText(neventId)).toHaveAttribute("title", neventId);
    expect(screen.getByRole("button", {name: "Copy event ID"})).toBeEnabled();
    const link = screen.getByRole("link", {name: "Open on njump.me"});
    expect(link).toHaveAttribute("href", `https://njump.me/${neventId}`);
    expect(link).toHaveAttribute("rel", "noopener noreferrer");

    page.rerender(<SubmissionNostrEvidence events={[{neventId}]} />);
    expect(screen.queryByText("Storage verified")).not.toBeInTheDocument();
    page.rerender(<SubmissionNostrEvidence events={[event, {neventId: "invalid/url", error: "Could not load"}]} />);
    expect(screen.getByText("Unavailable")).toBeVisible();
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.queryByText("Storage verified")).not.toBeInTheDocument();
  });
  it("renders only safe formatting and never loads external resources from submitted HTML", () => {
    const {container} = render(<SafeEvidenceValue value={'<p onclick="evil()"><strong>Proof</strong><a href="javascript:evil()">bad</a><img src="https://example.test/receipt.png" alt="Receipt" onerror="evil()"><script>evil()</script></p>'} />);
    expect(container.querySelector("strong")).toHaveTextContent("Proof");
    expect(container.querySelector("script,img,[onclick],[onerror]")).toBeNull();
    expect(container.textContent).not.toContain("evil()");
    expect(screen.getByRole("link", {name: "Receipt"})).toHaveAttribute("href", "https://example.test/receipt.png");
  });
  it("renders plain source examples literally and keeps direct image URLs opt-in", () => {
    const source = "Example: <b>literal</b> &amp; **text**";
    const {container, rerender} = render(<SafeEvidenceValue value={source} />);
    expect(container.textContent).toBe(source);
    rerender(<SafeEvidenceValue value="https://example.test/image.png" type="image" />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByRole("link")).toHaveAttribute("href", "https://example.test/image.png");
  });
  it("copies readable legacy answers with URLs and line breaks separately from the reviewer's instructions", async () => {
    const before = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const writeText = jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("Blocked"));
    Object.defineProperty(navigator, "clipboard", {value: {writeText}, configurable: true});
    try {
      const quest = {sub_tasks: [{title: "Proof", type: "link", description: "<p><strong>Share proof</strong></p>"}, {title: "Optional"}]};
      const response = '<p>Code: <a href="https://example.test/project">Fiber</a><br>@alice</p><ol><li>Send</li><li>Verify</li></ol>';
      const content = JSON.stringify({format:"json", version:"1.0", timestamp:1, subtasks:[{title:"Untrusted title", response}]});
      const page = render(<SubmissionResponseFields quest={quest} content={content} />);
      expect(page.container.querySelector("strong")).toHaveTextContent("Share proof");
      expect(screen.getByRole("link", {name: "Fiber"})).toHaveAttribute("href", "https://example.test/project");
      expect(screen.getAllByRole("listitem")).toHaveLength(2);
      expect(screen.queryByRole("button", {name: "Copy response 2"})).toBeNull();
      const copy = screen.getByRole("button", {name: "Copy response 1"});
      fireEvent.click(copy);
      expect(await screen.findByRole("status")).toHaveTextContent("Copied");
      expect(writeText).toHaveBeenCalledWith("Code: Fiber (https://example.test/project)\n@alice\n\n1. Send\n2. Verify");
      fireEvent.click(copy);
      expect(await screen.findByRole("alert")).toHaveTextContent("Copy unavailable");
    } finally {
      if (before) Object.defineProperty(navigator, "clipboard", before);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });
  it("does not turn unsafe URL schemes into links", () => {
    const {container} = render(<SafeEvidenceValue value="javascript:alert(1)" />);
    expect(container.querySelector("a")).toBeNull();
  });
  it("renders validated evidence links with an isolated browsing context", () => {
    render(<SafeEvidenceValue value="https://example.com/proof" />);
    expect(screen.getByRole("link")).toHaveAttribute("rel", "noopener noreferrer");
  });
  it("uses the campaign's field order, labels and descriptions even when submitted metadata disagrees", () => {
    const quest = {sub_tasks: [
      {title: "Transaction explorer link", type: "url", description: "Share the return payment."},
      {title: "Explain the return route", type: "text"},
      {title: "Public handle", type: "telegram", proof_required: "Your username"},
    ]};
    const link = "https://example.com/transaction/" + "a".repeat(180);
    const content = JSON.stringify({format: "json", version: "1.0", timestamp: 1, subtasks: [
      {title: "Wrong title", type: "text", response: link},
      {title: "Wrong title", description: "Fake instructions", type: "url", response: "   "},
      {title: "Wrong title", response: "@tester"},
    ]});
    render(<SubmissionResponseFields quest={quest} heading={<strong>Quest 2</strong>} content={content}/>);
    expect(screen.getByRole("heading", {name: "Subtask responses"})).toBeVisible();
    const fields = screen.getAllByRole("group", {name: /^Response \d+$/}).map(element => within(element));
    expect(fields).toHaveLength(3);
    for (const [index, task] of quest.sub_tasks.entries()) {
      expect(fields[index].getByText(`0${index + 1}`)).toBeVisible();
      expect(fields[index].getByRole("heading", {name: task.title})).toBeVisible();
    }
    expect(fields[0].getByText("Link")).toBeVisible();
    expect(fields[0].getByText("Share the return payment.")).toBeVisible();
    expect(fields[0].getByRole("link", {name: link})).toHaveAttribute("href", link);
    expect(fields[1].getByText("Text")).toBeVisible();
    expect(fields[1].getByText("No response submitted")).toBeVisible();
    expect(fields[2].getByText("Social")).toBeVisible();
    expect(fields[2].getByText("Your username")).toBeVisible();
    expect(fields[2].getByText("@tester")).toBeVisible();
    expect(screen.queryByText(/Wrong title|Fake instructions/)).toBeNull();
  });
  it("keeps the original question visible when there is no response", () => {
    render(<SubmissionResponseFields quest={{sub_tasks: [{title: "Optional proof"}]}} content="" />);
    expect(screen.getByText("Optional proof")).toBeVisible();
    expect(screen.getByText("No response submitted")).toBeVisible();
  });
  it("keeps unconfigured and extra responses readable without trusting their question or file type", () => {
    const content = JSON.stringify({format: "json", version: "1", timestamp: 1, subtasks: [
      {title: "Injected prompt", type: "image", response: "https://example.com/proof"},
      {title: "Injected prompt", type: "url", response: "javascript:alert(1)"},
    ]});
    const {rerender} = render(<SubmissionResponseFields content={content}/>);
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByRole("link")).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText("javascript:alert(1)")).toBeVisible();
    expect(screen.queryByText("Injected prompt")).toBeNull();
    rerender(<SubmissionResponseFields quest={{sub_tasks: [{title: "Link proof", type: "url"}]}} content={content}/>);
    expect(screen.getByRole("heading", {name: "Additional response"})).toBeVisible();
    expect(screen.queryByText("Injected prompt")).toBeNull();
    rerender(<SubmissionResponseFields content="A legacy response"/>);
    expect(screen.getByText("A legacy response")).toBeVisible();
  });

  it("uses revocable Blob downloads for active inline file formats without embedding them", () => {
    const create = jest.fn().mockReturnValue("blob:submitted-file");
    const revoke = jest.fn();
    Object.defineProperty(URL, "createObjectURL", {value: create, configurable: true});
    Object.defineProperty(URL, "revokeObjectURL", {value: revoke, configurable: true});
    const file = JSON.stringify({format: "ckboost-file", name: "proof.svg", type: "image/svg+xml", size: 5, data_url: "data:image/svg+xml;base64,PHN2Zz4="});
    const {container, rerender, unmount} = render(<SafeEvidenceValue value={file} />);
    expect(screen.getByRole("link")).toHaveAttribute("download", "proof.svg");
    expect(screen.getByRole("link")).toHaveAttribute("href", "blob:submitted-file");
    expect(container.querySelector("img,iframe,object,svg")).toBeNull();
    expect(create.mock.calls[0][0].type).toBe("application/octet-stream");
    create.mockReturnValueOnce("blob:replacement");
    const image = JSON.stringify({format:"ckboost-file", name:"proof.png", type:"image/png", size:8, data_url:"data:image/png;base64,iVBORw0KGgo="});
    rerender(<SafeEvidenceValue value={image} />);
    expect(revoke).toHaveBeenCalledWith("blob:submitted-file");
    expect(screen.getByRole("link")).toHaveAttribute("href", "blob:replacement");
    expect(screen.getByRole("img")).toHaveAttribute("src", "blob:replacement");
    unmount();
    expect(revoke).toHaveBeenCalledWith("blob:replacement");
  });
});
