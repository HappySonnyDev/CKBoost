"use client";

import { FigmaIcon } from "./figma-icon";
import { useRef, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import type { CreationQuest } from "@/lib/revamp/creation-model";
import { useRevampTheme } from "./theme";
import { RevampButton } from "./ui";
import styles from "./creation-workspace.module.css";
import editor from "./creation-quest-editor.module.css";

type ModalProps = {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  /** For async dialogs whose opener is disabled while preparing the review. */
  returnFocusId?: string;
  children: ReactNode;
  kind?: "save-template" | "compact" | "delete" | "deadline" | "funding";
};

export function CreationModal({open, title, description, onClose, onEscapeKeyDown, returnFocusId, children, kind}: ModalProps) {
  const returnFocus = useRef<HTMLElement | null>(null);
  const {portalContainer} = useRevampTheme();
  return <Dialog.Root open={open} onOpenChange={value => { if (!value) onClose(); }}>
    <Dialog.Portal container={portalContainer ?? undefined}>
      <Dialog.Overlay className={styles.overlay} />
      <Dialog.Content {...(!description && {"aria-describedby":undefined})} className={styles.modal} data-kind={kind} onEscapeKeyDown={onEscapeKeyDown}
        onOpenAutoFocus={() => {
          // Controlled dialogs have no Radix trigger. Menu items disappear on selection.
          const active = document.activeElement;
          const triggerId = returnFocusId ?? active?.closest('[role="menu"]')?.getAttribute("aria-labelledby");
          returnFocus.current = triggerId ? document.getElementById(triggerId) :
            active instanceof HTMLElement && active !== document.body ? active : null;
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          // A replacement dialog may already own the focus.
          if (document.activeElement === document.body && returnFocus.current?.isConnected) {
            returnFocus.current.focus({preventScroll:true});
          }
        }}>
        <div className={styles.modalHeader}>
          <Dialog.Title className={styles.modalTitle}>{title}</Dialog.Title>
          <Dialog.Close className={styles.closeModal} aria-label={kind === "delete" ? "Keep quest" : "Close dialog"} />
          {description && <Dialog.Description className={styles.modalDescription}>{description}</Dialog.Description>}
        </div>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

type DeleteProps = {
  quest: Pick<CreationQuest, "title" | "subtasks" | "deletionBlockedReason">;
  number: number;
  disabled: boolean;
  onClose: () => void;
  onDelete: () => void;
};

export function QuestDeleteDialog({quest, number, disabled, onClose, onDelete}: DeleteProps) {
  const count = quest.subtasks.length;
  const title = quest.title.trim() || "Untitled quest";
  const message = count
    ? `Deleting “${title}” will also delete its ${count} ${count === 1 ? "subtask" : "subtasks"}. This action can’t be undone.`
    : `Deleting “${title}” can’t be undone.`;
  return <CreationModal open kind="delete" title={`Delete Quest ${number}?`}
    description={quest.deletionBlockedReason || message} onClose={onClose}>
    <div className={styles.modalActions}>
      <RevampButton className={editor.confirmDelete} intent="danger" disabled={disabled || Boolean(quest.deletionBlockedReason)} onClick={onDelete}>
        <FigmaIcon name="trash" size={18}/>Delete quest
      </RevampButton>
    </div>
  </CreationModal>;
}
