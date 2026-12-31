"use client";

import {useEffect, useRef, useState, type ReactNode} from "react";
import * as Tabs from "@radix-ui/react-tabs";
import * as Popover from "@radix-ui/react-popover";
import type {PublicContributor} from "@/lib/revamp/public-leaderboard-model";
import type {TipSocial} from "@/lib/revamp/use-tip-social";
import type {usePublicTipping} from "@/lib/revamp/use-public-tipping";
import {ProfileAvatar} from "./profile-avatar";
import {shortWallet,CommunityModal} from "./community-shared";
import {useRevampTheme} from "./theme";
import {RevampButton} from "./ui";
import {ThemeIcon} from "./theme-icon";
import {TipCommentEditor,TipCommentText} from "./tip-comment-editor";
import styles from "./tip-social.module.css";

type State = ReturnType<typeof usePublicTipping>;
type Props = {state:State; social:TipSocial; disabled:boolean; connect:()=>void};
function author(state:State,actor:string) {
  const person:PublicContributor | undefined=state.people.get(actor);
  const name=person?.name || shortWallet(person?.address || actor);
  const initials=person?.name?.trim().split(/\s+/).slice(0,2).map(s=>Array.from(s)[0]).join("").toUpperCase();
  const address=person?.address || actor;
  const avatar=<span className={styles.avatar} aria-hidden="true">
    <ProfileAvatar value={person?.avatar} fallback={initials || "?"}/>
  </span>;
  return {avatar,name,address};
}

function relative(at:number,now:number) {
  const minutes=Math.floor((now-at)/60000);
  if(minutes<1) return "Just now";
  if(minutes<60) return minutes+"m ago";
  if(minutes<1440) return Math.floor(minutes/60)+"h ago";
  return new Date(at).toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"});
}

export function ProposalLikes({state,social,disabled,connect}:Props) {
  const {portalContainer}=useRevampTheme();
  const [shown,setShown]=useState(false);
  const leave=useRef<ReturnType<typeof setTimeout>|null>(null);
  const pinned=useRef(false);
  const countButton=useRef<HTMLButtonElement>(null);
  const likes=social.data?.likes ?? [];
  const actor=state.account.lockHash;
  const liked=likes.some(item=>item.actor===actor);
  const clear=()=>{if(leave.current!==null)clearTimeout(leave.current);};
  useEffect(()=>clear,[]);
  function hover() {clear(); if(likes.length) setShown(true);}
  function dismiss() {
    clear();
    if(!pinned.current)leave.current=setTimeout(()=>setShown(false),160);
  }
  function change(open:boolean) {
    clear();pinned.current=open;setShown(open);
  }
  return <Popover.Root open={shown && likes.length>0} onOpenChange={change}>
    <Popover.Anchor asChild>
      <div className={styles.likes} onPointerEnter={e=>{if(e.pointerType==="mouse")hover();}} onPointerLeave={dismiss}>
        <button type="button" aria-label="Like proposal" aria-pressed={liked} title={liked?"Unlike proposal":"Like proposal"}
          disabled={disabled || social.busy || !social.data || (!!actor && ((!liked && social.data.blocked.includes(actor)) || !state.people.get(actor)?.userTypeId))}
          onClick={()=>{
            change(false);
            if(!state.account.isConnected)connect();
            else void social.like(!liked);
          }}>
          <ThemeIcon name={liked?"tip-heart-filled":"tip-heart"} size={16}/>
        </button>
        <button type="button" ref={countButton} aria-label={"Liked by "+likes.length} aria-haspopup="dialog"
          aria-expanded={shown && !!likes.length} disabled={!likes.length}
          onClick={()=>change(!pinned.current)}>{social.data?likes.length:"–"}</button>
      </div>
    </Popover.Anchor>
    <Popover.Portal container={portalContainer??undefined}>
      <Popover.Content className={styles.likers} align="start" collisionPadding={12} sideOffset={0} aria-label="Liked by"
        onInteractOutside={e=>{if(countButton.current?.contains(e.target as Node))e.preventDefault();}}
        onOpenAutoFocus={e=>{if(!pinned.current)e.preventDefault();}}
        onCloseAutoFocus={e=>e.preventDefault()} onEscapeKeyDown={()=>countButton.current?.focus()}
        onPointerEnter={clear} onPointerLeave={dismiss}>
        <strong>Liked by ({likes.length})</strong>
        <ul tabIndex={0} data-scroll-inset>{likes.map(({actor})=>{
          const {avatar,name,address}=author(state,actor);
          return <li key={actor}>{avatar}<span>{name}<small title={address}>{shortWallet(address)}</small></span></li>;
        })}</ul>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

type Moderation = {kind:"delete";id:string} | {kind:"block";target:string;blocked:boolean};
export function ProposalDiscussion({state,social,disabled,connect,children}:Props & {children:ReactNode}) {
  const [text,setText]=useState("");
  const [confirm,setConfirm]=useState<Moderation|null>(null);
  const actor=state.account.lockHash;
  const blocked=!!actor && social.data?.blocked.includes(actor);
  const needsProfile=!!actor && !state.people.get(actor)?.userTypeId;
  const busy=disabled || social.busy;
  const comments=social.data?.comments;
  const title=confirm?.kind==="delete"?"Delete comment?":confirm?.blocked?"Block this contributor?":"Unblock this contributor?";
  async function moderate() {
    if(!confirm || !state.isAdmin || busy)return;
    const ok=confirm.kind==="delete" ? await social.remove(confirm.id) : await social.block(confirm.target,confirm.blocked);
    if(ok)setConfirm(null);
  }
  async function send() {
    if(busy || !text.trim() || !actor || blocked || needsProfile)return;
    const sent=text;
    if(await social.comment(sent))setText(value=>value===sent?"":value);
  }
  return <Tabs.Root defaultValue="comments" className={styles.discussion}>
    <Tabs.List className={styles.tabs} aria-label="Proposal activity">
      <Tabs.Trigger value="comments">Comments{comments && comments.length>0 && <span>{comments.length}</span>}</Tabs.Trigger>
      <Tabs.Trigger value="history">History</Tabs.Trigger>
    </Tabs.List>
    {social.error && !confirm && <p role="alert" className={styles.error}>{social.error}{" "}
      <button type="button" disabled={busy} onClick={()=>void social.refresh()}>Refresh</button></p>}
    {social.busy && !confirm && <p className={styles.notice} role="status">Check the message request in your wallet. No CKB will be sent.</p>}
    <Tabs.Content value="comments" className={styles.comments}>
      {!social.data && social.loading && <p role="status">Loading comments…</p>}
      {social.data && (!state.account.isConnected ?
        <RevampButton variant="secondary" onClick={connect}>Connect wallet to comment</RevampButton>
        : blocked ? <p>You cannot interact with this proposal.</p>
        : needsProfile ? <p>{state.peopleError?"Profile unavailable.":<>Set up <a href="/revamp/profile">your profile</a> to comment.</>}</p>
        : <TipCommentEditor value={text} onChange={setText} onSend={send} busy={social.busy} disabled={disabled}/>)}
      {comments?.map(comment=>{
        const {name,avatar,address}=author(state,comment.actor);
        return <article className={styles.comment} key={comment.id}>
          {avatar}
          <div>
            <header><span title={address}>{comment.actor===actor ? "You" : name}</span>
              <time dateTime={new Date(comment.at).toISOString()} title={new Date(comment.at).toLocaleString()}>
                {relative(comment.at,state.now)}
              </time>
            </header>
            <TipCommentText text={comment.text}/>
            {state.isAdmin && <details className={styles.tools}>
              <summary>Moderate</summary>
              <button type="button" disabled={busy} onClick={()=>setConfirm({kind:"delete",id:comment.id})}>Delete comment</button>
              {comment.actor!==actor && !social.data?.blocked.includes(comment.actor) &&
                <button type="button" disabled={busy} onClick={()=>setConfirm({kind:"block",target:comment.actor,blocked:true})}>Block contributor</button>}
            </details>}
          </div>
        </article>;
      })}
      {state.isAdmin && social.data && social.data.blocked.length>0 && <details className={styles.tools}>
        <summary>Blocked contributors</summary>
        {social.data.blocked.map(target=><button type="button" key={target} disabled={busy}
          onClick={()=>setConfirm({kind:"block",target,blocked:false})}>Unblock {author(state,target).name}</button>)}
      </details>}
    </Tabs.Content>
    <Tabs.Content value="history">{children}</Tabs.Content>
    {confirm && state.isAdmin && <CommunityModal title={title} onClose={()=>setConfirm(null)} busy={social.busy}>
      <p className={styles.notice}>{confirm.kind==="delete"?"This removes the comment from the proposal and its history." :
        author(state,confirm.target).name+(confirm.blocked?" will no longer be able to interact with this proposal.":" will be able to interact with this proposal again.")}</p>
      {social.error && <p role="alert" className={styles.error}>{social.error}</p>}
      <RevampButton onClick={moderate} loading={social.busy}>Continue to wallet</RevampButton>
    </CommunityModal>}
  </Tabs.Root>;
}
