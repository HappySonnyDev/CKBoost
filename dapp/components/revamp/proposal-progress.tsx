"use client";
import {useEffect, useRef, useState} from "react";
import {ProgressDock} from "./signing-progress";
import styles from "./creation-launch-dock.module.css";
import form from "./community-tip-form.module.css";

const steps = [
  "Initialize proposal comments",
  "Store and verify the description",
  "Sign the CKB transaction",
  "Submit transaction to CKB",
] as const;
const instructions = [
  "Sign the comments request in your wallet",
  "Review the verified Nostr description",
  "Confirm the transaction in your wallet",
  "Sending transaction to CKB…",
] as const;

export function ProposalProgress({step, onCancel}: {step: 0 | 1 | 2 | 3; onCancel: () => void}) {
  const [collapsed, setCollapsed] = useState(false);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    // The review dialog has unmounted. Keep focus on the new status, not Cancel.
    if (document.activeElement === document.body) panel.current?.focus({preventScroll: true});
  }, []);
  return (
    <ProgressDock title="Submit tip proposal" label="Tip proposal" controlsLabel="proposal"
      panelRef={panel} className={styles.proposalDock} headerClassName={form.progressHeader}
      steps={steps} count={step} status={instructions[step]} wallet={step === 2}
      minimized={collapsed} onMinimize={() => setCollapsed(!collapsed)}
      onCancel={step < 2 ? onCancel : undefined}/>
  );
}
