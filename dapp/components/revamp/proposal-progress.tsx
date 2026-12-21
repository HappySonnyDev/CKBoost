"use client";
import {useEffect, useId, useRef, useState} from "react";
import {ProgressWheel, LaunchSteps} from "./publication-steps";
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
  const stepsId = useId();
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    // The review dialog has unmounted. Keep focus on the new status, not Cancel.
    if (document.activeElement === document.body) panel.current?.focus({preventScroll: true});
  }, []);
  return (
    <section ref={panel} tabIndex={-1} className={styles.dock + " " + styles.proposalDock} aria-label="Tip proposal progress">
      <div className={styles.header + " " + form.progressHeader}>
        <ProgressWheel count={step} steps={steps} label="Tip proposal steps"/>
        <div className={styles.heading}>
          <strong>Submit tip proposal</strong>
          <p role="status">{instructions[step]}</p>
        </div>
        {step < 2 && <button className={styles.cancel} type="button" onClick={onCancel}>Cancel</button>}
        <button type="button" className={styles.toggle} onClick={() => setCollapsed(!collapsed)}
          aria-expanded={!collapsed} aria-controls={collapsed ? undefined : stepsId}
          aria-label={collapsed ? "Expand proposal progress" : "Minimize proposal progress"}>
          <img alt="" src={collapsed ? "/assets/revamp/creation-expand-progress.svg" : "/assets/revamp/creation-minimize.svg"}/>
        </button>
      </div>
      {!collapsed && <div id={stepsId} className={styles.body}>
        <LaunchSteps count={step} steps={steps} failed={false}/>
      </div>}
    </section>
  );
}
