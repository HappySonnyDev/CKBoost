"use client";

import {useIsMobile} from "@/hooks/use-mobile";
import {groups, type Action} from "./description-format";
import styles from "./description-editor.module.css";

const quickActions = new Set<Action>(["bold", "italic", "link", "list"]);

export function FormattingToolbar<T extends {image:boolean; url:string; label:string}>({
  title, disabled, history, run, focus, add, more, setMore, help, setHelp, insert, setInsert, href, pressed, rich
}: {
  title:string;
  disabled?:boolean;
  history:{canUndo:boolean;canRedo:boolean};
  run:(action:Action)=>void;
  focus:()=>void;
  add:()=>void;
  more:boolean;
  setMore:(more:boolean)=>void;
  help:boolean;
  setHelp:(help:boolean)=>void;
  insert:T|null;
  setInsert:(next:T|null)=>void;
  href:string|null;
  pressed?:Partial<Record<Action,boolean>>;
  rich?:boolean;
}) {
  const mobile = useIsMobile();
  function tool([action,label]: readonly [Action,string]) {
    return <button key={action} type="button" aria-label={label} title={label} aria-pressed={pressed?.[action]}
      disabled={disabled || (action==="undo2" && !history.canUndo) || (action==="redo2" && !history.canRedo)}
      onMouseDown={e=>e.preventDefault()} onClick={()=>run(action)}>
      <span style={{maskImage:`url(/assets/revamp/format/${action}.svg)`}} />
    </button>;
  }
  const helpButton = <button type="button" aria-label="Formatting help" title="Formatting help" aria-expanded={help}
    onClick={()=>{setInsert(null);setHelp(!help);}}><span className={styles.helpIcon} /></button>;
  return <>
    <div role="toolbar" aria-label={title} className={styles.toolbar} onKeyDown={event=>{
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
    {help && <div className={styles.help}>{rich ? "Select text to format it." : "Select text to format it or type Markdown."} Ctrl/⌘ + B bold, I italic, U underline, K link, Z undo.</div>}
    {insert && <div className={styles.insert} onKeyDown={e=>{
      if (e.key==="Enter") {e.preventDefault();add();}
      if (e.key==="Escape") {e.stopPropagation();setInsert(null);focus();}
    }}>
      <input autoFocus type="url" aria-label={insert.image ? "Image URL" : "Link URL"} placeholder="https://"
        value={insert.url} onChange={e=>setInsert({...insert,url:e.target.value})}/>
      <input aria-label={insert.image ? "Alt text" : "Link text"} placeholder={insert.image ? "Alt text" : "Link text"}
        value={insert.label} onChange={e=>setInsert({...insert,label:e.target.value})}/>
      <button type="button" disabled={!href} onClick={add}>Insert</button>
      <button type="button" onClick={()=>{setInsert(null);focus();}}>Cancel</button>
      {insert.url && !href && <small role="alert">Enter an HTTP or HTTPS URL.</small>}
    </div>}
  </>;
}
