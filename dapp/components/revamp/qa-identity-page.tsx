"use client";

import Link from "next/link";
import {useState} from "react";
import {ccc} from "@ckb-ccc/connector-react";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {useProtocol} from "@/lib/providers/protocol-provider";
import {useHeaderAccount} from "@/lib/revamp/use-header-account";
import {IdentityView} from "./identity-view";
import {QaTelegramLogin} from "./qa-telegram-login";
import {hasTelegramReceipt} from "./qa-telegram-login-receipts";
import {RevampSiteShell} from "./site-shell";
import {RevampButton, RevampTag} from "./ui";

export function QaIdentityPage() {
  const {open} = ccc.useCcc();
  const protocol = useProtocol();
  const account = useHeaderAccount({
    protocolCell: protocol.protocolCell, protocolLoading: protocol.isLoading, protocolError: protocol.error,
  }, "verification");
  const {isConnected, verified, verificationHref, lockHash} = account;
  const [checked, setChecked] = useState<string | null>(null);
  const loading = isConnected && account.identityLoading && !protocol.error;
  // Never fall through to the legacy bot from either QA environment.
  const href = verificationHref === "/identity" ? null : verificationHref;
  async function check() {
    if (protocol.error || !protocol.protocolCell) {
      await protocol.refreshProtocolData().catch(() => {});
      return;
    }
    await (account.refreshVerification ?? account.refresh)();
    setChecked(lockHash);
  }

  // A background account refresh can observe the first block before the
  // confirmation threshold. Keep the saved transaction available for checks.
  if (isConnected && lockHash && verified != null && !protocol.error &&
    ((!verified && href === "/revamp/profile/identity") || (verified && hasTelegramReceipt(lockHash)))) {
    return <RevampSiteShell>
      <QaTelegramLogin key={lockHash} actor={lockHash} verified={verified} onConfirmed={check} />
    </RevampSiteShell>;
  }
  return <RevampSiteShell>
    <IdentityView
      tag={isConnected && !loading && verified != null && <RevampTag pill tone={verified ? "green" : "amber"}>
        {verified ? "Verified" : "Unverified"}
      </RevampTag>}
      message={loading ? <LoadingSkeleton label="Checking verification" /> : <p>
        {!isConnected ? "Connect your Testnet wallet to check verification." :
          verified == null ? "Couldn’t check your verification status." :
          verified ? "Your Telegram account is linked to this wallet." :
          href ? "Use the local QA helper to link Telegram, then confirm in your wallet." :
          checked && checked === lockHash ? "Checked again. This wallet has no linked Telegram account. Switch to a verified QA wallet." :
          "This QA site can only check existing Telegram links. Switch to a verified wallet, then check again."}
      </p>}
      actions={!isConnected ? <RevampButton onClick={() => open()}>Connect wallet</RevampButton> :
        loading ? <LoadingSkeleton label="Loading account" /> :
        verified == null ? <RevampButton onClick={check}>Retry</RevampButton> :
        verified ? <RevampButton asChild><Link prefetch={false} href="/revamp/profile">My profile</Link></RevampButton> :
        href ? <RevampButton asChild><Link prefetch={false} href={href}
          {...(href.startsWith("http") ? {target:"_blank", rel:"noopener noreferrer", referrerPolicy:"no-referrer" as const} : {})}>
          Log in with Telegram
        </Link></RevampButton> :
        <RevampButton onClick={check}>Check verification</RevampButton>}
    />
  </RevampSiteShell>;
}
