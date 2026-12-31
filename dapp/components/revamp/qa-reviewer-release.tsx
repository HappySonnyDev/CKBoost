"use client";

import {
  reviewerRelease, reviewerReleaseStorage, reviewReviewerRelease, validateReviewerRelease,
  type ReviewerReleaseReview, type ReviewerReleaseReceipt,
} from "@/lib/revamp/qa-reviewer-release";
import { QaCodeRelease } from "./qa-code-release";

function walletChange(value: ReviewerReleaseReview | ReviewerReleaseReceipt) {
  return validateReviewerRelease(value).tx.outputs[1].capacity;
}

export function QaReviewerRelease() {
  return <QaCodeRelease
    title="QA reviewer contract V2"
    description="Deploy a separate V2 code cell. New V2 reward pools will read reviewer permissions from their campaign."
    note="Existing contracts and pools stay unchanged. This transaction grants no permissions and pays no rewards. Account 1 covers code storage and the network fee."
    walletPrompt="Review the new V2 code cell in MetaMask."
    action={reviewerRelease}
    openStorage={reviewerReleaseStorage}
    review={reviewReviewerRelease}
    walletChange={walletChange}
  />;
}
