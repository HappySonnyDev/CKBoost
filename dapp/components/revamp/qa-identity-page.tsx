"use client";

import Link from "next/link";
import {ccc} from "@ckb-ccc/connector-react";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {useProtocol} from "@/lib/providers/protocol-provider";
import {useHeaderAccount} from "@/lib/revamp/use-header-account";
import {IdentityView} from "./identity-view";
import {RevampSiteShell} from "./site-shell";
import {RevampButton, RevampTag} from "./ui";

export function QaIdentityPage() {
  const {open} = ccc.useCcc();
  const protocol = useProtocol();
  const account = useHeaderAccount({
    protocolCell: protocol.protocolCell, protocolLoading: protocol.isLoading, protocolError: protocol.error,
  }, "verification");
  const {isConnected, verified, verificationHref} = account;
  const loading = isConnected && account.identityLoading && !protocol.error;
  // Only the existing local QA flow may start a binding. Never open the live bot.
  const href = verificationHref === "/identity" ? null : verificationHref;
  function check() {
    if (protocol.error || !protocol.protocolCell) void protocol.refreshProtocolData().catch(() => {});
    else void (account.refreshVerification ?? account.refresh)();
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
          "New Telegram links are unavailable here. Switch to a verified QA wallet, then check again."}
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
