"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Tooltip from "@radix-ui/react-tooltip";
import { useRevampTheme } from "./theme";
import controls from "./revamp.module.css";
import ui from "./reward-workflow-preview.module.css";
import styles from "./reward-conclusion.module.css";

export function RewardConclusionSteps({
  step, locked, onStep,
}: {
  step: number;
  locked?: boolean;
  onStep: (step: number) => void;
}) {
  const steps = useRef<HTMLOListElement>(null);
  const previous = useRef(step);
  useLayoutEffect(() => {
    if (previous.current === step) return;
    previous.current = step;
    const dialog = steps.current?.closest<HTMLElement>('[role="dialog"]');
    if (!dialog) return;
    dialog.scrollTop = 0;
    dialog.querySelector<HTMLElement>("[data-step-title]")?.focus({ preventScroll: true });
  }, [step]);
  return (
    <ol ref={steps} className={ui.steps} aria-label="Campaign conclusion progress">
      {["Winners", "Rewards", "Review"].map((label, index) => {
        const number = index + 1;
        const complete = number < step;
        return (
          <li key={label} data-active={number === step} data-complete={complete}>
            <button type="button" aria-current={number === step ? "step" : undefined}
              disabled={locked || !complete} onClick={() => onStep(number)}>
              <span aria-hidden>{!complete && number}</span>
              {label}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

export function RewardActionDialog({
  title,
  description,
  wide,
  busy,
  returnFocus,
  onClose,
  children,
}: {
  title: string;
  description: string;
  wide?: boolean;
  busy: boolean;
  returnFocus?: HTMLElement | null;
  onClose: () => void;
  children: ReactNode;
}) {
  const { portalContainer } = useRevampTheme();
  const opener = useRef<HTMLElement | null>(null);
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <Dialog.Portal container={portalContainer ?? undefined}>
        <Dialog.Overlay className={ui.overlay} />
        <Dialog.Content
          className={ui.modal + " " + styles.dialog}
          data-wide={wide || undefined}
          data-layout={wide ? undefined : "compact"}
          onOpenAutoFocus={() => {
            if (document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // A menu item may already be unmounted. Restore its persistent trigger after the focus trap closes.
            const target = returnFocus ?? opener.current;
            if (target?.isConnected && document.activeElement === document.body)
              target.focus({ preventScroll: true });
          }}
        >
          <div className={ui.modalHeading}>
            <Dialog.Title data-step-title={wide || undefined} tabIndex={wide ? -1 : undefined}>{title}</Dialog.Title>
            <Dialog.Close className={ui.close} aria-label="Close dialog" disabled={busy}>
              <span aria-hidden />
            </Dialog.Close>
            <Dialog.Description>{description}</Dialog.Description>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export const organizerPayoutHint = "Paid separately by the organizer.";
export const assetMenuPlacement = { align: "start", alignOffset: 6, sideOffset: 2, collisionPadding: 16 } as const;

export function OrganizerPayoutInfo() {
  const { portalContainer } = useRevampTheme();
  const [open, setOpen] = useState(false);
  return (
    <Tooltip.Provider delayDuration={100}>
      <Tooltip.Root open={open} onOpenChange={setOpen}>
        <Tooltip.Trigger
          className={styles.info}
          aria-label="How is Mainnet CKB paid?"
          onClick={(event) => {
            event.preventDefault();
            setOpen(!open);
          }}
        >
          <span aria-hidden />
        </Tooltip.Trigger>
        <Tooltip.Portal container={portalContainer ?? undefined}>
          {/* The trigger adds 2px padding around the 16px icon. Keep an 8px visible gap. */}
          <Tooltip.Content side="right" sideOffset={6} collisionPadding={16} className={controls.tooltip}>
            {organizerPayoutHint}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
