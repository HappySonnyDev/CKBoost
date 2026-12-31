"use client";

import { fundingUpgrade, fundingUpgradeStorage, reviewFundingUpgrade } from "@/lib/revamp/qa-funding-upgrade";
import { QaCodeRelease } from "./qa-code-release";

export function QaQuestRefundSetup({ active }: { active: boolean }) {
  return <QaCodeRelease
    title="QA quest funding contract"
    activeMessage={active ? "The verified QA funding upgrade is active." : undefined}
    description="Update one FundingLock code cell. Keep its Type ID and owner. No refunds or token transfers are made in this transaction."
    note="This release enables separate returns to the original funding wallet for the audited Section 1 and Section 4 deposits only."
    walletPrompt="Review this one QA code update in MetaMask."
    action={fundingUpgrade}
    openStorage={fundingUpgradeStorage}
    review={reviewFundingUpgrade}
  />;
}
