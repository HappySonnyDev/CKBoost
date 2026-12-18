"use client";

import {useEffect, useMemo, useState} from "react";
import {ccc} from "@ckb-ccc/connector-react";
import {REVIEW_SCAN_TIMEOUT_MS, withReviewDeadline} from "@/lib/revamp/review-request";
import {RevampButton} from "./ui";
import styles from "./contributor.module.css";

type Scope = {id: string; actor: string; signer: ccc.Signer; cell: ccc.Cell};
type Balances = {native: boolean; udt: boolean; nativeBalance: bigint; tokenBalance: bigint};

function formatCkb(value: bigint) {
  const [whole, fraction] = ccc.fixedPointToString(value).split(".");
  return BigInt(whole).toLocaleString("en-US") + (fraction ? "." + fraction : "") + " tCKB";
}

// This is the original campaign funding lock. Earned rewards and the separate
// winner pools have their own cells and must never be added to this balance.
async function readBalances({id, actor, signer, cell}: Scope, current: () => boolean): Promise<Balances> {
  const [{readCompletionFunding}, {sameWorkflowCell}] = await Promise.all([
    import("@/lib/revamp/completion-funding"),
    import("@/lib/revamp/reward-workflow-code"),
  ]);
  if (!current() || signer.client.addressPrefix !== "ckt") throw Error("QA wallet changed");
  const result = await readCompletionFunding(signer, id, current);
  const {snapshot, native, udt, nativeBalance, tokenBalance} = result;
  const access = snapshot.capabilities;
  if (!current() || snapshot.lockHash !== actor || result.actor.hash() !== actor ||
      snapshot.campaignTypeId !== id || !sameWorkflowCell(snapshot.campaignCell, cell) ||
      !access.isApproved || !access.roles.owner || !access.canEditCampaign ||
      access.status !== "completed" || !(native || udt)) throw Error("Campaign access changed");
  return {native, udt, nativeBalance, tokenBalance};
}

export function UnusedQuestFunding({id, actor, signer, cell}: Scope) {
  const [attempt, retry] = useState(0);
  const request = useMemo(() => ({id, actor, signer, cell, attempt}), [id, actor, signer, cell, attempt]);
  const [result, setResult] = useState<{request: typeof request; balances: Balances | null}>();

  useEffect(() => {
    let active = true;
    withReviewDeadline(current => readBalances(request, current), REVIEW_SCAN_TIMEOUT_MS,
      "Funding read timed out", () => active).then(
      balances => { if (active) setResult({request, balances}); },
      () => { if (active) setResult({request, balances: null}); },
    );
    return () => { active = false; };
  }, [request]);

  const balances = result?.request === request ? result.balances : undefined;
  return <section className={styles.unusedFunding} aria-label="Unused quest funding">
    <div>
      <h2>Unused quest funding</h2>
      {balances === undefined ? <p role="status">Checking campaign funding…</p> :
        balances === null ? <>
          <p role="alert">Couldn’t verify this campaign’s balance.</p>
          <RevampButton size="small" variant="secondary" onClick={() => retry(n => n + 1)}>Retry</RevampButton>
        </> : <>
          {balances.native && <strong>{formatCkb(balances.nativeBalance)}</strong>}
          {balances.udt && <strong>{balances.tokenBalance.toLocaleString("en-US")} QAUDT</strong>}
          {!balances.native && balances.nativeBalance > 0n &&
            <p>Remaining storage capacity · {formatCkb(balances.nativeBalance)}</p>}
        </>}
    </div>
    {balances && <p>This campaign’s contract doesn’t support withdrawals.</p>}
  </section>;
}
