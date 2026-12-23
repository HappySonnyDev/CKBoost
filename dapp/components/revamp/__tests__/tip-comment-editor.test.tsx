/** @jest-environment-options {"url": "http://localhost:9014/"} */
import "@testing-library/jest-dom";
import {useState} from "react";
import {act, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {decodeAvatar, exportAvatar} from "@/lib/revamp/avatar-crop";
import {identifyCrop} from "@/lib/profile/avatar";
import {validSocialText} from "@/scripts/qa-host/storage/social-schema.mjs";
import {TipCommentEditor, TipCommentText} from "../tip-comment-editor";

jest.mock("@/lib/revamp/avatar-crop", () => ({decodeAvatar: jest.fn(), exportAvatar: jest.fn()}));
jest.mock("@/lib/profile/avatar", () => ({...jest.requireActual("@/lib/profile/avatar"), identifyCrop: jest.fn()}));

const digest = "a".repeat(64);
const photo = "/revamp/qa/avatar/" + digest;
const field = () => screen.getByRole("textbox", {name: "Comment"}) as HTMLTextAreaElement;
const button = (name: string) => screen.getByRole("button", {name});
const click = (name: string) => fireEvent.click(button(name));
const type = (value: string) => fireEvent.change(field(), {target: {value}});
const send = jest.fn();

function Example({initial = "", busy = false, disabled = false} = {}) {
  const [value, setValue] = useState(initial);
  return <TipCommentEditor value={value} onChange={setValue} onSend={() => send(value)} busy={busy} disabled={disabled}/>;
}

beforeEach(() => jest.clearAllMocks());

it("formats, clears, undoes and redoes selections using the shared signed text format", () => {
  render(<Example initial="Hello"/>);
  field().setSelectionRange(0, 5);
  click("Bold");
  expect(field()).toHaveValue("**Hello**");
  expect([field().selectionStart, field().selectionEnd]).toEqual([2, 7]);
  click("Undo edit");
  expect(field()).toHaveValue("Hello");
  click("Redo edit");
  click("Clear formatting");
  expect(field()).toHaveValue("Hello");
  fireEvent.keyDown(field(), {key: "u", metaKey: true});
  expect(field()).toHaveValue("++Hello++");
  click("Align center");
  expect(field()).toHaveValue("{center} ++Hello++");
  expect(validSocialText(field().value)).toBe(true);
  click("Align left");
  click("Clear formatting");
  expect(field()).toHaveValue("Hello");
  click("Bulleted list");
  expect(field()).toHaveValue("- Hello");
  click("Numbered list");
  expect(field()).toHaveValue("1. Hello");
  click("Send comment");
  expect(send).toHaveBeenCalledWith("1. Hello");
});

it("requires a nonempty safe draft, guards repeated shortcuts and locks while signing or disconnected", () => {
  const {rerender} = render(<Example/>);
  expect(button("Send comment")).toBeDisabled();
  expect(field()).toHaveAttribute("maxlength", "2000");
  for (const invalid of [" ", "<style>", "[x](http://example.org)", "![x](https://external.test/a.png)"]) {
    type(invalid);
    expect(button("Send comment")).toBeDisabled();
    fireEvent.keyDown(field(), {ctrlKey: true, key: "Enter"});
  }
  expect(send).not.toHaveBeenCalled();
  type("Nice 👋");
  fireEvent.keyDown(field(), {ctrlKey: true, key: "Enter", repeat: true});
  fireEvent.keyDown(field(), {ctrlKey: true, key: "Enter", isComposing: true});
  expect(send).not.toHaveBeenCalled();
  fireEvent.keyDown(field(), {ctrlKey: true, key: "Enter"});
  expect(send).toHaveBeenCalledTimes(1);
  rerender(<Example busy/>);
  expect(button("Send comment")).toBeDisabled();
  expect(field()).toBeDisabled();
  rerender(<Example disabled/>);
  expect(button("Insert image")).toBeDisabled();
  expect(field()).toBeDisabled();
});

it("keeps the original draft if formatting would exceed the limit", () => {
  render(<Example initial={"x".repeat(2000)}/>);
  click("Italic");
  expect(field().value).toHaveLength(2000);
  expect(screen.getByRole("alert")).toHaveTextContent("2,000");
});

it("does not restore a submitted draft via undo", () => {
  function Parent() {
    const [value, setValue] = useState("");
    return <TipCommentEditor value={value} onChange={setValue} onSend={() => setValue("")} busy={false} disabled={false}/>;
  }
  render(<Parent/>);
  type("draft");
  type("ready");
  click("Send comment");
  fireEvent.keyDown(field(), {ctrlKey: true, key: "z"});
  expect(field()).toHaveValue("");
  expect(button("Undo edit")).toBeDisabled();
});

it("inserts only credential-free HTTPS links and keeps a keyboard-accessible toolbar", () => {
  render(<Example initial="Project"/>);
  fireEvent.keyDown(button("Bold"), {key: "End"});
  expect(button("Formatting help")).toHaveFocus();
  field().setSelectionRange(0, 7);
  click("Insert link");
  const url = screen.getByRole("textbox", {name: "Link URL"});
  for (const value of ["http://example.org", "https://user@example.org", "javascript:void(0)", "//invalid.test"]) {
    fireEvent.change(url, {target: {value}});
    expect(button("Insert")).toBeDisabled();
  }
  fireEvent.change(url, {target: {value: "https://example.org/a(b)"}});
  click("Insert");
  expect(field()).toHaveValue("[Project](https://example.org/a%28b%29)");
});

it("renders rich text, lists, and only the permitted local image and HTTPS links", () => {
  const {container} = render(<TipCommentText text={"{right} ++hello++ **world** _note_ ~~old~~\n\n- item\n\n[link](https://example.org) ![photo](" + photo + ")"}/>);
  expect(container.querySelector("p")).toHaveStyle("text-align: right");
  for (const [tag, text] of [["u","hello"],["strong","world"],["em","note"],["del","old"],["li","item"]]) {
    expect(container.querySelector(tag)).toHaveTextContent(text);
  }
  const link = screen.getByRole("link", {name: "link"});
  expect(link).toHaveAttribute("href", "https://example.org/");
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
  const image = screen.getByRole("img", {name: "photo"});
  expect(image).toHaveAttribute("src", photo);
  expect(image).toHaveAttribute("referrerpolicy", "no-referrer");
});

it.each([
  '<img src="https://tracking.test/"><script>alert(1)</script>',
  "[click](javascript:alert)", "![alt](//remote.example)", "![photo](https://example.org/image)",
  "![error](" + photo + "?extra)", "![x](data:image/png;base64,test)", "[evil](https://login@example.com)",
  "[ref][key]\n[key]: https://example.com", "[a](file:///etc/test)", "[e](https://example.org\\path)",
])("renders unsupported source as text without opening a network path: %s", text => {
  const {container} = render(<TipCommentText text={text}/>);
  expect(container.querySelector("a,img,script,iframe")).toBeNull();
  expect(container.textContent).toBe(text);
});

describe("isolated image upload", () => {
  const oldFetch = global.fetch;
  const oldEnv = process.env;
  const put = jest.fn();
  const close = jest.fn();
  beforeEach(() => {
    process.env = {...oldEnv, NEXT_PUBLIC_CKBOOST_ISOLATED_QA: "1", NEXT_PUBLIC_CKB_NETWORK: "testnet"};
    global.fetch = put;
    jest.mocked(decodeAvatar).mockResolvedValue({width: 800, height: 600, close} as ImageBitmap);
    jest.mocked(exportAvatar).mockReturnValue("data:image/jpeg;base64,AABB");
    jest.mocked(identifyCrop).mockResolvedValue({avatar: "sha256:" + digest, bytes: new Uint8Array([0,1,2])});
  });
  afterEach(() => {global.fetch = oldFetch; process.env = oldEnv;});
  async function pick() {
    render(<Example/>);
    click("Insert image");
    const file = new File(["test"], "local.jpg", {type:"image/jpeg"});
    fireEvent.change(screen.getByLabelText("Choose image"), {target: {files: [file]}});
    await screen.findByRole("img", {name: "Image preview"});
    expect(button("Send comment")).toBeDisabled();
    expect(close).toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  }
  it("only sends the re-encoded image after explicit publication confirmation", async () => {
    put.mockResolvedValue({status: 204});
    await pick();
    expect(exportAvatar).toHaveBeenCalledWith(expect.objectContaining({size:800, x:0, y:-100}));
    fireEvent.change(screen.getByLabelText("Alt text"), {target: {value: "Example"}});
    click("Upload and insert");
    await waitFor(() => expect(field()).toHaveValue("![Example](" + photo + ")"));
    expect(put).toHaveBeenCalledWith(photo, expect.objectContaining({
      method: "PUT", mode: "same-origin", redirect: "error", body: new Uint8Array([0,1,2]),
      headers: {"Content-Type": "image/jpeg", "X-QA-Publish-Avatar": "public-crop-v1"},
    }));
    expect(send).not.toHaveBeenCalled();
  });
  it("never publishes outside the isolated QA build", async () => {
    process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = "0";
    await pick();
    click("Upload and insert");
    expect(await screen.findByRole("alert")).toHaveTextContent("isolated QA");
    expect(put).not.toHaveBeenCalled();
  });
  it("keeps the draft on upload failure", async () => {
    put.mockResolvedValue({status: 403});
    await pick();
    click("Upload and insert");
    expect(await screen.findByRole("alert")).toHaveTextContent("unchanged");
    expect(field()).toHaveValue("");
  });
  it("discards a late response when the user has canceled the insertion", async () => {
    let finish!: () => void;
    put.mockReturnValue(new Promise(resolve => {finish = () => resolve({status: 204});}));
    await pick();
    click("Upload and insert");
    await waitFor(() => expect(put).toHaveBeenCalled());
    click("Cancel");
    await act(async () => finish());
    expect(put.mock.calls[0][1].signal.aborted).toBe(true);
    expect(field()).toHaveValue("");
  });
});
