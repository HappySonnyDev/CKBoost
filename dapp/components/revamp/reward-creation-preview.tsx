"use client";
import { moveItem, ReorderHandle } from "./reorder-handle";
import {Breadcrumb} from "./breadcrumb";
import {DescriptionEditor} from "./description-editor";

import {creationRewardRange} from "@/lib/revamp/creation-reward-range";
import {useRevampSnackbar} from "./snackbar";
import {useEffect, useMemo, useState, type CSSProperties, type ReactNode} from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {formatRewardPreviewAmount as units, newRewardCreationQuest, readRewardCreationDraft, rewardCreationExample, rewardCreationStorageKey, rewardPreviewAssets, summarizeRewardCreation, type RewardCreationDraft, type RewardCreationQuest, type RewardCreationRow} from "@/lib/revamp/reward-creation";
import type {RewardScreen} from "@/lib/revamp/reward-preview-screens";
import {RewardReviewerInvitation} from "./reward-reviewer-invitation";
import {appliedPreviewTemplateKey, buildOnCkbPreviewTemplate} from "./reward-template-preview";
import {FigmaIcon} from "./figma-icon";
import {useRevampTheme} from "./theme";
import {RevampButton, RevampIcon, RevampInput, RevampSelect, RevampTag, RevampTextarea} from "./ui";
import card from "./creation-workspace.module.css";
import shell from "./site-shell.module.css";
import styles from "./reward-creation-preview.module.css";

function RewardAsset({name}: {name: "save"|"close"|"plus"}) {
  return <span className={styles.asset} aria-hidden="true" style={{"--reward-icon":`url('/assets/revamp/creation-${name}.svg')`} as CSSProperties}/>;
}

const difficulties = [{value:"1",label:"Easy"},{value:"2",label:"Intermediate"},{value:"3",label:"Hard"}];
const nextId = (values: {id:number}[]) => Math.max(0, ...values.map(value => value.id)) + 1;
const symbol = (id: RewardCreationRow["asset"]) => rewardPreviewAssets.find(asset => asset.id === id)!.symbol;

function Field({label,error,children}: {label:string;error?:string;children:ReactNode}) {
  return <div className={styles.field}><span>{label}</span><div>{children}</div>{error && <p role="alert" className={styles.error}>{error}</p>}</div>;
}

function PreviewDialog({title,description,children,onClose,interactive=false}: {interactive?:boolean;title:string;description:string;children:ReactNode;onClose:()=>void}) {
  const {portalContainer} = useRevampTheme();
  return <Dialog.Root open onOpenChange={value => {if (!value) onClose();}}><Dialog.Portal container={portalContainer ?? undefined}>
    <Dialog.Overlay className={styles.overlay}/><Dialog.Content className={styles.dialog} data-interactive={interactive || undefined}>
      <div className={styles.dialogHeading}><div><Dialog.Title>{title}</Dialog.Title><Dialog.Description>{description}</Dialog.Description></div><Dialog.Close asChild><button className={styles.close} aria-label="Close dialog"><RewardAsset name="close"/></button></Dialog.Close></div>
      {children}
    </Dialog.Content>
  </Dialog.Portal></Dialog.Root>;
}

/** An offline design workspace: no wallet, provider, service, RPC or chain imports. */
export function RewardCreationPreview({screen,onNavigate}:{screen?:RewardScreen;onNavigate?:(key:string)=>void}={}) {
  const {theme,toggleTheme,portalContainer} = useRevampTheme();
  const [draft,setDraft] = useState<RewardCreationDraft>(()=>{
    if(screen?.key==="template-applied"){
      try {
        const applied=readRewardCreationDraft(sessionStorage.getItem(appliedPreviewTemplateKey));
        if(applied)return applied.draft;
      } catch { /* Browser storage is optional for the standalone preview. */ }
      return buildOnCkbPreviewTemplate();
    }
    const model=rewardCreationExample();
    if(screen?.key==="blank")return {...model,title:"",summary:"",categories:"",quests:[],reviewers:[]};
    if(screen?.key==="points-only")model.quests=model.quests.map(quest=>({...quest,rewards:[]}));
    if(screen?.key==="multi-assets"){model.quests[0].rewards.push({id:2,asset:"rusd",amount:"5",count:"20"});model.quests.push({...newRewardCreationQuest(2),title:"Verify a payment receipt",points:"50",rewards:[{id:1,asset:"rusd",amount:"10",count:"10"}]});}
    return model;
  });
  const [tab,setTab] = useState(screen?.key==="blank"||screen?.key==="template-applied"?"overview":screen?.key==="reviewers"||screen?.key==="reviewer-options"?"permission":"quests");
  const [collapsed,setCollapsed] = useState<number[]>([]);
  const [editingTasks,setEditingTasks] = useState<number[]>([]);
  const [saved,setSaved] = useState<ReturnType<typeof readRewardCreationDraft>>(null);
  const {show,snackbar}=useRevampSnackbar();
  useEffect(()=>{if(screen?.key==="template-applied")show("success","Template applied");},[screen?.key,show]);
  const [notice,setNotice] = useState(screen?.key==="blank"?"Add campaign details and at least one quest before launch.":"");
  const [templateName,setTemplateName]=useState("");
  const go=(key:string)=>onNavigate?onNavigate(key):location.assign(`?screen=${key}`);
  const [modal,setModal] = useState<"history"|"launch"|"reset"|"save-template"|null>(null);
  const [deleting,setDeleting] = useState<number|null>(null);
  const [showErrors,setShowErrors] = useState(false);
  const summary = useMemo(() => summarizeRewardCreation(draft),[draft]);
  const totals = [...summary.totals].map(([asset,amount]) => `${units(amount)} ${symbol(asset)}`).join(" + ");
  const titleErrors = Object.fromEntries(draft.quests.filter(quest => !quest.title.trim()).map(quest => [`quest.${quest.id}.title`,"Enter a quest title."]));
  const errors: Record<string,string> = {...summary.errors,...titleErrors,...(!draft.title.trim()?{title:"Enter a campaign title."}:{}),...(!draft.quests.length?{quests:"Add at least one quest."}:{})};
  const valid = Object.keys(errors).length === 0;
  useEffect(() => {try {setSaved(readRewardCreationDraft(localStorage.getItem(rewardCreationStorageKey)));} catch {/* Saving remains optional. */} if (new URLSearchParams(location.search).get("screen") === "reviewers") setTab("permission");},[]);
  const set = (patch:Partial<RewardCreationDraft>) => {setDraft(previous => ({...previous,...patch}));setNotice("");};
  const questSet = (id:number,patch:Partial<RewardCreationQuest>) => set({quests:draft.quests.map(quest => quest.id === id ? {...quest,...patch} : quest)});
  const rewardSet = (quest:RewardCreationQuest,id:number,patch:Partial<RewardCreationRow>) => questSet(quest.id,{rewards:quest.rewards.map(row => row.id === id ? {...row,...patch} : row)});
  const save = () => {
    const record = {draft,savedAt:new Date().toISOString()};
    try {localStorage.setItem(rewardCreationStorageKey,JSON.stringify(record));setSaved(record);setNotice("");show("success","Draft saved on this device.");} catch {setNotice("Unable to save this draft. Check browser storage and try again.");}
  };
  const reset = () => {setDraft(rewardCreationExample());setCollapsed([]);setEditingTasks([]);setShowErrors(false);setModal(null);setNotice("");show("success","Example restored. Your saved draft is still available in Drafts.");};
  const fundingSummary = <section className={styles.funding} aria-label="Upfront funding">
    <h3>Upfront funding</h3><p className={styles.total}>{summary.valid ? totals || "0 CKB" : "Complete reward amounts"}</p>
    {summary.valid ? summary.rows.map(row => <div className={styles.breakdown} key={row.key}><div><p>Quest {row.questIndex+1}</p><small>{row.count.toString()} rewards × {units(row.amount)} {symbol(row.asset)}</small></div><strong>{units(row.total)} {symbol(row.asset)}</strong></div>) : <p className={styles.error}>Fix the highlighted reward fields to see the total.</p>}
  </section>;

  return <div className={shell.shell}>
    <a href="#revamp-main" className={shell.skip}>Skip to content</a>
    <header className={`${shell.header} ${styles.header}`}>
      <a href="/revamp" className={shell.brand} aria-label="CKBoost home"><span className={shell.wordmark} aria-hidden><img src="/assets/revamp/logo-blue.svg" alt="" className={shell.blue}/><img src="/assets/revamp/logo-magenta.svg" alt="" className={shell.magenta}/><span className={shell.ink}/></span></a>
      <nav className={shell.navigation} aria-label="Main navigation"><a href="/revamp" aria-current="page"><span className={shell.navFlag} aria-hidden/>Campaigns</a><a href="/leaderboard"><FigmaIcon name="trophy" size={18}/>Leaderboard</a><a href="/tipping"><FigmaIcon name="udt" size={18}/>Tipping</a></nav>
      <div className={shell.actions}><span className={styles.previewBadge}>Local UI preview</span><RevampButton variant="secondary" size="icon" onClick={toggleTheme} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}><RevampIcon name={theme === "dark" ? "sun" : "moon"}/></RevampButton></div>
    </header>
    <main id="revamp-main" className={styles.main}>
      <Breadcrumb parents={[{label:"Campaigns", href:"/revamp"}]} current={"Create campaign"} />
      <div className={styles.heading}><div><h1>Create campaign</h1><p>Set up your campaign and quests before launch.</p></div><div className={styles.actions}>
        <RevampButton variant="secondary" onClick={() => setModal("history")}>Drafts</RevampButton>
        <DropdownMenu.Root defaultOpen={screen?.key==="creation-more"}><DropdownMenu.Trigger asChild><RevampButton variant="secondary" size="icon" aria-label="More actions">···</RevampButton></DropdownMenu.Trigger><DropdownMenu.Portal container={portalContainer ?? undefined}><DropdownMenu.Content className={styles.menu} align="end" sideOffset={4}><DropdownMenu.Item onSelect={()=>go("choose-template")}>Use template</DropdownMenu.Item><DropdownMenu.Item onSelect={()=>{setTemplateName(draft.title);setModal("save-template");}}>Save as template</DropdownMenu.Item><DropdownMenu.Item onSelect={() => setModal("reset")}>Restore example</DropdownMenu.Item></DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>
        <RevampButton variant="secondary" onClick={save}><RewardAsset name="save"/>Save as draft</RevampButton>
        <RevampButton onClick={() => {setShowErrors(true);if (valid) setModal("launch");else {setNotice("Complete the highlighted fields before reviewing launch.");setTab(draft.title.trim()?"quests":"overview");}}}>{draft.quests.some(quest => quest.rewards.length) ? "Fund & Launch" : "Launch"}</RevampButton>
      </div></div>
      {snackbar}
      {notice && <p className={styles.notice} role="status">{notice}</p>}
      <div className={styles.columns}><div className={styles.editor}>
        <div className={styles.tabs} role="tablist" aria-label="Campaign setup">{["overview","quests","permission"].map(value => <button key={value} role="tab" id={`reward-tab-${value}`} aria-controls={`reward-panel-${value}`} aria-selected={tab === value} tabIndex={tab === value ? 0 : -1} onKeyDown={event => {const tabs=["overview","quests","permission"];const index=tabs.indexOf(value);const next=event.key==="ArrowRight"?tabs[(index+1)%3]:event.key==="ArrowLeft"?tabs[(index+2)%3]:event.key==="Home"?tabs[0]:event.key==="End"?tabs[2]:null;if(next){event.preventDefault();setTab(next);document.getElementById(`reward-tab-${next}`)?.focus();}}} onClick={() => setTab(value)}>{value[0].toUpperCase()+value.slice(1)}</button>)}</div>
        <section role="tabpanel" id={`reward-panel-${tab}`} aria-labelledby={`reward-tab-${tab}`}>
        {tab === "overview" ? <div className={styles.quest}><h2>Campaign details</h2>
          <div className={styles.coverUpload}><div><strong>Campaign cover</strong><p>Use an image for your campaign card.</p></div><label className={styles.uploadButton}>Upload cover<input type="file" accept="image/*" aria-label="Upload campaign cover" onChange={event=>{const file=event.target.files?.[0];if(!file)return;if(!file.type.startsWith("image/")||file.size>5_000_000){setNotice("Choose an image smaller than 5 MB.");return;}const reader=new FileReader();reader.onload=()=>set({cover:String(reader.result)});reader.readAsDataURL(file);}}/></label>{draft.cover&&<button className={styles.textAction} onClick={()=>set({cover:""})}>Remove</button>}</div>
          <Field label="Campaign title *" error={showErrors?errors.title:undefined}><RevampInput aria-label="Campaign title" value={draft.title} onChange={event => set({title:event.target.value})}/></Field>
          <Field label="Summary"><RevampTextarea aria-label="Campaign summary" value={draft.summary} onChange={event => set({summary:event.target.value})}/></Field>
          <Field label="Difficulty"><RevampSelect label="Campaign difficulty" value={draft.difficulty} options={difficulties} onValueChange={difficulty => set({difficulty})}/></Field>
          <Field label="Categories"><RevampInput aria-label="Campaign categories" value={draft.categories} onChange={event => set({categories:event.target.value})}/></Field>
          <div className={styles.threeColumns}><Field label="Start time"><RevampInput type="datetime-local" aria-label="Campaign start time" value={draft.start??""} onChange={event=>set({start:event.target.value})}/></Field><Field label="End time"><RevampInput type="datetime-local" aria-label="Campaign end time" value={draft.end??""} onChange={event=>set({end:event.target.value})}/></Field><Field label="Time zone"><RevampSelect label="Campaign time zone" value={draft.timeZone??"Asia/Shanghai"} options={[{value:"Asia/Shanghai",label:"UTC+08:00"},{value:"UTC",label:"UTC+00:00"}]} onValueChange={timeZone=>set({timeZone})}/></Field></div>
          <Field label="Description"><DescriptionEditor aria-label="Campaign full description" placeholder="Describe your campaign and what contributors will learn." value={draft.description??""} onValueChange={text=>set({description:text})}/></Field>
          <Field label="Rules"><RevampTextarea aria-label="Campaign rules" placeholder="Add eligibility requirements and campaign rules." value={draft.rules??""} onChange={event=>set({rules:event.target.value})}/></Field>
        </div> : tab === "permission" ? <RewardReviewerInvitation reviewers={draft.reviewers ?? []} onChange={reviewers => set({reviewers})} openOptions={screen?.key==="reviewer-options"}/> : <div className={styles.quests}>
          {draft.quests.map((quest,index) => <article data-reorder-item className={`${styles.quest} ${card.reorderItem}`} key={quest.id} aria-label={`Quest ${index+1} editor`}>
            <div className={styles.questHeading}>
              <ReorderHandle label={`quest ${index+1}`} index={index} count={draft.quests.length}
                onMove={to=>set({quests:moveItem(draft.quests,index,to)})}/>
              <button className={styles.collapse} aria-label={`${collapsed.includes(quest.id)?"Expand":"Collapse"} quest ${index+1}`} aria-expanded={!collapsed.includes(quest.id)} aria-controls={`reward-quest-${quest.id}`} onClick={() => setCollapsed(previous => previous.includes(quest.id)?previous.filter(id => id!==quest.id):[...previous,quest.id])}><span className={styles.disclosure} aria-hidden="true" style={{transform:collapsed.includes(quest.id)?"rotate(-90deg)":undefined}}/></button><h2>Quest #{index+1}</h2><RevampButton variant="secondary" size="icon" intent="danger" aria-label="Delete quest" title={`Delete quest #${index+1}`} onClick={() => setDeleting(quest.id)}><FigmaIcon name="trash" size={18}/></RevampButton></div>
            {!collapsed.includes(quest.id) && <div className={styles.questFields} id={`reward-quest-${quest.id}`}>
              <Field label="Title *" error={showErrors?errors[`quest.${quest.id}.title`]:undefined}><RevampInput aria-label={`Quest ${index+1} title`} value={quest.title} onChange={event => questSet(quest.id,{title:event.target.value})}/></Field>
              <Field label="Description"><RevampInput aria-label={`Quest ${index+1} description`} value={quest.description} onChange={event => questSet(quest.id,{description:event.target.value})}/></Field>
              <div className={styles.threeColumns}>
                <Field label="Points per approved submission" error={summary.errors[`quest.${quest.id}.points`]}><RevampInput aria-label={`Quest ${index+1} points`} inputMode="numeric" value={quest.points} onChange={event => questSet(quest.id,{points:event.target.value})}/></Field>
                <Field label="Difficulty"><RevampSelect label={`Quest ${index+1} difficulty`} value={quest.difficulty} options={difficulties} onValueChange={difficulty => questSet(quest.id,{difficulty})}/></Field>
                <Field label="Estimated time"><RevampInput aria-label={`Quest ${index+1} estimated time in minutes`} value={quest.minutes} onChange={event => questSet(quest.id,{minutes:event.target.value})}/></Field>
              </div>
              <div className={styles.subtasks}><h3>Subtasks ({quest.subtasks.length})</h3>
                {quest.subtasks.map((task,taskIndex) => <div key={task.id} data-reorder-item className={`${styles.task} ${card.reorderItem}`}>
                  <ReorderHandle label={`subtask ${taskIndex+1} in quest ${index+1}`} index={taskIndex} count={quest.subtasks.length}
                    onMove={to=>questSet(quest.id,{subtasks:moveItem(quest.subtasks,taskIndex,to)})}/>
                  {editingTasks.includes(quest.id) ? <><RevampInput aria-label={`Quest ${index+1} subtask ${taskIndex+1} instructions`} value={task.instructions} onChange={event => questSet(quest.id,{subtasks:quest.subtasks.map(value => value.id===task.id?{...value,instructions:event.target.value}:value)})}/><button className={styles.close} aria-label={`Remove subtask ${taskIndex+1} from quest ${index+1}`} onClick={() => questSet(quest.id,{subtasks:quest.subtasks.filter(value => value.id!==task.id)})}><FigmaIcon name="trash" size={18}/></button></> : <button className={styles.taskSummary} onClick={() => setEditingTasks(previous => [...previous,quest.id])}>{task.instructions || "Add submission instructions"}</button>}
                </div>)}
                <button className={styles.textAction} onClick={() => {questSet(quest.id,{subtasks:[...quest.subtasks,{id:nextId(quest.subtasks),instructions:""}]});setEditingTasks(previous => [...previous,quest.id]);}}><RewardAsset name="plus"/>Add subtask</button>
              </div>
              <div className={styles.divider}/><div className={styles.rewardHeading}><h3>Fixed token reward{quest.rewards.length>1?"s":""}</h3><span>(optional)</span></div>
              <p className={styles.muted}>Contributors can claim {quest.rewards.length>1?"these rewards":"this reward"} after approval. You can top up during approval.</p>
              {quest.rewards.map((row,rowIndex) => {const key = `quest.${quest.id}.reward.${row.id}`;return <div className={styles.rewardRow} key={row.id}>
                <Field label="Reward asset" error={summary.errors[`${key}.asset`]}><RevampSelect label={`Quest ${index+1} reward ${rowIndex+1} asset`} value={row.asset} options={rewardPreviewAssets.map(asset => ({value:asset.id,label:asset.symbol,disabled:quest.rewards.some(other => other.id!==row.id && other.asset===asset.id)}))} onValueChange={asset => rewardSet(quest,row.id,{asset:asset as RewardCreationRow["asset"]})}/></Field>
                <Field label="Reward per approved submission" error={summary.errors[`${key}.amount`]}><RevampInput aria-label={`Quest ${index+1} reward ${rowIndex+1} amount`} inputMode="decimal" aria-invalid={Boolean(summary.errors[`${key}.amount`])} value={row.amount} onChange={event => rewardSet(quest,row.id,{amount:event.target.value})}/></Field>
                <Field label="Submissions to fund upfront" error={summary.errors[`${key}.count`]}><RevampInput aria-label={`Quest ${index+1} reward ${rowIndex+1} submissions to fund`} inputMode="numeric" aria-invalid={Boolean(summary.errors[`${key}.count`])} value={row.count} onChange={event => rewardSet(quest,row.id,{count:event.target.value})}/></Field>
                <RevampButton variant="secondary" size="icon" className={styles.danger} aria-label={`Remove reward ${rowIndex+1} from quest ${index+1}`} onClick={() => questSet(quest.id,{rewards:quest.rewards.filter(value => value.id!==row.id)})}><FigmaIcon name="trash" size={18}/></RevampButton>
              </div>;})}
              <button className={styles.textAction} disabled={quest.rewards.length>=rewardPreviewAssets.length} onClick={() => {const asset = rewardPreviewAssets.find(value => !quest.rewards.some(row => row.asset===value.id));if(asset)questSet(quest.id,{rewards:[...quest.rewards,{id:nextId(quest.rewards),asset:asset.id,amount:"",count:"0"}]});}}><RewardAsset name="plus"/>Add token reward</button>
            </div>}
          </article>)}
          {showErrors && errors.quests && <p className={styles.error} role="alert">{errors.quests}</p>}
          <button type="button" className={card.addQuest} onClick={questSetNew}>Add quest</button>
        </div>}
        </section>
      </div><aside className={styles.preview} aria-label="Campaign preview"><h2>Campaign preview</h2>
        <article className={card.previewCard}><div className={card.previewSurface}><div className={card.cover}>{draft.cover?<img src={draft.cover} alt="Campaign cover"/>:<span className={card.defaultCover} role="img" aria-label="Orbit default cover"/>}<RevampTag tone="cyan" pill className={card.previewStatus}>Upcoming</RevampTag></div><div className={card.previewContent}>
          <div className={card.previewIntro}><h3>{draft.title.trim()||"Campaign title"}</h3><p className={card.previewSummary}>{draft.summary.trim()||"Your campaign summary will appear here."}</p></div>
          <div className={card.tags}><RevampTag tone={draft.difficulty==="1"?"green":draft.difficulty==="3"?"rose":"amber"}>{difficulties.find(value => value.value===draft.difficulty)!.label}</RevampTag>{[...new Set(draft.categories.split(",").map(value => value.trim()).filter(Boolean))].map((category,index) => <RevampTag key={category} tone={index%2?"teal":"cyan"}>{category}</RevampTag>)}</div>
          <div className={card.previewDetails}><div className={card.previewSchedule}><span>Start time</span><p>{draft.start?draft.start.replace("T",", ")+(draft.timeZone==="UTC"?" (UTC+00:00)":" (UTC+08:00)"):"Choose a campaign schedule"}</p></div><div className={card.previewReward}><span>Rewards</span><div className={card.rewardAmounts}><strong><FigmaIcon name="trophy" size={16}/>{draft.quests.some(quest => summary.errors[`quest.${quest.id}.points`])?"—":creationRewardRange(draft.quests.map(quest=>BigInt(quest.points)),amount=>amount.toLocaleString("en-US"))} Points</strong>{summary.valid && [...summary.perApproval.keys()].map(asset => <strong key={asset}><FigmaIcon name={asset==="ckb"?"ckb":"udt"} size={16}/>{creationRewardRange(summary.rows.filter(row=>row.asset===asset).map(row=>row.amount),value=>units(value))} {symbol(asset)}</strong>)}</div></div></div>
        </div></div></article>
        {draft.quests.some(quest => quest.rewards.length) && <><div className={styles.previewDivider}/>{fundingSummary}</>}
      </aside></div>
    </main>
    <footer className={styles.footer}><span>© {new Date().getFullYear()} CKBoost</span><p>Sample data · Drafts stay on this device · No transactions</p></footer>
    {deleting!==null && <PreviewDialog title="Delete quest?" description="This removes the quest and its reward settings from your local preview." onClose={() => setDeleting(null)}><div className={styles.dialogActions}><RevampButton variant="secondary" onClick={() => setDeleting(null)}>Cancel</RevampButton><RevampButton intent="danger" onClick={() => {set({quests:draft.quests.filter(quest => quest.id!==deleting)});setDeleting(null);}}><FigmaIcon name="trash" size={18}/>Delete quest</RevampButton></div></PreviewDialog>}
    {modal==="history" && <PreviewDialog interactive title="Drafts" description="Saved locally on this browser. No campaign has been published." onClose={() => setModal(null)}>{saved ? <><div className={styles.draftItem}><strong>{saved.draft.title||"Untitled campaign"}</strong><p>{saved.draft.quests.length} quest{saved.draft.quests.length===1?"":"s"} · {new Date(saved.savedAt).toLocaleString()}</p></div><p className={styles.muted}>Loading replaces the current preview. Save your current changes first if you want to keep them.</p><div className={styles.dialogActions}><RevampButton variant="secondary" onClick={() => setModal(null)}>Cancel</RevampButton><RevampButton onClick={() => {setDraft(saved.draft);setCollapsed([]);setEditingTasks([]);setModal(null);setShowErrors(false);setNotice("");show("success","Saved draft loaded.");}}>Load draft</RevampButton></div></> : <p>No saved drafts yet. Choose Save as draft to keep your changes.</p>}</PreviewDialog>}
    {modal==="save-template"&&<PreviewDialog interactive title="Save campaign template" description="Keep the campaign setup on this device for reuse. No campaign will be published." onClose={()=>setModal(null)}><Field label="Template name"><RevampInput aria-label="Template name" maxLength={100} value={templateName} onChange={event=>setTemplateName(event.target.value)}/></Field><div className={styles.dialogActions}><RevampButton variant="secondary" onClick={()=>setModal(null)}>Cancel</RevampButton><RevampButton disabled={!templateName.trim()} onClick={()=>{try{localStorage.setItem("ckboost:reward-ui-template:v1",JSON.stringify({name:templateName.trim(),draft:{...draft,reviewers:[],start:"",end:""}}));setNotice("");show("success",`Template “${templateName.trim()}” saved on this device.`);setModal(null);}catch{setNotice("Unable to save this template. Check browser storage and try again.");}}}>Save template</RevampButton></div></PreviewDialog>}
    {modal==="reset" && <PreviewDialog title="Restore example?" description="This replaces the current preview with the Figma example. Your saved draft stays available." onClose={() => setModal(null)}><div className={styles.dialogActions}><RevampButton variant="secondary" onClick={() => setModal(null)}>Cancel</RevampButton><RevampButton onClick={reset}>Restore example</RevampButton></div></PreviewDialog>}
    {modal==="launch" && <PreviewDialog title="Review campaign funding" description="Local UI preview only. No wallet request or transaction will be sent." onClose={() => setModal(null)}><div className={styles.draftItem}><strong>{draft.title}</strong><p>{draft.quests.length} quest{draft.quests.length===1?"":"s"} · {summary.points.toLocaleString("en-US")} Points across quests</p></div>{fundingSummary}<p className={styles.muted}>Network fees and cell storage are calculated when transaction integration is available. Mainnet prizes paid separately by an organizer are not included here.</p><div className={styles.dialogActions}><RevampButton variant="secondary" onClick={() => setModal(null)}>Back to editing</RevampButton><RevampButton onClick={()=>go("reviewer-edit")}>Preview campaign</RevampButton></div></PreviewDialog>}
  </div>;

  function questSetNew() {set({quests:[...draft.quests,newRewardCreationQuest(nextId(draft.quests))]});}
}
