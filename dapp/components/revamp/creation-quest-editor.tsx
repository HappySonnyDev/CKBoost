"use client";
import { CreationModal } from "./creation-modal";
import { newCreationQuest } from "@/lib/revamp/creation-model";
import { subtaskTypes } from "@/lib/revamp/subtask-types";
import { moveItem, ReorderHandle } from "./reorder-handle";
import { ThemeIcon } from "./theme-icon";
import { FigmaIcon } from "./figma-icon";
import {RichTextEditor} from "./rich-text-editor";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import type { CreationErrors, CreationQuest, CreationSubtask } from "@/lib/revamp/creation-model";
import { buildCampaignRewards, type CampaignRewardDisplay } from "@/lib/revamp/campaign-rewards";
import { RevampButton, RevampInput, RevampSelect, RevampTag, RevampTextarea } from "./ui";
import styles from "./creation-workspace.module.css";
import editor from "./creation-quest-editor.module.css";
import {CreationQuestRewards} from "./creation-rewards";
import type {CreationRewardAsset} from "@/lib/revamp/creation-rewards";

export function CreationAsset({name}:{name:"expand"|"collapse"|"plus"|"close"|"copy"|"remove"|"check"|"save"}) {
  if(name==="copy") return <span className={styles.copyIcon} aria-hidden="true">{Array.from({length:8},(_,index)=><i key={index}/>)}</span>;
  const size = {expand:24, collapse:24, plus:18, close:16, remove:16, save:16, check:14}[name];
  return <ThemeIcon name={`creation-${name}`} size={size}/>;
}
export function CreationField({label,error,hint,errorKey,children}:{label:string;errorKey?:string;error?:string;hint?:string;children:React.ReactNode}) {
  return <div className={styles.field} data-invalid={Boolean(error)} data-error-key={errorKey}><div className={styles.fieldLabel}><span>{label.endsWith(" *")?<>{label.slice(0,-2)} <span className={styles.required}>*</span></>:label}</span>{hint&&<small>{hint}</small>}</div>{children}{error&&<p className={styles.fieldError} role="alert" id={errorKey ? `${errorKey}-error` : undefined}>{error}</p>}</div>;
}
const difficulties=[{value:"1",label:"Easy"},{value:"2",label:"Intermediate"},{value:"3",label:"Hard"}];
export {difficulties as creationDifficulties};

/** Match a 40px input for short text. Grow and shrink with wrapping on resize. */
function QuestText(props: ComponentProps<typeof RevampTextarea>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const field = ref.current;
    if (!field || globalThis.CSS?.supports?.("field-sizing", "content")) return;
    const fit = () => {
      field.style.height = "auto";
      field.style.height = `${field.scrollHeight + 2}px`;
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    let width = field.clientWidth;
    const observer = new ResizeObserver(() => {
      if (width === field.clientWidth) return;
      width = field.clientWidth;
      fit();
    });
    observer.observe(field);
    return () => observer.disconnect();
  }, [props.value, props.placeholder]);
  return <RevampTextarea {...props} ref={ref} rows={1} className={editor.text}/>;
}

function hasSubtaskInput(task:CreationSubtask) {
  return Boolean(task.title.trim() || task.description.trim() || task.evidence?.trim() ||
    task.type!==subtaskTypes[0].value || task.required!==true);
}

function hasQuestInput(quest:CreationQuest) {
  const defaults=newCreationQuest(quest.id);
  return Boolean(quest.original || quest.title.trim() || quest.description.trim() ||
    quest.longDescription?.trim() || quest.requirements?.trim() || quest.rewards?.length ||
    quest.rewardAssets?.length || quest.points!==defaults.points || quest.minutes!==defaults.minutes ||
    quest.difficulty!==defaults.difficulty || quest.ckb!==defaults.ckb || quest.quota!==defaults.quota ||
    quest.subtasks.some(hasSubtaskInput));
}

function questSummary(quest: CreationQuest, compact: boolean) {
  const count = quest.subtasks.length;
  const required = quest.subtasks.filter(task => task.required === true).length;
  const points = /^\d+$/.test(quest.points) ? quest.points.replace(/^0+(?=\d)/, "") : "—";
  const summary = `${points} point${points === "1" ? "" : "s"} · ${count} subtask${count === 1 ? "" : "s"}`;
  return compact ? summary : `${summary} · ${required} required response${required === 1 ? "" : "s"}`;
}

type EditorProps = {
  quest: CreationQuest;
  savedQuest?: CreationQuest;
  index: number;
  total: number;
  errors: CreationErrors;
  disabled: boolean;
  readOnly?: boolean;
  focusError?: {key: string};
  onChange: (quest: CreationQuest) => void;
  onDelete: (confirm: boolean) => void;
  onMove: (to: number) => void;
  rewardAssets?: CreationRewardAsset[];
  display?: CampaignRewardDisplay;
};

function focusQuestField(panel: HTMLElement, key: string, quest: CreationQuest, number: number) {
  let target = Array.from(panel.querySelectorAll<HTMLElement>("[data-error-key]"))
    .find(field => field.dataset.errorKey === key)?.querySelector<HTMLElement>("input, textarea:not([aria-hidden=true]), iframe, [role=combobox]");
  const reward = /^quest\.\d+\.reward\.(\d+)\.(asset|count|amount)$/.exec(key);
  if (reward) {
    const row = quest.rewards?.findIndex(item => item.id === Number(reward[1])) ?? -1;
    const field = reward[2] === "count" ? "upfront submissions" : reward[2];
    target = panel.querySelector<HTMLElement>(`[aria-label="Quest ${number} reward ${row + 1} ${field}"]`);
  }
  (target ?? panel).focus();
}

export function CreationQuestEditor({
  quest, savedQuest, index, total, errors, disabled, readOnly = false, focusError,
  onChange, onDelete, onMove, rewardAssets, display,
}: EditorProps) {
  const [collapsed, setCollapsed] = useState(readOnly);
  const [lastRequest, setLastRequest] = useState<EditorProps["focusError"]>(undefined);
  const [deletingTask, setDeletingTask] = useState<number | null>(null);
  const deleteIndex = quest.subtasks.findIndex(task => task.id === deletingTask);
  function removeTask(index: number) {
    if (inactive || locked || index < 0) return;
    setDeleted({task:quest.subtasks[index], index});
    set({subtasks:quest.subtasks.filter((_,i)=>i!==index)});
    setDeletingTask(null);
  }
  const [deleted, setDeleted] = useState<{task: CreationSubtask; index: number} | null>(null);
  const [cleared, setCleared] = useState<Pick<CreationQuest, "title" | "description" | "longDescription" | "points" | "minutes" | "difficulty" | "subtasks"> | null>(null);
  const panel = useRef<HTMLElement>(null);
  const handled = useRef<EditorProps["focusError"]>(undefined);
  const key = `quest.${quest.id}`;
  const number = index + 1;
  const isSaved = Boolean(savedQuest || quest.original);
  const originalRewards = useMemo(() => {
    if (!display || !quest.original?.rewards_on_completion?.length) return [];
    return buildCampaignRewards({quests:[quest.original]}, display).filter(reward => reward.kind !== "points");
  }, [quest.original, display]);
  const locked = Boolean(quest.original && quest.requiredLocked);
  const inactive = disabled || readOnly;
  const hasErrors = Object.keys(errors).some(name => name.startsWith(`${key}.`));
  // A collapsed card in a list is a summary. Keep warnings and any
  // fixed reward or deletion restrictions visible on the full version.
  const compact = collapsed && total > 1 && !readOnly && !hasErrors &&
    Boolean(quest.title.trim()) && !quest.deletionBlockedReason && !originalRewards.length;
  const toggle = () => setCollapsed(previous => !previous);

  // Open the target card on a new request only. A user can close it again
  // even when the previous validation errors still appear in the sidebar.
  const request = !inactive && focusError?.key.startsWith(`${key}.`) ? focusError : undefined;
  if (request && request !== lastRequest) {
    setLastRequest(request);
    setCollapsed(false);
  }
  useEffect(() => {
    if (!request || handled.current === request || !panel.current) return;
    focusQuestField(panel.current, request.key, quest, number);
    handled.current = request;
  }, [request, quest, number]);

  function set(patch: Partial<CreationQuest>) {
    if (inactive) return;
    setCleared(null);
    onChange({...quest, ...patch});
  }
  function taskSet(id: number, patch: Partial<CreationSubtask>) {
    set({subtasks: quest.subtasks.map(task => task.id === id ? {...task, ...patch} : task)});
  }
  function clearFields() {
    if (inactive || locked) return;
    const {title, description, longDescription, points, minutes, difficulty, subtasks} = quest;
    setDeleted(null);
    setCleared({title, description, longDescription, points, minutes, difficulty, subtasks});
    // Retain identities, response settings, evidence and all reward definitions.
    onChange({...quest, title: "", description: "", longDescription: "", points: "", minutes: "", difficulty: 1,
      subtasks: subtasks.map(task => ({...task, title: "", description: ""}))});
  }
  function field(name: string) {
    return {errorKey: name, error: errors[name]};
  }
  function inputError(name: string) {
    return {"aria-invalid": Boolean(errors[name]), "aria-describedby": errors[name] ? `${name}-error` : undefined};
  }

  return <section ref={panel} tabIndex={-1} data-reorder-item data-quest-id={quest.id} data-collapsed={collapsed} data-saved={isSaved}
    data-compact={compact} data-multiple={total > 1}
    className={`${styles.panel} ${editor.card} ${styles.reorderItem}`} aria-label={`Quest ${number} editor`}>
    <div className={styles.questHeading}>
      {!readOnly && <ReorderHandle label={`quest ${number}`} index={index} count={total}
        disabled={disabled} onMove={onMove}/>}
      <button type="button" className={editor.toggle} onClick={toggle} aria-expanded={!collapsed}
        aria-label={`${collapsed ? "Expand" : "Collapse"} quest ${number}`}>
        <CreationAsset name={collapsed ? "expand" : "collapse"}/>
      </button>
      <div className={editor.heading}>
        <h2><button type="button" className={styles.questTitle} onClick={toggle} aria-expanded={!collapsed}>
          Quest #{number}{collapsed && quest.title.trim() ? `${compact ? " " : " · "}${quest.title.trim()}` : ""}
        </button></h2>
        {collapsed && <p className={editor.summary}>{questSummary(quest, compact)}</p>}
        {originalRewards.length > 0 && <p className={`${editor.summary} ${styles.rewardAmounts}`}>
          <span>Fixed rewards per approved submission</span>
          {originalRewards.map(reward => <strong key={reward.key}>{reward.amount} {reward.label}</strong>)}
        </p>}
      </div>
      {!readOnly && <RevampButton variant="secondary" size="icon" intent="danger" onClick={()=>onDelete(hasQuestInput(quest))}
        aria-label="Delete quest" title={`Delete quest #${number}`}
        disabled={disabled || Boolean(quest.deletionBlockedReason)}
        aria-describedby={quest.deletionBlockedReason ? `quest-${quest.id}-delete-reason` : undefined}>
        <FigmaIcon name="trash" size={18}/>
      </RevampButton>}
    </div>
    {!readOnly && collapsed && hasErrors && <RevampTag tone="rose">Complete required fields</RevampTag>}
    {!readOnly && quest.deletionBlockedReason &&
      <p id={`quest-${quest.id}-delete-reason`} className={styles.caption}>{quest.deletionBlockedReason}</p>}
    {!collapsed && <fieldset className={`${styles.questFields} ${editor.fields}`} disabled={inactive}>
      {errors[`${key}.rewards`] && <p className={styles.fieldError} role="alert">{errors[`${key}.rewards`]}</p>}
      <CreationField label="Title *" {...field(`${key}.title`)}>
        <QuestText aria-label={`Quest ${number} title`} value={quest.title} onChange={event => set({title:event.target.value.replace(/[\r\n]+/g," ")})}
          {...inputError(`${key}.title`)} placeholder="e.g. Complete the Fiber multi-hop tutorial"/>
      </CreationField>
      <CreationField label="Description">
        <QuestText aria-label={`Quest ${number} description`} value={quest.description}
          onChange={event => set({description:event.target.value})} placeholder="Summarize what participants will do."/>
      </CreationField>
      <CreationField label="Long description">
        <RichTextEditor aria-label={`Quest ${number} long description`} rows={5} readOnly={readOnly} disabled={inactive}
          value={quest.longDescription ?? ""} onValueChange={longDescription=>set({longDescription})}
          placeholder="Add detailed instructions for contributors"/>
      </CreationField>
      <div className={styles.threeColumns}>
        <CreationField label={rewardAssets?"Points per approved submission *":"Points *"} {...field(`${key}.points`)}>
          <RevampInput aria-label={`Quest ${number} points`} inputMode="numeric" onFocus={event=>event.currentTarget.select()} value={quest.points}
            {...inputError(`${key}.points`)} onChange={event => set({points:event.target.value})} placeholder="100"/>
        </CreationField>
        <CreationField label="Difficulty *" {...field(`${key}.difficulty`)}>
          <RevampSelect label={`Quest ${number} difficulty`} disabled={inactive} value={String(quest.difficulty)}
            options={difficulties} onValueChange={value => set({difficulty:Number(value)})}/>
        </CreationField>
        <CreationField label="Estimated time (minutes)" hint="Optional" {...field(`${key}.minutes`)}>
          <RevampInput aria-label={`Quest ${number} estimated time`} inputMode="numeric" onFocus={event=>event.currentTarget.select()} value={quest.minutes}
            {...inputError(`${key}.minutes`)} onChange={event => set({minutes:event.target.value})} placeholder="e.g. 30 mins"/>
        </CreationField>
      </div>
      <div className={`${styles.subtaskPanel} ${editor.tasks}`}>
        <h3>Subtasks ({quest.subtasks.length})</h3>
        {!readOnly && locked && <p className={styles.caption}>Response requirements stay locked while submissions are checked, or after the first submission.</p>}
        {quest.subtasks.map((task, taskIndex) => {
          const label = `Quest ${number} subtask ${taskIndex + 1}`;
          const taskKey = `${key}.subtask.${task.id}`;
          const taskTitle = field(`${taskKey}.title`);
          const missingTitle = Boolean(taskTitle.error && !task.title.trim());
          const options = !task.type || subtaskTypes.some(option => option.value === task.type)
            ? subtaskTypes : [...subtaskTypes, {value: task.type, label: task.type}];
          return <div data-reorder-item className={`${styles.subtask} ${editor.task} ${styles.reorderItem}`} key={task.id} role="group" aria-label={label}>
            <div className={styles.questHeading}>
              {!readOnly && <ReorderHandle label={`subtask ${taskIndex + 1} in quest ${number}`}
                index={taskIndex} count={quest.subtasks.length} disabled={locked || disabled}
                onMove={to=>set({subtasks:moveItem(quest.subtasks,taskIndex,to)})}/>}
              <strong className={editor.taskNumber}>Subtask #{taskIndex + 1}</strong>
              {!readOnly && <RevampButton variant="secondary" size="icon" intent="danger"
                title={`Delete subtask #${taskIndex + 1}`} aria-label={`Delete subtask ${taskIndex + 1} from quest ${number}`} disabled={locked || disabled}
                onClick={() => hasSubtaskInput(task) ? setDeletingTask(task.id) : removeTask(taskIndex)}>
                <FigmaIcon name="trash" size={18}/>
              </RevampButton>}
            </div>
            <div className={styles.twoColumns}>
              <CreationField label="Subtask title *" {...taskTitle} error={missingTitle ? "This field is required." : taskTitle.error}>
                <QuestText aria-label={`${label} title`} value={task.title} {...inputError(taskTitle.errorKey)}
                  onChange={event => taskSet(task.id, {title:event.target.value.replace(/[\r\n]+/g," ")})} placeholder={missingTitle ? "Enter a subtask title" : "e.g. Share your project"}/>
              </CreationField>
              <CreationField label="Response type *" {...field(`${taskKey}.type`)}>
                <RevampSelect label={`${label} response type`} disabled={inactive} value={task.type}
                  options={options} onValueChange={type => taskSet(task.id, {type})}/>
              </CreationField>
            </div>
            <CreationField label="Description" {...field(`${taskKey}.description`)}>
              <RichTextEditor rows={4} readOnly={readOnly} disabled={inactive} aria-label={`${label} instructions`} value={task.description} {...inputError(`${taskKey}.description`)}
                onValueChange={description => taskSet(task.id, {description})}
                placeholder={task.type === "url" ? "e.g. Paste a public link to your screenshots." : "e.g. Share one thing you learned."}/>
            </CreationField>
            <div className={styles.inlineBetween}>
              <label className={`${styles.checkbox} ${editor.required}`}>
                <input type="checkbox" checked={task.required === true} disabled={locked || inactive}
                  onChange={event => taskSet(task.id, {required:event.target.checked})}/>
                <span>Required response</span>
              </label>
            </div>
          </div>;
        })}
        {!readOnly && deleted && <p className={styles.undo} role="status">Subtask removed.
          <button type="button" className={styles.textButton} disabled={disabled || locked}
            onClick={() => {
              const subtasks = [...quest.subtasks];
              subtasks.splice(deleted.index, 0, deleted.task);
              set({subtasks});
              setDeleted(null);
            }}>Undo</button>
        </p>}
        {!readOnly && <button className={`${styles.textButton} ${editor.add}`} type="button"
          disabled={disabled || locked || quest.nextSubtaskId > 255}
          onClick={() => set({subtasks:[...quest.subtasks, {id:quest.nextSubtaskId, title:"", type:subtaskTypes[0].value, description:"", evidence:"", required:true}], nextSubtaskId:quest.nextSubtaskId + 1})}>
          <CreationAsset name="plus"/>Add subtask
        </button>}
      </div>
      {rewardAssets && !readOnly && !quest.original && <CreationQuestRewards quest={quest} index={index} assets={rewardAssets} errors={errors} disabled={disabled} onChange={rewards => set({rewards})}/>}
      {isSaved && !readOnly && <div className={editor.actions}>
        {cleared && <p role="status" className={styles.undo}>Fields cleared.
          <button className={styles.textButton} type="button" disabled={disabled || locked} onClick={() => set(cleared)}>Undo</button>
        </p>}
        <RevampButton variant="secondary" disabled={disabled || locked || Boolean(cleared)} onClick={clearFields}>Clear fields</RevampButton>
      </div>}
    </fieldset>}
    {deleteIndex >= 0 && <CreationModal open kind="compact" title={`Delete subtask #${deleteIndex+1}?`} onClose={()=>setDeletingTask(null)}>
      <div className={styles.modalActions}>
        <RevampButton variant="secondary" onClick={()=>setDeletingTask(null)}>Cancel</RevampButton>
        <RevampButton intent="danger" disabled={inactive || locked} onClick={()=>removeTask(deleteIndex)}>Delete subtask</RevampButton>
      </div>
    </CreationModal>}
  </section>;
}
