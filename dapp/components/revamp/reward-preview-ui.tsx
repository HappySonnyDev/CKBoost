"use client";
import {useState,type ComponentProps,type ReactNode} from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Select from "@radix-ui/react-select";
import {useRevampTheme} from "./theme";
import {RevampButton,RevampIcon,RevampSelect as BaseSelect} from "./ui";
import {FigmaIcon} from "./figma-icon";
import shell from "./site-shell.module.css";
import styles from "./reward-workflow-preview.module.css";
import controls from "./revamp.module.css";

export function RewardPreviewHeader() {
  const {theme,toggleTheme}=useRevampTheme();
  return <header className={`${shell.header} ${styles.header}`}><a href="?screen=campaigns" className={shell.brand} aria-label="CKBoost home"><span className={shell.wordmark} aria-hidden><img src="/assets/revamp/logo-blue.svg" alt="" className={shell.blue}/><img src="/assets/revamp/logo-magenta.svg" alt="" className={shell.magenta}/><span className={shell.ink}/></span></a><nav className={shell.navigation} aria-label="Main navigation"><a href="?screen=campaigns" aria-current="page"><span className={shell.navFlag} aria-hidden/>Campaigns</a><a href="?screen=ranked-results"><FigmaIcon name="trophy" size={18}/>Leaderboard</a><a href="?screen=profile-rewards"><FigmaIcon name="wallet" size={18}/>My profile</a></nav><div className={shell.actions}><span className={styles.localBadge}>Local UI preview</span><RevampButton variant="secondary" size="icon" onClick={toggleTheme} aria-label={`Switch to ${theme==="dark"?"light":"dark"} mode`}><RevampIcon name={theme==="dark"?"sun":"moon"}/></RevampButton></div></header>;
}
export function RewardPreviewFooter(){return <footer className={styles.footer}><span>© 2026 CKBoost</span><span>Sample data · Local simulation · No transactions</span></footer>;}
export function RewardPreviewModal({open=true,title,description,wide=false,layout,funding=false,onClose,children}:{open?:boolean;title:string;description:string;wide?:boolean;layout?:"template"|"compact"|"deadline";funding?:boolean;onClose:()=>void;children:ReactNode}){
 const {portalContainer}=useRevampTheme();
 const notice="UI simulation only. No wallet request or transaction.";
 return <Dialog.Root open={open} onOpenChange={value=>{if(!value)onClose();}}>
   <Dialog.Portal container={portalContainer??undefined}>
     <Dialog.Overlay className={styles.overlay}>
       {(funding||wide||layout)&&<p className={styles.fundingNotice}>{notice}</p>}
     </Dialog.Overlay>
     <Dialog.Content className={styles.modal} data-layout={layout} data-wide={wide||undefined} data-funding={funding||undefined}>
       <div className={styles.modalHeading}>
         <div><Dialog.Title>{title}</Dialog.Title><Dialog.Description>{description}</Dialog.Description></div>
         <Dialog.Close asChild><button className={styles.close} aria-label="Close dialog"><span/></button></Dialog.Close>
       </div>
       {children}
       {!funding&&!layout&&!wide&&<p className={styles.simulation}>{notice}</p>}
     </Dialog.Content>
   </Dialog.Portal>
 </Dialog.Root>;
}
export function RewardPreviewAvatar({name}:{name:string}){return <span className={styles.avatar} aria-hidden>{name.split(" ").map(value=>value[0]).slice(0,2).join("")}</span>;}
export function RewardPreviewTabs({values,value,onChange,label}:{values:readonly string[];value:string;onChange:(value:string)=>void;label:string}){return <div className={styles.tabs} role="tablist" aria-label={label}>{values.map((name,index)=><button key={name} type="button" role="tab" aria-selected={value===name} tabIndex={value===name?0:-1} onClick={()=>onChange(name)} onKeyDown={event=>{const i=event.key==="ArrowRight"?(index+1)%values.length:event.key==="ArrowLeft"?(index+values.length-1)%values.length:event.key==="Home"?0:event.key==="End"?values.length-1:null;if(i!==null){event.preventDefault();onChange(values[i]);(event.currentTarget.parentElement?.children[i] as HTMLButtonElement)?.focus();}}}>{name}</button>)}</div>;}
export function RewardPreviewField({label,children}:{label:string;children:ReactNode}){return <div className={styles.field}><span>{label}</span>{children}</div>;}
/** Uses the established select visuals, with a local layer above preview dialogs. */
export function RewardPreviewSelect({label,options,value,defaultValue,onValueChange,triggerClassName,leadingIcon,displayValue,placeholder,...props}:ComponentProps<typeof BaseSelect>){
 const {portalContainer}=useRevampTheme();const [internal,setInternal]=useState(defaultValue??"");const current=value??internal;
 return <Select.Root {...props} value={current} onValueChange={next=>{setInternal(next);onValueChange?.(next);}}><Select.Trigger className={`${controls.selectTrigger} ${triggerClassName??""}`} aria-label={label}>{leadingIcon&&<RevampIcon name={leadingIcon}/>}<Select.Value placeholder={placeholder}>{displayValue??options.find(option=>option.value===current)?.label??placeholder??"Select an option"}</Select.Value><Select.Icon asChild><RevampIcon name="caret-down"/></Select.Icon></Select.Trigger><Select.Portal container={portalContainer??undefined}><Select.Content className={`${controls.selectContent} ${styles.selectLayer}`} position="popper" sideOffset={4} collisionPadding={16}><Select.ScrollUpButton className={controls.scrollButton}>↑</Select.ScrollUpButton><Select.Viewport className={controls.selectViewport}>{options.map(option=><Select.Item key={option.value} value={option.value} disabled={option.disabled} className={controls.selectItem}><Select.ItemText>{option.label}</Select.ItemText><Select.ItemIndicator aria-hidden>✓</Select.ItemIndicator></Select.Item>)}</Select.Viewport><Select.ScrollDownButton className={controls.scrollButton}>↓</Select.ScrollDownButton></Select.Content></Select.Portal></Select.Root>;
}
