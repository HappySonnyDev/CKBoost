"use client";

import {useCallback, useId, useState, type ReactNode, type Ref} from "react";
import {SigningPortal, useProgressOutlet} from "./signing-tray";
import {ThemeIcon} from "./theme-icon";
import {LaunchSteps, ProgressWheel, type FourSteps} from "./publication-steps";
import styles from "./creation-launch-dock.module.css";

const completed = {preparing: 0, wallet: 1, submitting: 2, confirming: 3, confirmed: 4} as const;
export type SigningStage = keyof typeof completed;
const transactionSteps = [
  "Prepare transaction", "Sign in your wallet", "Submit transaction to CKB", "Confirm on CKB",
] as const;
const status: Record<SigningStage, string> = {
  preparing: "Preparing your transaction…",
  wallet: "Check the request in your wallet.",
  submitting: "Submitting your signed transaction…",
  confirming: "Waiting for CKB confirmation. No further signature needed.",
  confirmed: "Transaction confirmed.",
};

type Props = {
  title: string;
  stage: SigningStage;
  steps?: FourSteps;
  detail?: string;
  paused?: boolean;
  error?: string | null;
  txHash?: string;
  hasReceipt?: boolean;
  flowId?: string;
  onCancel?: () => void;
  onClose?: () => void;
  children?: ReactNode;
};

// The flow owns its receipt, callbacks and transaction state. The dock only
// controls its presentation. Expanding it can never retry a wallet request.
export function SigningProgress({title, stage, steps = transactionSteps, detail, paused, error,
  txHash, flowId, hasReceipt, onCancel, onClose, children}: Props) {
  const [minimized, setMinimized] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const done = stage === "confirmed";
  // Keep the receipt and follow-up actions reachable if confirmation arrives
  // while collapsed (for example, when claiming more than one reward).
  const canExpandReceipt = done && minimized && (txHash || children);
  // The header can mount the progress row after this component's effects run.
  // Take focus only if the previous dialog or action has disappeared.
  const focusPanel = useCallback((panel: HTMLElement | null) => {
    if (panel && !done && document.activeElement === document.body) panel.focus({preventScroll:true});
  }, [done]);
  if (dismissed && done) return null;
  if (dismissed) setDismissed(false);
  return <ProgressDock txHash={txHash} hasReceipt={hasReceipt} flowId={flowId} title={title} submitted={stage === "confirming" || done} label={title} controlsLabel="signing" panelRef={focusPanel}
    count={completed[stage]} steps={steps} paused={paused} error={error}
    status={detail || (error ? "Check the step below before continuing." : status[stage])}
    minimized={minimized} onMinimize={() => setMinimized(value => !value)}
    wallet={stage === "wallet" && !paused && !error}
    onCancel={onCancel} onClose={canExpandReceipt ? undefined : onClose ?? (done ? () => setDismissed(true) : undefined)}>
    {children}
  </ProgressDock>;
}

export type DockProps = Pick<Props, "txHash" | "flowId" | "title" | "error" | "paused" | "onCancel" | "onClose" | "children"> & {
  submitted?: boolean;
  hasReceipt?: boolean;
  unverified?: boolean;
  closeRef?: Ref<HTMLButtonElement>;
  onRetry?: () => void;
  steps: FourSteps;
  count: number;
  status: string;
  label: string;
  controlsLabel: string;
  minimized: boolean;
  onMinimize: () => void;
  wallet?: boolean;
  underReview?: boolean;
  panelRef?: Ref<HTMLElement>;
  className?: string;
  headerClassName?: string;
};

export function ProgressDock(props: DockProps) {
  const outlet = useProgressOutlet(props);
  return outlet === "monitor" ? null : <StandaloneDock {...props} inline={outlet === "inline"}/>;
}

// QA tools and embedded forms can run without the site header.
function StandaloneDock({inline, title, txHash, hasReceipt, unverified, closeRef, onRetry, label, controlsLabel, steps, count, status, minimized,
  onMinimize, onCancel, onClose, wallet, error, paused, underReview, children, panelRef, className, headerClassName}: DockProps & {inline: boolean}) {
  const id = useId();
  const [cancelHint, setCancelHint] = useState(false);
  if (!wallet && cancelHint) setCancelHint(false);
  const done = count === steps.length;
  const close = done && onClose;
  const icon = close ? "close" : minimized ? "expand-progress" : "minimize";
  const panel = <section className={[styles.dock, className].filter(Boolean).join(" ")} data-signing-progress="" aria-label={label + " progress"}
    data-inline={inline || undefined} ref={panelRef} tabIndex={panelRef ? -1 : undefined}>
    <div className={[styles.header, headerClassName].filter(Boolean).join(" ")}>
      <ProgressWheel count={count} steps={steps} label={label + " steps"}/>
      <div className={styles.heading}>
        <strong role="heading" aria-level={2}>{title}</strong>
        <p role="status" data-review={underReview}>
          {wallet && cancelHint ? "Reject the signature request in your wallet to cancel." :
            minimized && error ? "Progress stopped. Expand for details." : status}
        </p>
      </div>
      {wallet ? <button type="button" className={styles.cancel} title="Cancel in your wallet"
        onClick={() => setCancelHint(!cancelHint)}>{cancelHint ? "Back" : "Cancel"}</button>
        : onCancel && <button type="button" className={styles.cancel} onClick={onCancel}>Cancel</button>}
      {!done && onClose && <button type="button" className={styles.cancel} aria-label={closeRef ? "Close "+controlsLabel+" progress" : undefined} onClick={onClose}>Close</button>}
      <button type="button" className={styles.toggle} ref={close ? closeRef : undefined} onClick={close || onMinimize}
        aria-expanded={close ? undefined : !minimized} aria-controls={minimized || close ? undefined : id}
        aria-label={(close ? "Close" : minimized ? "Expand" : "Minimize") + " " + controlsLabel + " progress"}>
        <ThemeIcon name={"creation-" + icon} size={16}/>
      </button>
    </div>
    {!minimized && <div className={styles.body} id={id} data-confirmed={done}>
      {!done && <LaunchSteps steps={steps} count={count} failed={Boolean(error) && !unverified} unverified={unverified} paused={paused}/>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {txHash && !hasReceipt && <div className={styles.transaction}>
        <div className={styles.reference}>
          <span>CKB transaction ID</span>
          <code className={styles.fullId} dir="ltr">{txHash}</code>
        </div>
      </div>}
      {onRetry && error && !txHash && <button className={styles.cancel} onClick={onRetry} type="button">Retry</button>}
      {children}
    </div>}
  </section>;
  return inline ? panel : <SigningPortal>{panel}</SigningPortal>;
}
