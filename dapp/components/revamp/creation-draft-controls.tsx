"use client";

import { useState } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import type { CreationDraftRecord } from "@/lib/revamp/creation-store";
import { ThemeIcon } from "./theme-icon";
import { CreationModal } from "./creation-modal";
import { useRevampTheme } from "./theme";
import { RevampAlert, RevampButton, RevampIcon, RevampInput } from "./ui";
import workspace from "./creation-workspace.module.css";
import styles from "./creation-draft-controls.module.css";

type DialogProps = {
  disabled: boolean;
  onClose: () => void;
};

type TemplatesMenuProps = {
  disabled: boolean;
  canApply: boolean;
  compact?: boolean;
  onDrafts?: () => void;
  onSaveDraft?: () => void;
  onCancel?: () => void;
  onUse: () => void;
  onSave: () => void;
};

export function CreationTemplatesMenu({disabled, canApply, compact = false, onUse, onSave, onDrafts, onSaveDraft, onCancel}: TemplatesMenuProps) {
  const {portalContainer} = useRevampTheme();
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild>
      <RevampButton variant="secondary" className={compact ? styles.more : workspace.templatesTrigger} disabled={disabled && !onCancel}
        aria-label={compact ? "More actions" : undefined} size={compact ? "icon" : "default"}>
        {compact ? <span className={styles.moreIcon} aria-hidden/> : <>Templates <RevampIcon name="caret-down"/></>}
      </RevampButton>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal container={portalContainer ?? undefined}>
      <DropdownMenu.Content className={styles.menu} align="end" sideOffset={8} collisionPadding={16}>
        {onSaveDraft && <DropdownMenu.Item disabled={disabled} onSelect={onSaveDraft}><ThemeIcon name="creation-save" size={16}/>Save as draft</DropdownMenu.Item>}
        {onDrafts && <DropdownMenu.Item disabled={disabled} onSelect={onDrafts}>Draft history</DropdownMenu.Item>}
        <DropdownMenu.Item disabled={disabled || !canApply} onSelect={onUse}>
          {compact ? "Use template" : "Use existing template"}
        </DropdownMenu.Item>
        <DropdownMenu.Item disabled={disabled} onSelect={onSave}>
          {compact ? "Save as template" : "Save current as template"}
        </DropdownMenu.Item>
        {onCancel && <DropdownMenu.Item onSelect={onCancel}>Cancel</DropdownMenu.Item>}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}

type DraftDialogProps = DialogProps & {
  drafts: CreationDraftRecord[];
  onResume: (draft: CreationDraftRecord) => void;
};

function lastSaved({updatedAt, saved}: CreationDraftRecord) {
  const date = new Date(updatedAt);
  const label = saved ? "Last saved" : "Autosaved";
  if (!Number.isFinite(date.getTime())) return label;
  const day = date.toDateString() === new Date().toDateString()
    ? "today" : date.toLocaleDateString("en-US", {year:"numeric", month:"short", day:"numeric"});
  return `${label} ${day} at ${date.toLocaleTimeString("en-GB", {hour:"2-digit", minute:"2-digit"})}`;
}

export function CreationDraftDialog({drafts, disabled, onClose, onResume}: DraftDialogProps) {
  const [selection, setSelection] = useState(drafts[0]?.id);
  const selected = drafts.find(draft => draft.id === selection);
  return <CreationModal open title="Campaign drafts" onClose={onClose}>
    {drafts.length ? <div role="radiogroup" aria-label="Saved drafts" className={workspace.choiceList} data-scroll-inset>
      {drafts.map(record => <label key={record.id}>
        <input type="radio" name="draft" checked={selection === record.id} onChange={() => setSelection(record.id)}/>
        <span><strong>{record.title}</strong><small>{lastSaved(record)}</small></span>
      </label>)}
    </div> : <p className={workspace.caption}>No drafts saved for this account yet.</p>}
    <div className={styles.actions}>
      <RevampButton disabled={disabled || !(selected?.saved || selected?.autosaved)}
        onClick={() => { if (selected) onResume(selected); }}>Resume editing</RevampButton>
    </div>
  </CreationModal>;
}

type SaveTemplateProps = DialogProps & {
  initialName: string;
  onSave: (name: string) => void;
};

export function SaveTemplateDialog({initialName, disabled, onClose, onSave}: SaveTemplateProps) {
  const [name, setName] = useState(initialName);
  const [error, setError] = useState("");
  const canSave = !disabled && Boolean(name.trim());
  return <CreationModal open kind="save-template" title="Save current draft as a template" onClose={onClose}
    description="Dates and reviewers aren’t saved.">
    <form className={styles.form} onSubmit={event => {
      event.preventDefault();
      if (!canSave) return;
      try {
        onSave(name.trim());
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : "Could not save this template. Please try again.");
      }
    }}>
      <label className={styles.name}>
        <span>Template name <span aria-hidden className={workspace.required}>*</span></span>
        <RevampInput aria-label="Template name" required disabled={disabled} placeholder="e.g. Monthly build campaign" value={name}
          onChange={event => { setName(event.target.value); setError(""); }}/>
      </label>
      {error && <RevampAlert tone="error">{error}</RevampAlert>}
      <div className={styles.actions}>
        <RevampButton type="submit" disabled={!canSave}>Save template</RevampButton>
      </div>
    </form>
  </CreationModal>;
}

type LeaveDialogProps = DialogProps & {
  editing?: boolean;
  error?: string | null;
  onDiscard: () => void;
  onSave: () => void;
};

export function LeaveCampaignDialog({editing, disabled, error, onClose, onDiscard, onSave}: LeaveDialogProps) {
  return <CreationModal open kind="compact" title={editing ? "Leave campaign editing?" : "Leave campaign creation?"} onClose={onClose}
    description={editing ? "The published campaign will stay unchanged." : undefined}>
    {error && <RevampAlert tone="error">{error}</RevampAlert>}
    <div className={styles.actions}>
      <RevampButton disabled={disabled} variant="secondary" onClick={onDiscard}>Discard changes</RevampButton>
      <RevampButton disabled={disabled} onClick={onSave}>Save as draft</RevampButton>
    </div>
  </CreationModal>;
}
