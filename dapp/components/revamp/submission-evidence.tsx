"use client";

import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ResolvedSubmissionEvent } from "@/lib/utils/submission-export";
import { contributorFieldKind } from "@/lib/revamp/contributor-model";
import { decodeInlineEvidenceFile, type InlineEvidenceFile } from "@/lib/revamp/inline-evidence";
import { safeEvidenceUrl } from "@/lib/revamp/evidence-url";
import { readableAnswer, reviewAnswers } from "@/lib/revamp/readable-answer";
import { isRichHtml } from "@/lib/revamp/rich-text";
import { ContributorRichText } from "./contributor-rich-text";
import { useCopyValue } from "./copy-feedback";
import { RevampButton, RevampTag } from "./ui";
import styles from "./submission-evidence.module.css";

export { safeEvidenceUrl };

function InlineEvidenceDownload({file}: {file: InlineEvidenceFile}) {
  const download = useRef<HTMLAnchorElement>(null);
  const preview = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const link = download.current;
    const image = preview.current;
    if (!link) return;
    const objectUrl = URL.createObjectURL(new Blob([file.bytes], {type: file.mimeType}));
    link.href = objectUrl;
    if (image) image.src = objectUrl;
    return () => {
      link.removeAttribute("href");
      image?.removeAttribute("src");
      URL.revokeObjectURL(objectUrl);
    };
  }, [file]);
  return <div className={styles.answer}>
    <a ref={download} download={file.name}>{file.name} · Download file</a>
    {file.previewable && <img ref={preview} className={styles.image} alt={file.name} loading="lazy" />}
  </div>;
}

/** Keep plain evidence literal. Rich answers use the same allowlisted React
 * renderer as campaign descriptions, without fetching remote images. */
export function SafeEvidenceValue({value, type = ""}: {value: string; type?: string}) {
  const text = value.trim();
  const inlineFile = useMemo(() => text.startsWith("{") ? decodeInlineEvidenceFile(text) : null, [text]);
  if (!text) return <span className={styles.answer}>-</span>;
  if (inlineFile) return <InlineEvidenceDownload file={inlineFile} />;
  if (isRichHtml(text)) return <div className={styles.answer}>
    <ContributorRichText content={text} imagesAsLinks htmlOnly />
  </div>;
  let url = safeEvidenceUrl(text);
  let label = text;
  if (!url && text.startsWith("{")) {
    try {
      const file = JSON.parse(text) as Record<string, unknown>;
      const source = file.url ?? file.src;
      if (typeof source === "string") url = safeEvidenceUrl(source);
      if (url) {
        label = typeof file.name === "string" ? file.name : typeof file.filename === "string" ? file.filename : url;
      }
    } catch { /* A non-file JSON response remains escaped text. */ }
  }
  if (url) {
    return <div className={styles.answer}>
      <a href={url} target="_blank" rel="noopener noreferrer">{label}</a>
    </div>;
  }
  return <div className={`${styles.answer} ${/text|textarea/i.test(type) ? styles.longAnswer : ""}`}>{text}</div>;
}

function CopyResponse({response, number}: {response: string; number: number}) {
  const text = useMemo(() => readableAnswer(response), [response]);
  const {copied, copy} = useCopyValue(text);
  if (!text) return null;
  return <div className={styles.copyResponse}>
    {copied && <span role="status" className={styles.muted}>Copied</span>}
    {copied === false && <span role="alert" className={styles.error}>Copy unavailable. Select the response to copy it.</span>}
    <RevampButton variant="secondary" size="icon" aria-label={`Copy response ${number}`} title="Copy response as text" onClick={copy}>
      <span aria-hidden="true" className={styles.copyIcon} />
    </RevampButton>
  </div>;
}

const fieldLabels = {link: "Link", text: "Text", file: "File", social: "Social"};

export function SubmissionResponseFields({quest, content, heading, className}: {
  quest?: Parameters<typeof reviewAnswers>[0];
  content: string;
  heading?: ReactNode;
  className?: string;
}) {
  const entries = reviewAnswers(quest, content);
  return <section className={`${styles.card} ${styles.responses} ${className ?? ""}`} aria-label="Submitted responses">
    {heading}
    <h3>Subtask responses</h3>
    {entries.length ? entries.map(({response, task, title}, index) => {
      const kind = contributorFieldKind(task ?? {});
      return <div role="group" aria-label={`Response ${index + 1}`} className={styles.field} key={index}>
        <div className={styles.fieldHeader}>
          <span className={styles.number} aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
          <div className={styles.prompt}>
            <div className={styles.fieldTitle}>
              <h4>{title}</h4>
              {task && <RevampTag className={styles.kind}>{fieldLabels[kind]}</RevampTag>}
            </div>
            {task?.description && <ContributorRichText content={task.description} imagesAsLinks/>}
            {task?.proof_required && <p>{task.proof_required}</p>}
          </div>
          {response.trim() && <CopyResponse response={response} number={index + 1} />}
        </div>
        <div className={styles.response} data-kind={kind}>
          {response.trim() ? <SafeEvidenceValue value={response} type={task?.type}/> :
            <span className={styles.answer}>No response submitted</span>}
        </div>
      </div>;
    }) : <p className={styles.muted}>No response submitted</p>}
  </section>;
}

export function SubmissionNostrEvidence({events, loading = false, error, onRetry}: {
  events: readonly ResolvedSubmissionEvent[];
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}) {
  const failed = events.some(event => event.error);
  // Only a successful event read carries a validated Nostr ID. A direct
  // answer or an unresolved reference alone must never show this badge.
  const verified = events.length > 0 && events.every(event => /^[0-9a-f]{64}$/i.test(event.eventId ?? ""));
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const copyReference = async (reference: string) => {
    try {await navigator.clipboard.writeText(reference); setCopyStatus("Event reference copied.");}
    catch {setCopyStatus("Unable to copy. Select the event reference to copy it.");}
  };
  return <section className={styles.card} aria-label="Nostr evidence">
    <div className={styles.row}><h3>Nostr evidence</h3><RevampTag tone={error || failed ? "amber" : verified ? "green" : "neutral"} pill>
      {loading ? "Loading" : error || failed ? "Unavailable" : verified ? "Storage verified" : events.length ? "Loaded" : "Direct response"}
    </RevampTag></div>
    {loading && <p className={styles.muted}><LoadingSkeleton label="Loading submitted evidence…" lines={3}/></p>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {!loading && !events.length && !error && <p className={styles.muted}>This response has no Nostr event reference.</p>}
    {events.map(event => <div className={styles.event} key={event.neventId}>
      <span className={styles.muted}>Event ID</span>
      <div className={styles.eventControls}>
        <code className={styles.reference} title={event.neventId}>{event.neventId}</code>
        <RevampButton variant="secondary" size="icon" className={styles.eventAction} aria-label="Copy event ID" title="Copy event ID" onClick={() => void copyReference(event.neventId)}><span aria-hidden="true" className={styles.copyIcon} /></RevampButton>
        {/^nevent1[0-9a-z]+$/i.test(event.neventId) && <RevampButton asChild variant="secondary" size="icon" className={styles.eventAction}>
          <a href={`https://njump.me/${encodeURIComponent(event.neventId)}`} target="_blank" rel="noopener noreferrer" aria-label="Open on njump.me" title="Open on njump.me"><span aria-hidden="true" className={styles.externalIcon} /></a>
        </RevampButton>}
      </div>
      {event.pubkey && <><span className={styles.muted}>Author</span><code>{event.pubkey}</code></>}
      {typeof event.createdAt === "number" && Number.isFinite(new Date(event.createdAt * 1000).getTime()) && <p className={styles.muted}>{new Date(event.createdAt * 1000).toISOString()}</p>}
      {event.error && <p className={styles.error}>{event.error}</p>}
    </div>)}
    {copyStatus && <p role="status" className={styles.muted}>{copyStatus}</p>}
    {(error || failed) && onRetry && <RevampButton variant="secondary" size="small" onClick={onRetry}>Retry evidence</RevampButton>}
  </section>;
}
