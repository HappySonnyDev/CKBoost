"use client";

import {useState} from "react";
import {SigningProgress, type SigningStage} from "./signing-progress";

type Stage = Exclude<SigningStage, "confirmed">;
type Receipt = {phase: string; transactionHash: string};

// A restored receipt is always available on the page. Only the user's current
// action opens the dock. Account switches discard its presentation immediately.
export function useRewardSigning(scope: object | null) {
  const [active, setActive] = useState<{scope: object | null; stage: Stage}>();
  const show = (stage: Stage) => setActive({scope, stage});
  const wallet = () => show("wallet");
  function progress(title: string, busy: boolean, receipt?: Receipt | null, confirmed?: boolean, error?: string | null) {
    if (!active || active.scope !== scope) return null;
    // Reviewing costs and recovering a signature require explicit actions.
    // In particular a signed receipt does not prove a broadcast.
    // The page already exposes errors and recovery actions in its live region.
    if (!busy && (error || (!confirmed && !receipt))) return null;
    const saved = receipt?.phase === "signed";
    const stage = confirmed ? "confirmed" : saved ? "submitting" : busy ? active.stage : "confirming";
    return <SigningProgress title={title} stage={stage} txHash={receipt?.transactionHash} hasReceipt={!!receipt}
      paused={!busy && !confirmed}
      detail={!busy && !confirmed ? saved
        ? "Signature saved. Review the saved transaction on this page before submitting."
        : "Check confirmation on this page. No further signature needed." : undefined}
      onClose={busy ? undefined : () => setActive(undefined)}/>;
  }
  return {show, wallet, progress};
}
