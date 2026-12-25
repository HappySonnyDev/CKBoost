"use client";

import {useLayoutEffect, useRef, useState, type ComponentProps} from "react";
import {useIsMobile} from "@/hooks/use-mobile";
import {format, groups, insertUrl, type Action, type Selection} from "./description-format";
import * as Tabs from "@radix-ui/react-tabs";
import {ContributorRichText} from "./contributor-rich-text";
import styles from "./description-editor.module.css";

const quickActions = new Set<Action>(["bold", "italic", "link", "list"]);

type Props = Omit<ComponentProps<"textarea">, "value" | "onChange" | "ref"> & {
  imagesAsLinks?: boolean;
  value: string;
  onValueChange: (value: string) => void;
};
type Insert = {image: boolean; range: Selection; url: string; label: string};

function webUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:") return url.href;
  } catch { /* Incomplete URL. */ }
  return null;
}

export function DescriptionEditor({value, onValueChange, className, imagesAsLinks, ...props}: Props) {
  const mobile = useIsMobile();
  const [more, setMore] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const [mode, setMode] = useState("edit");
  const [insert,setInsert] = useState<Insert | null>(null);
  const [help,setHelp] = useState(false);
  const undo = useRef<Selection[]>([]);
  const redo = useRef<Selection[]>([]);
  const last = useRef(value);
  const pending = useRef<Selection | null>(null);
  const typedAt = useRef(0);
  const [history,setHistory] = useState({canUndo:false,canRedo:false});
  function syncHistory() {
    setHistory({canUndo:undo.current.length>0,canRedo:redo.current.length>0});
  }

  useLayoutEffect(() => {
    // Loading another draft must never make its predecessor available via Undo.
    if (last.current !== value) {
      setMode("edit");
      typedAt.current = 0;
      last.current = value;
      undo.current = [];
      redo.current = [];
      pending.current = null;
      setInsert(null);
      syncHistory();
    }
    if (pending.current && input.current) {
      const {start,end} = pending.current;
      input.current.focus({preventScroll:true});
      input.current.setSelectionRange(start,end);
      pending.current = null;
    }
  }, [value]);

  function selection(): Selection {
    const el = input.current!;
    return {text:value, start:el.selectionStart, end:el.selectionEnd};
  }

  function apply(next: Selection, history = true) {
    if (next.text === value) return;
    if (history) {
      remember(selection());
      redo.current = [];
    }
    typedAt.current = 0;
    pending.current = next;
    last.current = next.text;
    syncHistory();
    onValueChange(next.text);
  }

  function remember(snapshot: Selection) {
    undo.current.push(snapshot);
    if (undo.current.length > 80) undo.current.shift();
  }

  function run(action: Action) {
    if (!input.current || input.current.matches(":disabled") || props.readOnly) return;
    setMore(false);
    setHelp(false);
    setInsert(null);
    if (action === "undo2" || action === "redo2") {
      const back = action === "undo2";
      const previous = (back ? undo : redo).current.pop();
      if (previous) {
        (back ? redo : undo).current.push(selection());
        apply(previous,false);
      }
      return;
    }
    const range = selection();
    if (action === "link" || action === "image") {
      const selected = value.slice(range.start,range.end);
      const url = webUrl(selected);
      setInsert({image:action==="image",range,url:url ?? "",label:url ? "" : selected});
      return;
    }
    apply(format(range,action));
  }

  const href = insert && webUrl(insert.url);
  function add() {
    if (!insert || !href) return;
    apply(insertUrl(insert.range,insert.image,href,insert.label.trim() || (insert.image ? "Image" : href)));
    setInsert(null);
  }
  const disabled = props.disabled || props.readOnly;
  function tool([action,label]: readonly [Action,string]) {
    return <button key={action} type="button" aria-label={label} title={label}
      disabled={disabled || (action==="undo2" && !history.canUndo) || (action==="redo2" && !history.canRedo)}
      onMouseDown={e=>e.preventDefault()} onClick={()=>run(action)}>
      <span style={{maskImage:`url(/assets/revamp/format/${action}.svg)`}} />
    </button>;
  }
  const helpButton = <button type="button" aria-label="Formatting help" title="Formatting help" aria-expanded={help}
    onClick={()=>{setInsert(null);setHelp(!help);}}><span className={styles.helpIcon} /></button>;
  if (props.readOnly) return <textarea {...props} className={styles.area} value={value}/>;
  return <Tabs.Root className={styles.editor} data-description-editor="" value={mode} onValueChange={next=>{setMore(false);setHelp(false);setMode(next);}}>
    <Tabs.List className={styles.tabs} aria-label={`${props["aria-label"] ?? "Description"} mode`}>
      <Tabs.Trigger value="edit" data-description-edit="">Edit</Tabs.Trigger>
      <Tabs.Trigger value="preview">Preview</Tabs.Trigger>
    </Tabs.List>
    <Tabs.Content value="edit" forceMount hidden={mode !== "edit"} tabIndex={-1}>
    <div role="toolbar" aria-label={props["aria-label"] === "Full description" ? "Markdown formatting" : `Format ${props["aria-label"] ?? "description"}`} className={styles.toolbar} onKeyDown={event=>{
      if(!["ArrowLeft","ArrowRight","Home","End"].includes(event.key))return;
      const buttons=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"));
      const index=buttons.indexOf(event.target as HTMLButtonElement);
      if(index<0)return;
      event.preventDefault();
      const direction=event.key==="ArrowLeft"?-1:1;
      buttons[event.key==="Home"?0:event.key==="End"?buttons.length-1:(index+direction+buttons.length)%buttons.length].focus();
    }}>
      {mobile ? <>
        <div className={styles.quickTools}>
          {groups.flat().filter(([action])=>quickActions.has(action)).map(tool)}
          <button type="button" aria-label="More formatting options" title="More formatting options"
            aria-expanded={more} onMouseDown={e=>e.preventDefault()}
            onClick={()=>{setHelp(false);setInsert(null);setMore(!more);}}>•••</button>
        </div>
        {more && <div className={styles.extraTools}>
          {groups.flat().filter(([action])=>!quickActions.has(action)).map(tool)}
          {helpButton}
        </div>}
      </> : <>
        <div className={styles.tools}>
          {groups.map(group=><div key={group[0][0]} className={styles.group}>{group.map(tool)}</div>)}
        </div>
        {helpButton}
      </>}
    </div>
    {help && <div className={styles.help}>Select text to format it or type Markdown. Ctrl/⌘ + B bold, I italic, U underline, K link, Z undo.</div>}
    {insert && <div className={styles.insert} onKeyDown={e=>{
      if (e.key==="Enter") {e.preventDefault();add();}
      if (e.key==="Escape") {e.stopPropagation();setInsert(null);input.current?.focus();}
    }}>
      <input autoFocus type="url" aria-label={insert.image ? "Image URL" : "Link URL"} placeholder="https://"
        value={insert.url} onChange={e=>setInsert({...insert,url:e.target.value})}/>
      <input aria-label={insert.image ? "Alt text" : "Link text"} placeholder={insert.image ? "Alt text" : "Link text"}
        value={insert.label} onChange={e=>setInsert({...insert,label:e.target.value})}/>
      <button type="button" disabled={!href} onClick={add}>Insert</button>
      <button type="button" onClick={()=>{setInsert(null);input.current?.focus();}}>Cancel</button>
      {insert.url && !href && <small role="alert">Enter an HTTP or HTTPS URL.</small>}
    </div>}
    <textarea {...props} ref={input} className={[styles.area,className].filter(Boolean).join(" ")} value={value}
      onInvalid={event=>{
        props.onInvalid?.(event);
        if (mode==="preview") {
          setMode("edit");
          requestAnimationFrame(()=>input.current?.focus());
        }
      }}
      onKeyDown={event=>{
        props.onKeyDown?.(event);
        if (event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.altKey || event.nativeEvent.isComposing) return;
        const keys: Record<string, Action> = {b:"bold",i:"italic",u:"underline",k:"link",z:event.shiftKey?"redo2":"undo2",y:"redo2"};
        const action = keys[event.key.toLowerCase()];
        if (action) {event.preventDefault();run(action);}
      }}
      onPaste={event=>{
        props.onPaste?.(event);
        if (event.defaultPrevented || disabled || event.currentTarget.matches(":disabled") || props.maxLength != null) return;
        event.preventDefault();
        const plain = event.clipboardData.getData("text/plain").replace(/\r\n?/g,"\n");
        if (!plain) return;
        const {start,end} = selection();
        const caret = start + plain.length;
        apply({text:value.slice(0,start)+plain+value.slice(end),start:caret,end:caret});
      }}
      onChange={event=>{
        const el = event.currentTarget;
        const now = Date.now();
        const text = el.value;
        if (now-typedAt.current>600 || redo.current.length || Math.abs(text.length-value.length)>1) {
          const start = Math.max(0,el.selectionStart - Math.max(0,text.length-value.length));
          remember({text:value,start,end:start});
        }
        typedAt.current = now;
        redo.current = [];
        last.current = text;
        setInsert(null);
        syncHistory();
        onValueChange(text);
      }}/>
    </Tabs.Content>
    <Tabs.Content value="preview" className={styles.preview}>
      {value.trim() ? <ContributorRichText content={value} imagesAsLinks={imagesAsLinks}/> : <p>Nothing to preview yet.</p>}
    </Tabs.Content>
  </Tabs.Root>;
}
