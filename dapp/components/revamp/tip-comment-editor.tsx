"use client";

import {useLayoutEffect, useRef, useState, type ReactNode} from "react";
import {Marked, type Token} from "marked";
import {avatarUrl, identifyCrop} from "@/lib/profile/avatar";
import {decodeAvatar, exportAvatar} from "@/lib/revamp/avatar-crop";
import {SOCIAL_SITE, validSocialText} from "@/scripts/qa-host/storage/social-schema.mjs";
import {format, groups, insertUrl, type Action, type Selection} from "./description-format";
import {ThemeIcon} from "./theme-icon";
import styles from "./tip-comment-editor.module.css";

const maxLength = 2000;
const alignment = /^\{(center|right|justify)\} /;
const imagePath = /^\/revamp\/qa\/avatar\/[a-f0-9]{64}$/;

function webLink(value: string) {
  if (!/^https:\/\/[^/]/i.test(value) || /[\s\\<>]/.test(value)) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

// The description editor supports HTML. Signed comments use plain Markdown
// markers instead, and both editors share the same selection and list tools.
function formatComment(range: Selection, action: Action): Selection {
  const {text, start, end} = range;
  const content = text.slice(start, end);
  if (action === "underline") {
    const wrapped = text.slice(0, start).endsWith("++") && text.slice(end).startsWith("++");
    const selected = content.length >= 4 && content.startsWith("++") && content.endsWith("++");
    if (wrapped || selected) {
      const left = wrapped ? start - 2 : start;
      const right = wrapped ? end : end - 2;
      return {text: text.slice(0, left) + text.slice(left + 2, right) + text.slice(right + 2), start: left, end: right - 2};
    }
    return {text: text.slice(0, start) + "++" + content + "++" + text.slice(end), start: start + 2, end: end + 2};
  }
  if (action.startsWith("align-")) {
    const prefix = action === "align-left" ? "" : "{" + action.slice(6) + "} ";
    const left = text.slice(0, start).lastIndexOf("\n") + 1;
    const newline = text.indexOf("\n", end);
    const right = content.endsWith("\n") ? end - 1 : newline === -1 ? text.length : newline;
    const block = text.slice(left, right);
    const next = block.split("\n").map(line => prefix + line.replace(alignment, "")).join("\n");
    const offset = (index: number) => left + prefix.length + Math.max(0, index - left - (block.match(alignment)?.[0].length ?? 0));
    return {
      text: text.slice(0, left) + next + text.slice(right),
      start: block.includes("\n") ? left : offset(start),
      end: block.includes("\n") ? left + next.length : Math.min(left + next.length, offset(end)),
    };
  }
  if (action === "remove-formatting") {
    const unwrapped = text.slice(0, start).endsWith("++") && text.slice(end).startsWith("++")
      ? formatComment(range, "underline") : range;
    const cleared = format(unwrapped, action);
    const left = cleared.text.slice(0, cleared.start).replace(/(?:^|\n)(\{(?:center|right|justify)\} )$/, match => match.startsWith("\n") ? "\n" : "");
    const clean = cleared.text.slice(cleared.start, cleared.end)
      .replace(/^\{(?:center|right|justify)\} /gm, "").replace(/\+\+(.+?)\+\+/g, "$1");
    return {text: left + clean + cleared.text.slice(cleared.end), start: left.length, end: left.length + clean.length};
  }
  return format(range, action);
}

const markdown = new Marked({breaks: true, extensions: [{
  name: "underline", level: "inline",
  start: source => source.indexOf("++"),
  tokenizer(source) {
    const match = /^\+\+([^\n]+?)\+\+/.exec(source);
    if (match) return {type: "underline", raw: match[0], tokens: this.lexer.inlineTokens(match[1])};
  },
}, {
  name: "alignment", level: "block",
  start: source => source.search(/^\{(?:center|right|justify)\} /m),
  tokenizer(source) {
    const match = /^\{(center|right|justify)\} ([^\n]*)(?:\n|$)/.exec(source);
    if (match) return {type: "alignment", raw: match[0], align: match[1], tokens: this.lexer.inlineTokens(match[2])};
  },
}]});

// Render tokens directly. No HTML parser, third-party media or automatic
// fetching of external links, even for hand-written Markdown.
function renderToken(token: Token, key: number): ReactNode {
  const children = () => "tokens" in token ? token.tokens?.map(renderToken) : undefined;
  switch (token.type) {
    case "paragraph": return <p key={key}>{children()}</p>;
    case "alignment": return <p key={key} style={{textAlign: token.align}}>{children()}</p>;
    case "strong": return <strong key={key}>{children()}</strong>;
    case "em": return <em key={key}>{children()}</em>;
    case "underline": return <u key={key}>{children()}</u>;
    case "del": return <del key={key}>{children()}</del>;
    case "br": return <br key={key}/>;
    case "codespan": return <code key={key}>{token.text}</code>;
    case "code": return <pre key={key}><code>{token.text}</code></pre>;
    case "list": return token.ordered
      ? <ol key={key} start={token.start || 1}>{token.items.map(renderToken)}</ol>
      : <ul key={key}>{token.items.map(renderToken)}</ul>;
    case "list_item": return <li key={key}>{children()}</li>;
    case "link": {
      const href = webLink(token.href);
      return href ? <a key={key} href={href} target="_blank" rel="noopener noreferrer">{children()}</a> : token.raw;
    }
    case "image": return imagePath.test(token.href)
      ? <img key={key} src={token.href} alt={token.text} loading="lazy" referrerPolicy="no-referrer"/> : token.raw;
    case "text": return children() ?? token.text;
    case "escape": return token.text;
    case "space": return null;
    default: return token.raw;
  }
}

export function TipCommentText({text}: {text: string}) {
  let content: ReactNode = text.slice(0, maxLength);
  if (validSocialText(text)) {
    try { content = markdown.lexer(text).map(renderToken); }
    catch { /* Fall back to the escaped source for unsupported Markdown. */ }
  }
  return <div className={styles.text}>{content}</div>;
}

type Props = {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  busy: boolean;
  disabled: boolean;
};
type Insert = {range: Selection; image: boolean; label: string; url: string; preview?: string};

export function TipCommentEditor({value, onChange, onSend, busy, disabled}: Props) {
  const input = useRef<HTMLTextAreaElement>(null);
  const undo = useRef<Selection[]>([]);
  const redo = useRef<Selection[]>([]);
  const pending = useRef<Selection | null>(null);
  const last = useRef(value);
  const request = useRef<AbortController | null>(null);
  const [insert, setInsert] = useState<Insert | null>(null);
  const [uploading, setUploading] = useState(false);
  const [help, setHelp] = useState(false);
  const [error, setError] = useState("");
  const [history, setHistory] = useState({canUndo: false, canRedo: false});
  const locked = busy || disabled;
  const valid = validSocialText(value);
  const canSend = !locked && valid && !insert;
  const url = insert && !insert.image && webLink(insert.url);

  useLayoutEffect(() => () => request.current?.abort(), []);
  useLayoutEffect(() => {
    if (last.current !== value) {
      // A sent or externally replaced draft must not be recoverable via Undo.
      undo.current = [];
      redo.current = [];
      setHistory({canUndo: false, canRedo: false});
    }
    if (locked || last.current !== value) {
      request.current?.abort();
      pending.current = null;
      last.current = value;
      setInsert(null);
      setUploading(false);
      setError("");
    }
    if (pending.current && input.current) {
      input.current.focus({preventScroll: true});
      input.current.setSelectionRange(pending.current.start, pending.current.end);
      pending.current = null;
    }
  }, [value, locked]);

  function selection() {
    return {text: value, start: input.current!.selectionStart, end: input.current!.selectionEnd};
  }

  function apply(next: Selection, fromHistory = false, typed = false) {
    if (next.text.length > maxLength) return setError("Comments can contain up to 2,000 characters, including formatting.");
    setError("");
    if (next.text === value) return;
    if (!fromHistory) {
      const snapshot = selection();
      if (typed) {
        const caret = Math.max(0, snapshot.start - Math.max(0, next.text.length - value.length));
        snapshot.start = snapshot.end = caret;
      }
      undo.current.push(snapshot);
      if (undo.current.length > 80) undo.current.shift();
      redo.current = [];
    }
    last.current = next.text;
    pending.current = typed ? null : next;
    setHistory({canUndo: !!undo.current.length, canRedo: !!redo.current.length});
    onChange(next.text);
  }

  function run(action: Action) {
    if (locked || insert || !input.current) return;
    setHelp(false);
    setError("");
    const range = selection();
    if (action === "undo2" || action === "redo2") {
      const back = action === "undo2";
      const previous = (back ? undo : redo).current.pop();
      if (previous) {
        (back ? redo : undo).current.push(range);
        apply(previous, true);
      }
    } else if (action === "link" || action === "image") {
      const label = value.slice(range.start, range.end);
      const href = action === "link" && webLink(label);
      setInsert({range, image: action === "image", label: href ? "" : label, url: href || ""});
    } else apply(formatComment(range, action));
  }

  async function chooseImage(file: File) {
    if (!insert || locked) return;
    request.current?.abort();
    const {signal} = request.current = new AbortController();
    setError("");
    setInsert({...insert, preview: undefined});
    try {
      const image = await decodeAvatar(file);
      try {
        if (signal.aborted) return;
        const size = Math.max(image.width, image.height);
        const preview = exportAvatar({image, size, x: (image.width-size)/2, y: (image.height-size)/2, zoom: 100});
        setInsert(current => current && {...current, preview});
      } finally { image.close(); }
    } catch (reason) {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : "Choose another image.");
    }
  }

  async function add() {
    if (!insert || locked || uploading) return;
    request.current?.abort();
    const {signal} = request.current = new AbortController();
    const {range, image, preview, label} = insert;
    try {
      if (image && (process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA !== "1" || process.env.NEXT_PUBLIC_CKB_NETWORK !== "testnet" ||
          ![SOCIAL_SITE, "http://localhost:9014"].includes(window.location.origin))) {
        return setError("Image uploads are available only in the isolated QA environment.");
      }
      if (image) setUploading(true);
      const crop = image && preview ? await identifyCrop(preview) : null;
      const href = crop ? avatarUrl(crop.avatar) : url;
      if (!href || signal.aborted) return;
      const next = insertUrl(range, image, href, label.trim() || (image ? "Image" : href));
      if (!validSocialText(next.text)) return setError("Check the text and link, and stay within 2,000 characters.");
      if (crop) {
        const response = await fetch(href, {
          method: "PUT", mode: "same-origin", redirect: "error", cache: "no-store", signal,
          headers: {"Content-Type": "image/jpeg", "X-QA-Publish-Avatar": "public-crop-v1"},
          body: new Uint8Array(crop.bytes),
        });
        if (response.status !== 204) throw Error();
      }
      if (!signal.aborted) {
        setInsert(null);
        apply(next);
      }
    } catch {
      if (!signal.aborted) setError("Could not upload this image. Your draft is unchanged.");
    } finally {
      if (!signal.aborted) setUploading(false);
    }
  }

  function cancel() {
    request.current?.abort();
    setInsert(null);
    setError("");
    setUploading(false);
  }

  return <div className={styles.editor} aria-busy={busy || uploading}>
    <div role="toolbar" aria-label="Format comment" className={styles.toolbar} onKeyDown={event => {
      if (!["ArrowLeft","ArrowRight","Home","End"].includes(event.key)) return;
      const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"));
      const index = buttons.indexOf(event.target as HTMLButtonElement);
      if (index < 0) return;
      event.preventDefault();
      const direction = event.key === "ArrowLeft" ? -1 : 1;
      buttons[event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + direction + buttons.length) % buttons.length].focus();
    }}>
      {groups.map(group => <div className={styles.group} key={group[0][0]}>
        {group.map(([action, label]) => <button key={action} type="button" aria-label={label} title={label}
          disabled={locked || !!insert || (action === "undo2" && !history.canUndo) || (action === "redo2" && !history.canRedo)}
          onMouseDown={event => event.preventDefault()} onClick={() => run(action)}>
          <ThemeIcon name={"format/" + action} size={18}/>
        </button>)}
      </div>)}
      <button type="button" className={styles.help} aria-label="Formatting help" title="Formatting help"
        aria-expanded={help} onClick={() => setHelp(!help)}><ThemeIcon name="format/circle-help" size={18}/></button>
    </div>
    {help && <p className={styles.note}>Select text and choose a tool to format it. Use HTTPS links and QA images only. No HTML.
      {" "}Press Ctrl or ⌘ + Enter to send. {value.length.toLocaleString("en-US")} / 2,000 characters.</p>}
    {insert && <div className={styles.insert} onKeyDown={event => {
      if (event.key === "Escape") {event.preventDefault(); cancel();}
    }}>
      {insert.image ? <>
        <p>Uploading publishes a 256 px copy to QA even if you cancel the comment. Avoid personal images.</p>
        <input aria-label="Choose image" type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading || locked}
          onChange={event => {const file = event.target.files?.[0]; if (file) void chooseImage(file);}}/>
        {insert.preview && <img width={64} height={64} src={insert.preview} alt="Image preview"/>}
      </> : <textarea inputMode="url" rows={1} aria-label="Link URL" placeholder="https://" value={insert.url}
        autoCapitalize="off" autoCorrect="off" spellCheck={false} autoFocus maxLength={maxLength}
        onChange={event => setInsert({...insert, url: event.target.value})}/>}
      <textarea rows={1} aria-label={insert.image ? "Alt text" : "Link text"} placeholder={insert.image ? "Alt text" : "Link text"}
        value={insert.label} disabled={uploading || locked} maxLength={maxLength} onChange={event => setInsert({...insert, label: event.target.value})}/>
      <button type="button" disabled={locked || uploading || !(insert.image ? insert.preview : url)} onClick={add}>
        {uploading ? "Uploading…" : insert.image ? "Upload and insert" : "Insert"}
      </button>
      <button type="button" onClick={cancel}>Cancel</button>
    </div>}
    <div className={styles.body}>
      <textarea ref={input} aria-label="Comment" placeholder="Write a comment..." value={value}
        disabled={locked} readOnly={!!insert} maxLength={maxLength} aria-invalid={!!value.trim() && !valid}
        onChange={event => apply({...selection(), text: event.currentTarget.value}, false, true)}
        onKeyDown={event => {
          if (locked || insert || event.nativeEvent.isComposing || !(event.ctrlKey || event.metaKey)) return;
          const actions: Record<string, Action> = {b:"bold", i:"italic", u:"underline", k:"link", y:"redo2", z:event.shiftKey ? "redo2" : "undo2"};
          const action = actions[event.key.toLowerCase()];
          if (action) {event.preventDefault(); run(action);}
          if (event.key === "Enter") {event.preventDefault(); if (canSend && !event.repeat) onSend();}
        }}/>
      <button type="button" className={styles.send} title="Send comment" aria-label="Send comment" disabled={!canSend} onClick={() => onSend()}>
        <span><ThemeIcon name="tip-send" size={12}/></span>
      </button>
    </div>
    {(error || (!!value.trim() && !valid)) && <p className={styles.error} role="alert">
      {error || "Use plain text or Markdown with HTTPS links and QA images only. HTML and angle brackets are not supported."}
    </p>}
  </div>;
}
