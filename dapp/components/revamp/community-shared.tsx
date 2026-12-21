"use client";
import {type ReactNode,type RefObject,useState,useRef,useEffect} from "react";
import Link from "next/link";
import * as Dialog from "@radix-ui/react-dialog";
import * as Popover from "@radix-ui/react-popover";
import {ContributorPopover} from "./contributor-popover";
import {ProfileAvatar} from "./profile-avatar";
import {useRevampTheme} from "./theme";
import type {LeaderboardRow,PublicContributor} from "@/lib/revamp/public-leaderboard-model";
import styles from "./public-community.module.css";

export const shortWallet=(s:string)=>s.length>18?`${s.slice(0,4)}…${s.slice(-4)}`:s;
export function CopyWallet({value}:{value:string}) {
  const [result,setResult]=useState<{address:string;copied:boolean}|null>(null);
  const copied=result?.address===value && result.copied;
  useEffect(()=>{
    if(!result?.copied)return;
    const timer=setTimeout(()=>setResult(null),1500);
    return ()=>clearTimeout(timer);
  },[result]);
  async function copy(){
    try {
      await navigator.clipboard.writeText(value);
      setResult({address:value,copied:true});
    } catch {
      setResult({address:value,copied:false});
    }
  }
  return <>
    <button type="button" className={styles.copy} data-copied={copied}
      aria-label={copied?"Copied wallet address":"Copy wallet address"} title={copied?"Copied":value} onClick={copy}>
      <img src="/assets/revamp/contributor-copy.svg" width="14" height="14" alt=""/>
    </button>
    {result?.address===value && !result.copied && <span className={styles.copyFallback} role="alert">
      Copy unavailable. Select the address to copy it manually. <code>{value}</code>
    </span>}
  </>;
}
export function CommunityHero({kind}:{kind:"leaderboard"|"tipping"}){return <header className={styles.hero}><div className={styles.heroInner} data-kind={kind}><img className={styles.stars} src="/assets/revamp/leaderboard-stars.svg" alt=""/><h1>{kind==="leaderboard"?"Leaderboard":"Tipping"}</h1><p>{kind==="leaderboard"?"See where you rank overall and in each reward period.":"Explore approved contributions and send a personal CKB or UDT tip from your wallet."}</p>{kind==="leaderboard"?<div className={styles.crowns} aria-hidden="true"><img src="/assets/revamp/leaderboard-silver.svg" alt=""/><img src="/assets/revamp/leaderboard-gold.svg" alt=""/><img src="/assets/revamp/leaderboard-bronze.svg" alt=""/></div>:<img className={styles.tipArt} src="/assets/revamp/tipping-art.svg" alt=""/>}</div></header>;}
export function CommunityModal({title,description,hideHeader=false,children,onClose,busy=false,opener}:{
  title:string; description?:string; hideHeader?:boolean; children:ReactNode; onClose:()=>void; busy?:boolean;
  opener?:RefObject<HTMLElement|null>;
}){const {portalContainer}=useRevampTheme();
  // These controlled dialogs have no Radix Trigger. Retain the actual invoker.
  const localOpener=useRef<HTMLElement|null>(null);
  const invoker=opener??localOpener;
  return <Dialog.Root open onOpenChange={open=>{if(!open&&!busy)onClose();}}><Dialog.Portal container={portalContainer??undefined}><Dialog.Overlay className={styles.modalOverlay}/><Dialog.Content className={styles.modal} {...(description ? {} : {"aria-describedby": undefined})}
    onOpenAutoFocus={()=>{
      if(!invoker.current?.isConnected && document.activeElement instanceof HTMLElement && document.activeElement!==document.body)
        invoker.current=document.activeElement;
    }}
    onCloseAutoFocus={event=>{
      event.preventDefault();
      if(invoker.current?.isConnected && document.activeElement===document.body)invoker.current.focus({preventScroll:true});
    }} onEscapeKeyDown={e=>{if(busy)e.preventDefault();}} onPointerDownOutside={e=>{if(busy)e.preventDefault();}}>
      <div className={description ? styles.modalHeadingGroup : styles.modalHeadingContents}>
      {hideHeader ? <Dialog.Title className={styles.hiddenTitle}>{title}</Dialog.Title> :
        <div className={styles.modalHeader}>
          <Dialog.Title>{title}</Dialog.Title>
          <Dialog.Close asChild>
            <button type="button" className={styles.iconButton} disabled={busy} aria-label="Close dialog">
              <img src="/assets/revamp/creation-close.svg" width="24" height="24" alt="" />
            </button>
          </Dialog.Close>
        </div>}
      {description && <Dialog.Description className={styles.modalDescription}>{description}</Dialog.Description>}
      </div>
      {children}</Dialog.Content></Dialog.Portal></Dialog.Root>;}
export function ContributorIdentity({person,metrics,onTip,own=false}:{person:PublicContributor;metrics?:LeaderboardRow;onTip?:(person:PublicContributor)=>void;own?:boolean}){
  const {portalContainer}=useRevampTheme();
  const displayName=person.name?.trim();
  const name=displayName||"Anonymous";
  const letters=name.split(/\s+/).slice(0,2).map(n=>Array.from(n)[0]).join("").toUpperCase();
  const [open,setOpen]=useState(false);
  const preview=useRef(false);
  const timer=useRef<ReturnType<typeof setTimeout> | null>(null);
  const content=useRef<HTMLDivElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  function cancelTimer(){
    if(timer.current!==null)clearTimeout(timer.current);
    timer.current=null;
  }
  useEffect(()=>cancelTimer,[]);
  function showPreview(event:React.PointerEvent){
    if(event.pointerType!=="mouse")return;
    cancelTimer();
    if(!open)timer.current=setTimeout(()=>{preview.current=true;setOpen(true);},180);
  }
  function hidePreview(){
    cancelTimer();
    if(preview.current)timer.current=setTimeout(()=>{if(preview.current)setOpen(false);},200);
  }
  function changeOpen(next:boolean){
    cancelTimer();
    if(next)preview.current=false;
    setOpen(next);
  }
  return <div className={styles.person}>
    <Popover.Root open={open} onOpenChange={changeOpen}>
      <Popover.Trigger ref={trigger} type="button" className={styles.avatar} aria-label={`${name} profile preview`}
        onPointerEnter={showPreview} onPointerLeave={hidePreview}
        onClick={event=>{
          // Promote a hover preview to an interactive card without toggling it closed.
          if(!open||!preview.current)return;
          event.preventDefault();
          cancelTimer();
          preview.current=false;
          content.current?.focus();
        }}><ProfileAvatar value={person.avatar} fallback={letters}/></Popover.Trigger>
      <Popover.Portal container={portalContainer??undefined}>
        <Popover.Content ref={content} aria-label={`${name} profile`} side="top" align="start"
          sideOffset={8} collisionPadding={16} className={styles.popover}
          onPointerEnter={cancelTimer} onPointerLeave={hidePreview}
          onOpenAutoFocus={event=>{if(preview.current)event.preventDefault();}}
          onCloseAutoFocus={event=>{if(preview.current)event.preventDefault();}}>
          <ContributorPopover person={person} name={name} letters={letters} metrics={metrics} own={own}
            onTip={onTip && (target=>{
              // Give the dialog a stable focus target after its popover unmounts.
              preview.current=true;
              trigger.current?.focus({preventScroll:true});
              changeOpen(false);
              onTip(target);
            })}/>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
    <div className={styles.personCopy}>
      <span><Link prefetch={false} href={`/revamp/contributors/${person.lockHash}`} className={styles.personName}
        onPointerEnter={showPreview} onPointerLeave={hidePreview} data-person-name data-anonymous={!displayName||undefined}>{name}</Link>
        {own&&<small className={styles.you}>You</small>}</span>
      <span className={styles.address}>{shortWallet(person.address)}<CopyWallet value={person.address}/></span>
    </div>
  </div>;
}
