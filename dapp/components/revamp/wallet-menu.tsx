"use client";

import * as Menu from "@radix-ui/react-dropdown-menu";
import { ccc } from "@ckb-ccc/connector-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { HeaderAccountScope, useHeaderAccount } from "@/lib/revamp/use-header-account";
import packageInfo from "@/package.json";
import { FigmaIcon } from "./figma-icon";
import styles from "./site-shell.module.css";

type Account = ReturnType<typeof useHeaderAccount>;
type WalletProps = {
  account: Account;
  scope: HeaderAccountScope;
  admin: boolean;
  points: string;
  copyAddress: () => void;
};

type Identity = { status: "Checking…" | "Verified" | "Unverified" | "Unavailable"; href?: string | null };

// Only mount this reader inside the open menu. Never scan all contributors
// or trigger a wallet request to display the current profile's status.
function IdentityPanel({account, scope, client}: Pick<WalletProps, "account" | "scope"> & {client: ccc.Client}) {
  const {protocolCell, protocolLoading, protocolError} = scope;
  const {address, lockHash} = account;
  const [identity, setIdentity] = useState<Identity>({status: "Checking…"});
  const loading = protocolLoading || (account.isLoading && !address);
  const [revision, retry] = useState(0);
  useEffect(() => {
    if (loading) {
      setIdentity({status: "Checking…"});
      return;
    }
    const prefix = client?.addressPrefix;
    if (!address || !lockHash || !protocolCell || protocolError || (prefix !== "ckt" && prefix !== "ckb")) {
      setIdentity({status: "Unavailable"});
      return;
    }
    const controller = new AbortController();
    const {signal} = controller;
    setIdentity({status: "Checking…"});
    async function read(currentAddress: string, cell: ccc.Cell): Promise<Identity> {
      const [profile, verification] = await Promise.all([
        import("@/lib/revamp/profile-model"), import("@/lib/revamp/qa-telegram"),
      ]);
      return profile.withProfileDeadline(async active => {
        const owner = await ccc.Address.fromString(currentAddress, client);
        const current = profile.makeProfileReadScope(client, cell, owner, prefix === "ckt" ? "testnet" : "mainnet");
        if (current.lockHash !== lockHash || active.aborted) throw Error("Wallet changed");
        const result = await profile.readProfileIdentity(current, active);
        if (result.verifiedTelegram) return {status: "Verified"};
        return {status: "Unverified", href: verification.tippingVerificationHref(window.location.origin, lockHash, current)};
      }, signal);
    }
    read(address, protocolCell).then(result => {
      if (!signal.aborted) setIdentity(result);
    }, () => {
      if (!signal.aborted) setIdentity({status: "Unavailable"});
    });
    return () => controller.abort();
  }, [address, lockHash, client, protocolCell, loading, protocolError, revision]);

  const {status, href} = identity;
  return <div className={styles.identity}>
    <Menu.Label className={styles.identityRow}>
      <strong>Identity</strong><span data-state={status} role="status">{status}</span>
    </Menu.Label>
    {status === "Unverified" && href ? (
      <Menu.Item asChild><Link className={styles.verify} href={href} prefetch={false}
        {...(href.startsWith("http") ? {target: "_blank", rel: "noopener noreferrer", referrerPolicy: "no-referrer" as const} : {})}>
        Verify identity
      </Link></Menu.Item>
    ) : status !== "Verified" && (
      <Menu.Item className={styles.verify} disabled={status === "Checking…"} onSelect={event => {
        event.preventDefault();
        if (!address || !lockHash) account.refresh();
        else retry(previous => previous + 1);
      }} title={status === "Unverified" ? "Verification is not available for this wallet in this environment." : undefined}>
        {status === "Unavailable" ? "Retry verification" : "Check verification"}
      </Menu.Item>
    )}
    {revision > 0 && status === "Unverified" && !href && (
      <p className={styles.verificationHelp} role="status">Verification is unavailable for this wallet here. Switch to a verified wallet to continue.</p>
    )}
  </div>;
}

export function WalletMenu({account, scope, admin, points, copyAddress}: WalletProps) {
  const {client, open, disconnect, wallet} = ccc.useCcc();
  const network = client?.addressPrefix === "ckt" ? "CKB Testnet" : client?.addressPrefix === "ckb" ? "CKB Mainnet" : "Unavailable";
  const {address} = account;
  const label = address && address.length > 18 ? address.slice(0, 8) + "…" + address.slice(-8) : address;
  return <>
    <div className={styles.walletSummary}>
      <Menu.Item className={styles.manage} aria-label="Manage wallet" title={address ?? "Manage wallet"} onSelect={() => open()}>
        <span className={styles.avatar} data-joyid={/^joyid(?: passkey)?$/i.test(wallet?.name ?? "")} aria-hidden />
        <span>{label ?? "Manage wallet"}</span>
      </Menu.Item>
      {address && <Menu.Item className={styles.copyMenu} aria-label="Copy wallet address" title="Copy wallet address" onSelect={copyAddress}>
        <span className={styles.copyIcon} aria-hidden />
      </Menu.Item>}
    </div>
    <Menu.Item className={styles.pointsSummary} aria-label="Refresh points" title={account.error ?? "Refresh points"}
      onSelect={event => {event.preventDefault(); account.refreshPoints();}}>
      <FigmaIcon name="trophy" size={24} /><span>{points} points</span>
    </Menu.Item>
    <IdentityPanel account={account} scope={scope} client={client} />
    <Menu.Separator className={styles.walletDivider} />
    <Menu.Group>
      {admin && <Menu.Item asChild><Link href="/revamp/admin" prefetch={false} className={styles.walletMenuItem}><span className={styles.navAdmin} aria-hidden />Admin console</Link></Menu.Item>}
      <Menu.Item asChild><Link href="/revamp/profile" prefetch={false} className={styles.walletMenuItem}><span className={styles.profileIcon} aria-hidden />My profile</Link></Menu.Item>
      <Menu.Item className={styles.walletMenuItem} data-exit="" onSelect={() => disconnect()}><span className={styles.exitIcon} aria-hidden />Disconnect wallet</Menu.Item>
    </Menu.Group>
    <div className={styles.walletInfo} role="group" aria-label="Network and app version">
      {admin ? <Menu.Item asChild><Link href="/platform-admin?tab=protocol" prefetch={false} title="Protocol settings" aria-label="Protocol settings">{network}</Link></Menu.Item> : <span>{network}</span>}
      <span>CKBoost <span>v{packageInfo.version}</span></span>
    </div>
  </>;
}
