"use client";

import type {useAdminTipping} from "@/lib/revamp/use-admin-tipping";
import {SigningProgress} from "./signing-progress";

type Operation = ReturnType<typeof useAdminTipping>["operation"];

// Public endorsements and admin approvals use the same guarded transaction.
// The receipt is saved just before broadcast. A hash alone is not confirmation.
export function TipWriteProgress({title, operation, detail}: {
  title: string; operation: Operation; detail?: string;
}) {
  const phase = operation?.phase;
  const stage = phase === "signing" ? "wallet"
    : phase === "validating" ? "submitting"
    : phase === "submitting" || phase === "confirming" || phase === "confirmed" ? phase
    : "preparing";
  const status = phase === "validating" ? "Checking your signed vote before submission. No further signature is needed."
    : stage === "preparing" ? "Preparing the transaction and verifying current protocol permissions…"
    : stage === "confirming" ? "Checking the transaction. No additional signature is requested." : undefined;
  return <SigningProgress title={title} stage={stage} txHash={operation?.transactionHash} detail={detail ?? status}/>;
}
