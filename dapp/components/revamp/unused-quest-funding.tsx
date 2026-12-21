"use client";

import {lazy, Suspense, useEffect, useMemo, useState} from "react";
import {ccc} from "@ckb-ccc/connector-react";
import {REVIEW_SCAN_TIMEOUT_MS, withReviewDeadline} from "@/lib/revamp/review-request";
import {RevampButton} from "./ui";
import styles from "./contributor.module.css";

type Scope = {id: string; actor: string; signer: ccc.Signer; cell: ccc.Cell};
type Balances = {native: boolean; udt: boolean; nativeBalance: bigint; tokenBalance: bigint; tokenCapacity: bigint};

function formatCkb(value: bigint) {
  const [whole, fraction] = ccc.fixedPointToString(value).split(".");
  return BigInt(whole).toLocaleString("en-US") + (fraction ? "." + fraction : "") + " tCKB";
}

// This is the original campaign funding lock. Earned rewards and the separate
// winner pools have their own cells and must never be added to this balance.
async function readBalances({id, actor, signer, cell}: Scope, current: () => boolean): Promise<Balances> {
  const [{readOriginalQuestFunding}, {sameWorkflowCell}] = await Promise.all([
    import("@/lib/revamp/completion-funding"),
    import("@/lib/revamp/reward-workflow-code"),
  ]);
  if (!current() || signer.client.addressPrefix !== "ckt") throw Error("QA wallet changed");
  const result = await readOriginalQuestFunding(signer, id, current);
  const {snapshot, native, udt, nativeBalance, tokenBalance, tokenCapacity} = result;
  const access = snapshot.capabilities;
  if (!current() || snapshot.lockHash !== actor || result.actor.hash() !== actor ||
      snapshot.campaignTypeId !== id || !sameWorkflowCell(snapshot.campaignCell, cell) ||
      !access.isApproved || !access.roles.owner || !access.canEditCampaign ||
      access.status !== "completed" || !(native || udt)) throw Error("Campaign access changed");
  return {native, udt, nativeBalance, tokenBalance, tokenCapacity};
}

const CampaignBonusRefund=lazy(()=>import("./reward-reclaim"));
const OriginalQuestRefund=lazy(()=>import("./original-quest-refund"));

export function UnusedQuestFunding({original=true,...scope}: Scope & {original?:boolean}) {
  const qa = process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA === "1" && scope.signer.client.addressPrefix === "ckt";
  const balances = original && <OriginalFunding {...scope}/>;
  return <>
    {qa && original ? <Suspense fallback={null}>
      <OriginalQuestRefund {...scope}>{balances}</OriginalQuestRefund>
    </Suspense> : balances}
    {qa && <Suspense fallback={null}><CampaignBonusRefund {...scope}/></Suspense>}
  </>;
}

function OriginalFunding({id, actor, signer, cell}:Scope) {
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
          {balances.udt && balances.tokenCapacity > 0n &&
            <p>QAUDT cell storage · {formatCkb(balances.tokenCapacity)}</p>}
          {!balances.native && balances.nativeBalance > 0n &&
            <p>Remaining storage capacity · {formatCkb(balances.nativeBalance)}</p>}
        </>}
    </div>
    {balances && <p>Quest funds stay locked during review. Pending submissions may still need funding.
      This quest balance can’t be withdrawn after conclusion.
      Earned rewards and winner bonuses are held separately.</p>}
  </section>;
}
