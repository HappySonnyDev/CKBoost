"use client";

import {useRef, useState, type ComponentProps} from "react";
import type {Editor as TinyEditor} from "tinymce";
import * as Tabs from "@radix-ui/react-tabs";
import {safeEvidenceUrl} from "@/lib/revamp/evidence-url";
import {ContributorRichText} from "./contributor-rich-text";
import type {Action} from "./description-format";
import {FormattingToolbar} from "./formatting-toolbar";
import {RichTextSurface} from "./rich-text-surface";
import styles from "./description-editor.module.css";

type Props = Omit<ComponentProps<"textarea">,"value"|"onChange"|"ref"> & {
  /** Old submission text is literal. Author descriptions may contain Markdown. */
  plainText?: boolean;
  imagesAsLinks?: boolean;
  value: string;
  onValueChange: (value: string) => void;
};

const commands = {
  bold:"Bold",italic:"Italic",underline:"Underline",strikethrough:"Strikethrough",
  "align-left":"JustifyLeft","align-center":"JustifyCenter","align-right":"JustifyRight",
  "align-justify":"JustifyFull",list:"InsertUnorderedList","list-ordered":"InsertOrderedList",
  "indent-decrease":"Outdent","indent-increase":"Indent","remove-formatting":"RemoveFormat"
};

type Insert = {
  image:boolean;
  bookmark:ReturnType<TinyEditor["selection"]["getBookmark"]>;
  url:string;
  label:string;
};

export function RichTextEditor({value,onValueChange,className,imagesAsLinks,plainText=false,...attributes}: Props) {
  const editor = useRef<TinyEditor|null>(null);
  const [mode,setMode] = useState("edit");
  const [more,setMore] = useState(false);
  const [help,setHelp] = useState(false);
  const [insert,setInsert] = useState<Insert|null>(null);
  const [history,setHistory] = useState({canUndo:false,canRedo:false});
  const [pressed,setPressed] = useState<Partial<Record<Action,boolean>>>({});
  const [sample, setSample] = useState<{bookmark:Insert["bookmark"]; code:string; language:string}|null>(null);
  const href = insert && safeEvidenceUrl(insert.url);

  function ready(instance:TinyEditor) {
    editor.current = instance;
    setSample(null);
    setInsert(null);
    const refresh = ()=>{
      if (instance.removed || instance!==editor.current) return;
      setHistory({canUndo:instance.undoManager.hasUndo(),canRedo:instance.undoManager.hasRedo()});
      setPressed(Object.fromEntries(["bold","italic","underline","strikethrough","list","list-ordered"].map(key=>[
        key,instance.queryCommandState(commands[key as keyof typeof commands])
      ])));
    };
    instance.on("NodeChange Undo Redo AddUndo ClearUndos",refresh);
    refresh();
  }

  function run(action:Action) {
    const current = editor.current;
    if (!current || current.removed || current.mode.isReadOnly() || attributes.disabled) return;
    setHelp(false);
    setMore(false);
    setSample(null);
    setInsert(null);
    current.focus();
    if (action==="link" || action==="image") {
      const text = current.selection.getContent({format:"text"}).trim();
      const url = safeEvidenceUrl(text);
      setInsert({image:action==="image",bookmark:current.selection.getBookmark(2,true),url:url??"",label:url?"":text});
    } else if (action==="undo2") current.undoManager.undo();
    else if (action==="redo2") current.undoManager.redo();
    else if (action==="braces") {
      const pre = current.dom.getParent(current.selection.getNode(),"pre");
      if (pre) current.selection.select(pre);
      setSample({bookmark:current.selection.getBookmark(2,true),code:pre?.textContent ?? current.selection.getContent({format:"text"}),
        language:pre?.className.match(/language-([a-z0-9]+)/i)?.[1] ?? "plaintext"});
    }
    else current.execCommand(commands[action]);
  }

  function add() {
    const current = editor.current;
    if (!current || current.removed || !insert || !href || attributes.disabled) return;
    current.focus();
    current.selection.moveToBookmark(insert.bookmark);
    const label = insert.label.trim();
    const doc = document.implementation.createHTMLDocument("");
    const element = insert.image ? doc.createElement("img") : doc.createElement("a");
    if (element instanceof HTMLImageElement) {
      element.alt=label || "Image";
      element.src=href;
    } else {
      element.textContent=label || href;
      element.href=href;
    }
    current.insertContent(element.outerHTML);
    setSample(null);
    setInsert(null);
  }

  function addCode() {
    const current = editor.current;
    if (!current || current.removed || !sample || attributes.disabled) return;
    current.focus();
    current.selection.moveToBookmark(sample.bookmark);
    const pre=document.createElement("pre");
    pre.className="language-"+sample.language;
    pre.appendChild(document.createElement("code")).textContent=sample.code;
    current.insertContent(pre.outerHTML+"<p><br></p>");
    setSample(null);
  }

  const label = attributes["aria-label"] ?? "Description";
  const container = [styles.editor,className].filter(Boolean).join(" ");
  if (attributes.readOnly) return <div className={styles.preview} aria-label={label}>
    <ContributorRichText content={value} imagesAsLinks={imagesAsLinks}/>
  </div>;
  const editing = <>
    <FormattingToolbar title={`Format ${label}`} rich disabled={attributes.disabled} history={history}
      run={run} pressed={pressed} add={add} focus={()=>editor.current?.focus()}
      more={more} setMore={setMore} help={help} setHelp={setHelp} insert={insert} setInsert={setInsert} href={href}/>
    {sample && <div className={styles.insert} onKeyDown={event=>{
      if (event.key==="Escape") {event.stopPropagation();setSample(null);editor.current?.focus();}
    }}>
      <textarea className={styles.area} autoFocus aria-label="Code sample" placeholder="Paste your code here" rows={4}
        value={sample.code} onChange={event=>setSample({...sample,code:event.target.value})}/>
      <select aria-label="Code language" value={sample.language} onChange={event=>setSample({...sample,language:event.target.value})}>
        {["plaintext","markup","javascript","css","typescript","python","rust","bash","json"].map(language=>
          <option value={language} key={language}>{language==="markup"?"HTML/XML":language}</option>)}
      </select>
      <button type="button" disabled={!sample.code.trim() || attributes.disabled} onClick={addCode}>Insert code</button>
      <button type="button" onClick={()=>{setSample(null);editor.current?.focus();}}>Cancel</button>
    </div>}
    <RichTextSurface attributes={attributes} value={value} onValueChange={onValueChange} plainText={plainText}
      onReady={ready} onLink={()=>run("link")}/>
  </>;
  // Preserve the authoring preview, without adding an extra step for answers.
  if (plainText) return <div className={container} data-description-editor="" data-invalid={attributes["aria-invalid"]}>{editing}</div>;
  return <Tabs.Root className={container} data-description-editor="" data-invalid={attributes["aria-invalid"]}
    value={mode} onValueChange={next=>{setMode(next);setSample(null);setHelp(false);setMore(false);setInsert(null);}}>
    <Tabs.List className={styles.tabs} aria-label={label+" mode"}>
      <Tabs.Trigger value="edit" data-description-edit="">Edit</Tabs.Trigger>
      <Tabs.Trigger value="preview">Preview</Tabs.Trigger>
    </Tabs.List>
    <Tabs.Content value="edit" forceMount hidden={mode!=="edit"} tabIndex={-1}>{editing}</Tabs.Content>
    <Tabs.Content value="preview" className={styles.preview}>
      {value.trim() ? <ContributorRichText content={value} imagesAsLinks={imagesAsLinks}/> : <p>Nothing to preview yet.</p>}
    </Tabs.Content>
  </Tabs.Root>;
}
