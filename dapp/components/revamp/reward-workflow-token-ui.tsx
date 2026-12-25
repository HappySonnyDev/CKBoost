"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import mixedTest from "@/config/reward-workflow-mixed-test.json";
import { ccc } from "@ckb-ccc/connector-react";
import { campaignPointUnit } from "@/lib/revamp/campaign-labels";
import { workflowQaudtAction, type WorkflowQaudtReceipt } from "@/lib/revamp/reward-workflow-qaudt";
import {
  readWorkflowQaudtResultsReceipt,
  type WorkflowQaudtResultsReceipt,
} from "@/lib/revamp/reward-workflow-qaudt-results";
import { workflowTokenLabel, type WorkflowTokenKind } from "@/lib/revamp/reward-workflow-token";
import { RevampTag } from "./ui";
import styles from "./reward-qa-workspace.module.css";

type Page = "tokens" | "token-claims" | "token-results";
type Receipt = WorkflowQaudtReceipt | WorkflowQaudtResultsReceipt;

export function tokenAmount(value: bigint | string, kind: WorkflowTokenKind) {
  const unit = kind === "points" ? campaignPointUnit(BigInt(value)) : workflowTokenLabel(kind);
  return `${value} ${unit}`;
}

// Keep feedback visible when a long receipt disappears or replaces the reviewed action.
export function TokenFeedback({ children, error, success, focus }: { children: string; error?: boolean; success?: boolean; focus?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Let the balance refresh replace the old receipt before locating the message.
    const frame = requestAnimationFrame(() => {
      if (focus && document.activeElement === document.body) ref.current?.focus({ preventScroll: true });
      ref.current?.scrollIntoView?.({ block: success ? "center" : "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [children, success, focus]);
  return (
    <div ref={ref} tabIndex={focus ? -1 : undefined} role={error ? "alert" : "status"} className={error ? styles.error : success ? styles.success : styles.actions}>
      {children}
    </div>
  );
}

export function tokenHref(id: string, page: Page, kind: WorkflowTokenKind = "qaudt") {
  return `/revamp/rewards/qa/${id}/${page}${kind === "points" ? "?asset=points" : ""}`;
}

export function WorkflowTokenNav({ id, page, kind, mixed = false }: { id: string; page: Page; kind: WorkflowTokenKind; mixed?: boolean }) {
  if ((mixed || id.toLowerCase() === mixedTest.campaignTypeId) && kind === "points") return <>
    <Link className={styles.back} href={`/revamp/campaign/${id}`}>← Campaign</Link>
    <RevampTag tone="teal">Independent Testnet QA</RevampTag>
    <nav aria-label="Quest reward pool" className={styles.actions}>
      <strong>tCKB + Points</strong>
      {page !== "token-claims" && <Link href={tokenHref(id, "token-claims", kind)}>Claim winner bonus →</Link>}
    </nav>
    <p>One claim collects all your available winner bonuses for this campaign. Storage and fees are paid in tCKB.</p>
  </>;
  const alternate = kind === "points" ? "qaudt" : "points",
    asset = workflowTokenLabel(kind);
  return (
    <>
      <Link className={styles.back} href={`/revamp/rewards/qa/${id}`}>
        ← QA campaign workspace
      </Link>
      <RevampTag tone="teal">Independent Testnet QA</RevampTag>
      <nav aria-label="Quest reward pool" className={styles.actions}>
        <strong>{asset} only</strong>
        <Link href={tokenHref(id, page, alternate)}>Switch to {workflowTokenLabel(alternate)}</Link>
        {page !== "tokens" && <Link href={tokenHref(id, "tokens", kind)}>{asset} deposits and refunds →</Link>}
        {page !== "token-results" && <Link href={tokenHref(id, "token-results", kind)}>{asset} winner results →</Link>}
        {page !== "token-claims" && (
          <Link href={tokenHref(id, "token-claims", kind)}>Claim {asset} winner bonus →</Link>
        )}
      </nav>
      <p>
        {kind === "points"
          ? "Only existing Points from Testnet wallets can fund this pool. No Points are minted. "
          : ""}
        One reward asset per pool. Switching views does not convert rewards. Storage and fees are paid in tCKB.
      </p>
    </>
  );
}

export function tokenAddress(lock: ccc.Hex) {
  return ccc.Address.from({ script: ccc.Script.fromBytes(lock), prefix: "ckt" }).toString();
}

// Missing tokenKind belongs to legacy QAUDT receipts and can never unlock a Points action.
export function requireToken(value: { tokenKind?: WorkflowTokenKind }, kind: WorkflowTokenKind) {
  if ((value.tokenKind ?? "qaudt") !== kind)
    throw Error(`The reward asset changed. Open the ${workflowTokenLabel(value.tokenKind)} page and review again.`);
}

export function sameTokenReceipt(saved: Receipt | null, reviewed: Receipt | null) {
  return (
    saved === reviewed ||
    Boolean(
      saved &&
        reviewed &&
        saved.schema === reviewed.schema &&
        (saved.tokenKind ?? "qaudt") === (reviewed.tokenKind ?? "qaudt") &&
        saved.phase === reviewed.phase &&
        saved.transactionHash === reviewed.transactionHash &&
        saved.transactionHex === reviewed.transactionHex
    )
  );
}

export function useTokenReceipts(id: string, kind: WorkflowTokenKind, page: Page, scope: object) {
  // Funding, claims and returns share one key. Results have another key for the same pool.
  const [saved, setSaved] = useState<{
    scope: object;
    action: WorkflowQaudtReceipt | null;
    results: WorkflowQaudtResultsReceipt | null;
    blocked: Receipt | null;
  } | null>(null);
  const restore = useCallback(
    (actor: ccc.Hex) => {
      const action = workflowQaudtAction.read(id, actor),
        results = readWorkflowQaudtResultsReceipt(id, actor);
      const own = page === "token-results" ? results : action,
        other = page === "token-results" ? action : results;
      const blocked = own && (own.tokenKind ?? "qaudt") !== kind ? own : other;
      const state = { scope, action, results, blocked };
      setSaved(state);
      return state;
    },
    [id, kind, page, scope]
  );
  const active = saved?.scope === scope ? saved : null;
  const receipt = active?.blocked;
  let recovery = null;
  if (receipt) {
    const asset = workflowTokenLabel(receipt.tokenKind);
    const route =
      "operation" in receipt ? (receipt.operation === "claim" ? "token-claims" : "tokens") : "token-results";
    recovery = (
      <p role="alert" className={styles.error}>
        A saved {asset} {route === "token-results" ? "result publication" : "action"} needs confirmation before another
        transaction.{" "}
        <Link href={tokenHref(id, route, receipt.tokenKind)}>
          Open saved {asset} {route === "token-results" ? "results" : "action"} →
        </Link>
      </p>
    );
  }
  return {
    restore,
    recovery,
    // Two tabs may save concurrently. Preserve confirmation access to the
    // matching receipt while disabling any submission until the other clears.
    action: page !== "token-results" && active?.action !== receipt ? active?.action ?? null : null,
    results: page === "token-results" && active?.results !== receipt ? active?.results ?? null : null,
  };
}
