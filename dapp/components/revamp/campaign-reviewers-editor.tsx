"use client";

import {useEffect, useId, useRef, useState} from "react";
import {ccc} from "@ckb-ccc/connector-react";
import type {CreationAuthorizationSnapshot} from "@/lib/revamp/creation-authorization";
import {changeCampaignReviewers, reviewerDraft, decodeCampaignReviewers, REVIEWER_QA_PROTOCOL, type CampaignReviewer} from "@/lib/revamp/reviewer-access";
import {campaignReviewerInvitationError} from "@/lib/revamp/reviewer-invitation";
import {RevampButton, RevampInput, RevampSelect, RevampTag} from "./ui";
import {PermissionSelect} from "./reviewer-permission-select";
import styles from "./reward-reviewer-invitation.module.css";

type Props = {
  words: string[];
  original: string[];
  client: ccc.Client;
  snapshot: CreationAuthorizationSnapshot | null | undefined;
  disabled?: boolean;
  changeLabel?: string;
  onChange: (words: string[]) => void;
};
type Identity = {name: string | null; address: string};
type Review = Pick<CampaignReviewer, "lock" | "permission">;
const detectedMethod = (value: string) => /^0x/i.test(value.trim()) ? "hash" : /^(ckt|ckb)1/i.test(value.trim()) ? "address" : null;

// Profile labels are optional. The verified lock hash remains the sole identity
// used for invitations, duplicate checks and transaction review.
function useReviewerLabels(snapshot: Props["snapshot"], needed: boolean) {
  const [result, setResult] = useState<{snapshot: CreationAuthorizationSnapshot; labels: Map<string, Identity>}>();
  useEffect(() => {
    if (!needed || !snapshot || snapshot.protocolCell?.cellOutput.type?.hash() !== REVIEWER_QA_PROTOCOL ||
        snapshot.client.addressPrefix !== "ckt") return;
    const controller = new AbortController();
    const {signal} = controller;
    async function read(current: CreationAuthorizationSnapshot) {
      const [{readPublicContributors}, {makeProfileReadScope}, address] = await Promise.all([
        import("@/lib/revamp/public-leaderboard-model"), import("@/lib/revamp/profile-model"),
        current.signer.getRecommendedAddressObj(),
      ]);
      if (signal.aborted || address.script.hash() !== current.lockHash) return;
      const scope = makeProfileReadScope(current.client, current.protocolCell, address, "testnet");
      const users = await readPublicContributors(scope, signal);
      if (!signal.aborted) setResult({snapshot: current, labels: new Map(
        Array.from(users, ([key, {name, address}]) => [key, {name, address}]),
      )});
    }
    void read(snapshot).catch(() => { /* Keep lock hashes when a public profile cannot be resolved. */ });
    return () => controller.abort();
  }, [snapshot, needed]);
  return result && result.snapshot === snapshot ? result.labels : undefined;
}

export function CampaignReviewersEditor({words, original, client, snapshot, disabled = false, changeLabel = "Draft", onChange}: Props) {
  const [method, setMethod] = useState("address");
  const [identifier, setIdentifier] = useState("");
  const [permission, setPermission] = useState<CampaignReviewer["permission"]>("view");
  const [error, setError] = useState("");
  const [rowError, setRowError] = useState("");
  const [notice, setNotice] = useState("");
  const [resolving, setResolving] = useState(false);
  const [undo, setUndo] = useState<{words: string[]; index: number} | null>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const reviewerList = useRef<HTMLDivElement>(null);
  const restoreIndex = useRef<number | null>(null);
  const id = useId(), input = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  useEffect(() => {
    // Both actions remove their own control. Return to the restored reviewer's
    // permission selector so a second Enter cannot accidentally delete them.
    if (undo) undoButton.current?.focus();
    else if (restoreIndex.current !== null) {
      reviewerList.current?.querySelectorAll<HTMLButtonElement>('[role="combobox"]')[restoreIndex.current]?.focus();
      restoreIndex.current = null;
    }
  }, [undo]);
  useEffect(() => {
    setResolving(false);
    return () => { generation.current++; };
  }, [client, disabled, snapshot]);
  const rows = reviewerDraft(words);
  const legacy = decodeCampaignReviewers(words, REVIEWER_QA_PROTOCOL).version === 1;
  const previous = decodeCampaignReviewers(original, REVIEWER_QA_PROTOCOL);
  const labels = useReviewerLabels(snapshot, rows.length > 0);
  const cancelResolution = () => {
    generation.current++;
    setResolving(false);
    setError("");
    setRowError("");
    setNotice("");
  };
  function commit(next: Review[]) {
    const prior = reviewerDraft(original);
    const unchanged = prior.length === next.length && prior.every(before =>
      next.some(row => row.lock === before.lock && row.permission === before.permission));
    // Removing a draft-only invitation must not stage a marker-only migration.
    const candidate = unchanged ? original : changeCampaignReviewers(original, next);
    const issue = campaignReviewerInvitationError(snapshot, candidate);
    if (issue) throw new Error(issue);
    cancelResolution();
    onChange(candidate);
    return !unchanged;
  }
  async function invite() {
    if (disabled || resolving) return;
    cancelResolution();
    const version = generation.current;
    setResolving(true);
    try {
      const value = identifier.trim(), kind = detectedMethod(value) ?? method;
      setMethod(kind);
      let lock: string;
      if (kind === "hash") {
        if (!/^0x[0-9a-f]{64}$/i.test(value) || /^0x0{64}$/i.test(value)) throw Error("Enter a complete, nonzero 32-byte lock hash starting with 0x.");
        lock = value.toLowerCase();
      } else {
        if (!value.startsWith("ckt1")) throw Error("Enter a complete Testnet CKB address starting with ckt1, or a 32-byte lock hash.");
        try { lock = (await ccc.Address.fromString(value, client)).script.hash(); }
        catch { throw Error("This Testnet CKB address is invalid. Paste the full address or use its lock hash."); }
      }
      if (generation.current !== version) return;
      if (rows.some(r => r.lock === lock)) throw Error("This wallet is already a reviewer.");
      const changed = commit([...rows, {lock, permission}]);
      setIdentifier("");
      setPermission("view");
      setUndo(null);
      if (document.activeElement === document.body || input.current?.form?.contains(document.activeElement)) input.current?.focus();
      if (changed) setNotice("Reviewer added to pending changes. Review and sign to send the invitation.");
    } catch (e) {
      if (version === generation.current) {
        setError(e instanceof Error ? e.message : "Unable to resolve the reviewer.");
        input.current?.focus();
      }
    } finally {
      if (generation.current === version) setResolving(false);
    }
  }
  function update(next: Review[], removedIndex?: number) {
    if (disabled) return;
    cancelResolution();
    try {
      const changed = commit(next);
      setUndo(removedIndex === undefined ? null : {words: [...words], index: removedIndex});
      if (changed && removedIndex === undefined) setNotice("Review the change before signing. Changed permissions require the reviewer’s acceptance.");
    } catch (e) {
      setRowError(e instanceof Error ? e.message : "Unable to update this reviewer.");
    }
  }
  return <section className={styles.panel} aria-label="Campaign permissions">
    <div className={styles.heading}>
      <h2>Campaign permissions</h2>
      <p>{disabled ? "View the reviewers and their access to this campaign." : "Invite reviewers and choose what they can do in this campaign."}</p>
    </div>
    {!disabled && <form className={styles.invitation} onSubmit={e => {e.preventDefault(); void invite();}}>
      <div className={styles.field}>
        <span>Input method</span>
        <RevampSelect label="Reviewer input method" value={method} options={[{value:"address", label:"CKB address"}, {value:"hash", label:"Lock hash"}]}
          onValueChange={v => {cancelResolution(); setMethod(v);}}/>
      </div>
      <div className={styles.field}>
        <label htmlFor={id}>Reviewer {method === "address" ? "CKB address" : "lock hash"}</label>
        <RevampInput ref={input} id={id} aria-label="Reviewer address or lock hash" placeholder={method === "address" ? "ckt1q…m8x2" : "0x…"}
          aria-invalid={Boolean(error)} aria-describedby={error ? id+"-error" : undefined} value={identifier}
          onChange={e => {cancelResolution(); setIdentifier(e.target.value); const kind = detectedMethod(e.target.value); if (kind) setMethod(kind);}}
          autoComplete="off" spellCheck={false}/>
        {error && <p id={id+"-error"} role="alert" className={styles.error}>{error}</p>}
      </div>
      <div className={styles.field}>
        <span>Permission</span>
        <PermissionSelect label="Invitation permission" value={permission} onChange={v => {cancelResolution(); setPermission(v);}}/>
      </div>
      <RevampButton type="submit" className={styles.invite} disabled={!identifier.trim()} loading={resolving}>Invite reviewer</RevampButton>
    </form>}
    <h3>Current reviewers</h3>
    <div ref={reviewerList} className={styles.list}>{rows.length ? rows.map((r, index) => {
      const subject = labels?.get(r.lock);
      const unchanged = previous.version === 2 && previous.reviewers.some(old =>
        old.lock === r.lock && old.permission === r.permission && old.accepted === r.accepted);
      const status = legacy ? "Legacy reviewer" : !unchanged ? changeLabel : r.accepted ? "Accepted" : "Pending acceptance";
      const name = subject?.name || "Reviewer "+(index+1);
      const identity = subject?.address ?? r.lock;
      const initials = subject?.name ? name.trim().split(/\s+/).slice(0,2).map(p => Array.from(p)[0]).join("").toUpperCase() : index+1;
      return <div className={styles.reviewer} key={r.lock} role="group" aria-label={"Reviewer "+(index+1)}>
        <div className={styles.identity}>
          <span className={styles.avatar} aria-hidden="true">{initials}</span>
          <div>
            <div className={styles.reviewerName}>
              <strong>{name}</strong>
              <RevampTag pill tone={r.accepted ? "green" : "amber"}>{status}</RevampTag>
            </div>
            <p title={identity}>{identity.slice(0,subject ? 4 : 12)}…{identity.slice(subject ? -4 : -8)}</p>
          </div>
        </div>
        <div className={styles.reviewerPermission}>
          <PermissionSelect label={"Permission for reviewer "+(index+1)} value={r.permission} disabled={disabled}
            onChange={permission => update(rows.map(p => p.lock === r.lock ? {...p, permission} : p))}/>
        </div>
        {!disabled && <RevampButton variant="secondary" className={styles.remove} onClick={() => update(rows.filter(p => p.lock !== r.lock), index)}
          aria-label={"Remove reviewer "+(index+1)}><span className={styles.trash} aria-hidden="true"/>Remove</RevampButton>}
      </div>;
    }) : <div className={styles.empty}><strong>No reviewers yet.</strong>{!disabled && <p>Invite a reviewer above to help manage this campaign.</p>}</div>}</div>
    {rowError && <p role="alert" className={styles.error}>{rowError}</p>}
    {notice && !disabled && <p role="status" className={styles.notice}>{notice}</p>}
    {legacy && rows.length > 0 && <p className={styles.notice}>Saving changes converts the legacy list to View/Edit invitations. All reviewers will need to accept their new permission.</p>}
    {undo && !disabled && <p role="status" className={styles.notice}>Reviewer removed from these pending changes.
      <button ref={undoButton} type="button" onClick={() => {
        cancelResolution();
        restoreIndex.current = undo.index;
        onChange(undo.words);
        setUndo(null);
      }}>Undo</button>
    </p>}
  </section>;
}
