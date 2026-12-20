"use client";

import { useId, useState } from "react";
import { RevampTag } from "./ui";
import styles from "./contributor.module.css";
import responseStyles from "./contributor-response.module.css";

export function ContributorCopyButton({value, label}: {value: string; label: string}) {
  const [result, setResult] = useState<{value: string; text: string} | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setResult({value, text: "Copied."});
    } catch {
      setResult({value, text: "Unable to copy. Select the identifier."});
    }
  }
  return <span className={styles.copyControl}>
    <button type="button" className={styles.copyButton} aria-label={label} title={label}
      onClick={copy}>
      <img src="/assets/revamp/admin-tip-copy.svg" alt="" width="16" height="16" />
    </button>
    {result?.value === value && <span className={styles.srOnly} role="status">{result.text}</span>}
  </span>;
}

/** The parent passes the actual nevent reference only after its evidence read.
 * The success badge refers to the existing verified event fetch, not a new
 * promise that arbitrary relays retained the event or a transaction confirmed.
 */
export function ContributorEvidencePanel({reference, verified}: {reference: string; verified: boolean}) {
  const id = useId();
  return <section className={`${styles.evidencePanel} ${responseStyles.evidence}`} aria-label="Nostr evidence">
    <div className={styles.evidenceHeading}><strong>Nostr evidence</strong>{verified && <RevampTag pill tone="green">Storage verified</RevampTag>}</div>
    <div className={styles.evidenceReference}>
      <label className={styles.label} htmlFor={id}>Event ID</label>
      <div className={styles.evidenceRow}>
        <input id={id} className={styles.evidenceId} readOnly value={reference} />
        <ContributorCopyButton value={reference} label="Copy event ID" />
        <a className={styles.copyButton} href={`https://njump.me/${encodeURIComponent(reference)}`}
          aria-label="Open on njump.me" title="Open on njump.me" target="_blank" rel="noopener noreferrer">
          <img src="/assets/revamp/admin-rewards-external.svg" alt="" width="16" height="16" />
        </a>
      </div>
    </div>
  </section>;
}
