"use client";

import { useEffect, useState } from "react";
import type { CreationAuthorizationSnapshot } from "./creation-authorization";
import { assertCampaignMutable, assertReviewerInvitationAcceptable, needsConclusionCheck } from "./campaign-mutation";

/** Supplementary UI gate only. Each write path rechecks independently. */
export function useCampaignMutationBlock(snapshot?: CreationAuthorizationSnapshot | null, intent: "mutate" | "accept" = "mutate") {
  return useCampaignMutationState(snapshot, intent).message;
}

export function useCampaignMutationState(snapshot?: CreationAuthorizationSnapshot | null, intent: "mutate" | "accept" = "mutate") {
  const [result, setResult] = useState<{ snapshot: CreationAuthorizationSnapshot; intent: typeof intent; message: string }>();
  const check = intent === "accept" || needsConclusionCheck(snapshot) ? snapshot : null;
  useEffect(() => {
    if (!check) return;
    let active = true;
    const verify = intent === "accept" ? assertReviewerInvitationAcceptable : assertCampaignMutable;
    verify(check, () => active).then(
      () => {
        if (active) setResult({ snapshot: check, intent, message: "" });
      },
      (error) => {
        if (active) setResult({ snapshot: check, intent, message: error.message });
      }
    );
    return () => {
      active = false;
    };
  }, [check, intent]);
  if (!check) return {checking: false, message: ""};
  if (result?.snapshot === check && result.intent === intent) return {checking: false, message: result.message};
  return {checking: true, message: "Checking campaign results…"};
}
