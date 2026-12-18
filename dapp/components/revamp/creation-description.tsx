"use client";

import {useId, useLayoutEffect, useRef, useState, type KeyboardEvent} from "react";
import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, Braces, HelpCircle, Image as ImageIcon, Indent, Italic, Link, List, ListOrdered,
  Outdent, Redo2, RemoveFormatting, Strikethrough, Underline, Undo2,
} from "lucide-react";
import styles from "./creation-description.module.css";

const groups = [
  [["Undo", Undo2], ["Redo", Redo2]],
  [["Bold", Bold], ["Italic", Italic], ["Underline", Underline], ["Strikethrough", Strikethrough]],
  [["Link", Link], ["Image", ImageIcon], ["Inline code", Braces]],
  [["Align left", AlignLeft], ["Align center", AlignCenter], ["Align right", AlignRight], ["Justify", AlignJustify]],
  [["Bulleted list", List], ["Numbered list", ListOrdered], ["Outdent", Outdent], ["Indent", Indent]],
  [["Clear formatting", RemoveFormatting]],
  [["Markdown help", HelpCircle]],
] as const;
type Action = typeof groups[number][number][0];
type Edit = {text:string; start:number; end:number};
type History = {value:string; undo:Edit[]; redo:Edit[]};
const shortcuts:Record<string,Action> = {b:"Bold", i:"Italic", u:"Underline", k:"Link", z:"Undo", y:"Redo"};
const alignments:Partial<Record<Action,string>> = {
  "Align left":"left", "Align center":"center", "Align right":"right", Justify:"justify",
};
const paragraph = /^(<p align="(?:left|center|right|justify)">)(.*)<\/p>$/;
// The Markdown reader keeps <u> and <s> but strips <del>.
const marks:Partial<Record<Action,[string,string]>> = {
  Bold:["**","**"], Italic:["*","*"], Underline:["<u>","</u>"], Strikethrough:["<s>","</s>"], "Inline code":["`","`"],
};

function replace({text,start,end}:Edit, insert:string, offset=0, length=insert.length):Edit {
  return {text:text.slice(0,start)+insert+text.slice(end), start:start+offset, end:start+offset+length};
}

function format(edit:Edit, action:Action):Edit {
  const {text,start,end}=edit;
  const selected=text.slice(start,end);
  if(action==="Link" || action==="Image"){
    const label=selected || (action==="Link"?"link text":"image description");
    const prefix=(action==="Image"?"!":"")+"["+label+"](";
    return replace(edit,prefix+"https://)",prefix.length,8);
  }
  const mark=marks[action];
  if(mark){
    const [left,right]=mark;
    const before=text.slice(0,start),after=text.slice(end);
    const boldOnly=action==="Italic"&&before.endsWith("**")&&!before.endsWith("***")&&after.startsWith("**");
    if(!boldOnly&&before.endsWith(left)&&after.startsWith(right)){
      return replace({...edit,start:start-left.length,end:end+right.length},selected);
    }
    const body=selected||"text";
    return replace(edit,left+body+right,left.length,body.length);
  }
  if(action==="Clear formatting"){
    // Also remove delimiters outside the selection left by the formatting controls.
    for(const [left,right] of Object.values(marks)){
      if(text.slice(0,start).endsWith(left)&&text.slice(end).startsWith(right)){
        return replace({...edit,start:start-left.length,end:end+right.length},selected);
      }
    }
    const wrapper=text.slice(0,start).match(/<p align="(?:left|center|right|justify)">$/);
    const range=wrapper&&text.slice(end).startsWith("</p>")?{text,start:start-wrapper[0].length,end:end+4}:edit;
    const plain=(selected||text)
      .replace(/^<p align="(?:left|center|right|justify)">(.*)<\/p>$/gm,"$1")
      .replace(/^[ \t]*(?:[-*+] |\d+\. )/gm,"")
      .replace(/!?\[([^\]\n]*)\]\([^\n)]*\)/g,"$1")
      .replace(/<\/?[su]>/gi,"")
      .replace(/(\*\*|\*|~~|`)([^\n]+?)\1/g,"$2");
    return replace(selected?range:{text,start:0,end:text.length},plain);
  }
  // Apply list and indentation operations to whole selected lines. A trailing
  // newline belongs to the previous line, never to the next unselected item.
  const from=text.slice(0,start).lastIndexOf("\n")+1;
  const next=text.indexOf("\n",end>start&&text[end-1]==="\n"?end-1:end);
  const to=next<0?text.length:next;
  const lines=text.slice(from,to).split("\n");
  const align=alignments[action];
  if(align){
    const prefix=`<p align="${align}">`;
    const aligned=lines.map(line=>{
      const body=paragraph.exec(line)?.[2]??line;
      return !body&&lines.length>1?"":prefix+body+"</p>";
    }).join("\n");
    const range={text,start:from,end:to};
    if(lines.length>1)return replace(range,aligned);
    // Keep the selection inside the paragraph for subsequent inline formatting.
    const previous=paragraph.exec(lines[0]);
    const length=(previous?.[2]??lines[0]).length;
    const offset=(position:number)=>Math.min(length,Math.max(0,position-from-(previous?.[1].length??0)));
    return replace(range,aligned,prefix.length+offset(start),offset(end)-offset(start));
  }
  const ordered=action==="Numbered list";
  const remove=lines.every(line=>(ordered?/^\s*\d+\. /:/^\s*[-*+] /).test(line));
  const result=lines.map((line,index)=>{
    if(action==="Indent")return "  "+line;
    if(action==="Outdent")return line.replace(/^( {1,2}|\t)/,"");
    const prefix=remove?"":ordered?`${index+1}. `:"- ";
    return line.replace(/^(\s*)(?:[-*+] |\d+\. )?/,(_,spaces:string)=>spaces+prefix);
  }).join("\n");
  return replace({text,start:from,end:to},result);
}

export function CreationDescription({value,onChange,disabled=false}:{
  value:string; onChange:(value:string)=>void; disabled?:boolean;
}){
  const input=useRef<HTMLTextAreaElement>(null);
  const pending=useRef<Edit|null>(null);
  const beforeTyping=useRef<Edit|null>(null);
  const [history,setHistory]=useState<History>({value,undo:[],redo:[]});
  const [help,setHelp]=useState(false);
  const helpId=useId();
  // Loading another template or draft must not let Undo resurrect the old one.
  if(history.value!==value)setHistory({value,undo:[],redo:[]});
  useLayoutEffect(()=>{
    const edit=pending.current;
    pending.current=null;
    beforeTyping.current=null;
    if(edit?.text===value&&input.current){
      input.current.focus({preventScroll:true});
      input.current.setSelectionRange(edit.start,edit.end);
    }
  },[value]);
  function selection():Edit {
    return {text:value,start:input.current!.selectionStart,end:input.current!.selectionEnd};
  }
  function commit(edit:Edit,before:Edit,typed=false){
    if(edit.text===value)return;
    pending.current=typed?null:edit;
    setHistory({value:edit.text,undo:[...history.undo.slice(-49),before],redo:[]});
    onChange(edit.text);
  }
  function run(action:Action){
    if(disabled||!input.current||input.current.matches(":disabled"))return;
    if(action==="Markdown help"){setHelp(!help);return;}
    const current=selection();
    if(action==="Undo"||action==="Redo"){
      const undo=action==="Undo";
      const target=(undo?history.undo:history.redo).at(-1);
      if(!target)return;
      pending.current=target;
      setHistory({value:target.text,
        undo:undo?history.undo.slice(0,-1):[...history.undo,current],
        redo:undo?[...history.redo,current]:history.redo.slice(0,-1)});
      onChange(target.text);
    }else commit(format(current,action),current);
  }
  function shortcut(event:KeyboardEvent<HTMLTextAreaElement>){
    if(event.nativeEvent.isComposing||event.altKey||!(event.ctrlKey||event.metaKey))return;
    const key=event.key.toLowerCase();
    const action=event.shiftKey?(key==="z"?"Redo":undefined):shortcuts[key];
    if(action){event.preventDefault();run(action);}
  }
  return <div className={styles.editor}>
    <div role="toolbar" aria-label="Markdown formatting" className={styles.toolbar} onKeyDown={event=>{
      if(!["ArrowLeft","ArrowRight","Home","End"].includes(event.key))return;
      const buttons=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"));
      const index=buttons.indexOf(event.target as HTMLButtonElement);
      if(index<0)return;
      event.preventDefault();
      const direction=event.key==="ArrowLeft"?-1:1;
      buttons[event.key==="Home"?0:event.key==="End"?buttons.length-1:(index+direction+buttons.length)%buttons.length].focus();
    }}>
      {groups.map(group=><div key={group[0][0]} className={styles.group}>
        {group.map(([action,Icon])=><button type="button" key={action} aria-label={action} title={action}
          tabIndex={action==="Bold"?0:-1}
          aria-expanded={action==="Markdown help"?help:undefined}
          aria-controls={action==="Markdown help"?helpId:undefined}
          disabled={disabled||(action==="Undo"&&!history.undo.length)||(action==="Redo"&&!history.redo.length)}
          onMouseDown={event=>event.preventDefault()} onClick={()=>run(action)}>
          <Icon size={18} strokeWidth={2} aria-hidden="true"/>
        </button>)}
      </div>)}
    </div>
    <p id={helpId} hidden={!help} className={styles.help}>Select text to format it. Use Ctrl or ⌘ with B for bold, I for italic, U for underline, or K for a link. Use Z to undo and Shift+Z to redo. Use arrow keys to move through the toolbar.</p>
    <textarea ref={input} aria-label="Full description" disabled={disabled} value={value}
      onKeyDown={shortcut}
      onBeforeInput={()=>{beforeTyping.current=selection();}}
      onPaste={event=>{
        event.preventDefault();
        if(disabled||event.currentTarget.matches(":disabled"))return;
        const plain=event.clipboardData.getData("text/plain").replace(/\r\n?/g,"\n");
        if(!plain)return;
        const before=selection();
        commit(replace(before,plain,plain.length,0),before);
      }}
      onChange={event=>{
        const {value:text,selectionStart:start,selectionEnd:end}=event.currentTarget;
        const caret=Math.max(0,start-(text.length-value.length));
        commit({text,start,end},beforeTyping.current??{text:value,start:caret,end:caret},true);
      }}/>
  </div>;
}
