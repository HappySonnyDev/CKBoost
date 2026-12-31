"use client";

import * as Menu from "@radix-ui/react-dropdown-menu";
import { ccc } from "@ckb-ccc/connector-react";
import Link from "next/link";
import { useState } from "react";
import type { useHeaderAccount } from "@/lib/revamp/use-header-account";
import packageInfo from "@/package.json";
import { WalletAvatar } from "./wallet-avatar";
import { FigmaIcon } from "./figma-icon";
import styles from "./site-shell.module.css";

type Account = ReturnType<typeof useHeaderAccount>;
type WalletProps = {
  account: Account;
  admin: boolean;
  points: string;
  copyAddress?: () => void;
  mobile?: boolean;
};

function IdentityPanel({account, mobile}: Pick<WalletProps, "account" | "mobile">) {
  const {verified, verificationHref:href, identityLoading} = account;
  const status = identityLoading ? "Checking…" : verified == null ? "Unavailable" : verified ? "Verified" : "Unverified";
  const [retried, setRetried] = useState(false);
  const Label = mobile ? "div" : Menu.Label;
  const verify = href && <Link className={styles.verify} href={href} prefetch={false}
    {...(href.startsWith("http") ? {target: "_blank", rel: "noopener noreferrer", referrerPolicy: "no-referrer" as const} : {})}>
    Verify identity
  </Link>;
  const check = <button type="button" className={styles.verify} disabled={status === "Checking…"} onClick={() => {
    setRetried(true);
    void (account.refreshVerification ?? account.refresh)();
  }} title={status === "Unverified" ? "Verification is not available for this wallet in this environment." : undefined}>
    {status === "Unavailable" ? "Retry verification" : "Check verification"}
  </button>;
  return <div className={styles.identity}>
    <Label className={styles.identityRow}>
      <strong>Identity</strong><span data-state={status} role="status">{status}</span>
    </Label>
    {status === "Unverified" && verify ? (mobile ? verify : <Menu.Item asChild>{verify}</Menu.Item>) :
      status !== "Verified" && (mobile ? check : <Menu.Item asChild disabled={status === "Checking…"} onSelect={event=>event.preventDefault()}>{check}</Menu.Item>)}
    {retried && status === "Unverified" && !href && (
      <p className={styles.verificationHelp} role="status">Verification is unavailable for this wallet.</p>
    )}
  </div>;
}

export function ProfileMenuLabel({claimCount}: Pick<Account,"claimCount">) {
  return <>
    <span className={styles.userGlyph} aria-hidden />My profile
    {claimCount != null && claimCount > 0 &&
      <span className={styles.claimBadge} aria-label={`${claimCount} claimable rewards`}>{claimCount}</span>}
  </>;
}

export function WalletFooter({admin,mobile}: Pick<WalletProps,"admin"|"mobile">) {
  const {client} = ccc.useCcc();
  const network = client?.addressPrefix === "ckt" ? "CKB Testnet" : client?.addressPrefix === "ckb" ? "CKB Mainnet" : "Unavailable";
  const settings = <Link href="/platform-admin?tab=protocol" prefetch={false} title="Protocol settings" aria-label="Protocol settings">{network}</Link>;
  return <div className={mobile ? styles.walletFooter : styles.walletInfo} role="group" aria-label="Network and app version">
    {admin ? (mobile ? settings : <Menu.Item asChild>{settings}</Menu.Item>) : <span>{network}</span>}
    <span>CKBoost <span>v{packageInfo.version}</span></span>
  </div>;
}

export function WalletMenu({account, admin, points, copyAddress, mobile}: WalletProps) {
  const {open, disconnect, wallet} = ccc.useCcc();
  const [copy,setCopy] = useState<string>();
  const [failed,setFailed] = useState(false);
  const {address} = account;
  const label = address && address.length > 18 ? address.slice(0, 8) + "…" + address.slice(-8) : address;
  const manage = <button type="button" className={styles.manage} aria-label="Manage wallet" title={address ?? "Manage wallet"} onClick={() => open()}>
    <span className={styles.walletAvatar} aria-hidden><WalletAvatar lockHash={account.lockHash ?? ""} value={account.profileAvatar} fallback={wallet?.icon && !failed ?
      <img src={wallet.icon} alt="" onError={()=>setFailed(true)} /> : account.profileName?.slice(0,2).toUpperCase() || <FigmaIcon name="wallet" size={18}/>}/></span>
    <span>{label ?? "Manage wallet"}</span>
  </button>;
  const copyButton = <button type="button" className={styles.copyMenu} aria-label="Copy wallet address" title="Copy wallet address"
    onClick={copyAddress ?? (async () => {
      if (!address) return;
      try {await navigator.clipboard.writeText(address);setCopy("Copied");} catch {setCopy("Copy failed");}
    })}>
    <span className={styles.copyIcon} aria-hidden />
  </button>;
  const refresh = <button type="button" className={styles.pointsSummary} aria-label="Refresh points" title={account.error ?? "Refresh points"}
    onClick={()=>account.refreshPoints()}>
    <FigmaIcon name="trophy" size={24} /><span>{points} points</span>
  </button>;
  return <>
    <div className={styles.walletSummary}>
      {mobile ? manage : <Menu.Item asChild>{manage}</Menu.Item>}
      {address && (mobile ? copyButton : <Menu.Item asChild>{copyButton}</Menu.Item>)}
      {copy && <small role="status">{copy}</small>}
    </div>
    {mobile ? refresh : <Menu.Item asChild onSelect={event=>event.preventDefault()}>{refresh}</Menu.Item>}
    <IdentityPanel account={account} mobile={mobile} />
    {!mobile && <>
    <Menu.Separator className={styles.walletDivider} />
    <Menu.Group>
      {admin && <Menu.Item asChild><Link href="/revamp/admin" prefetch={false} className={styles.walletMenuItem}><span className={styles.navAdmin} aria-hidden />Admin console</Link></Menu.Item>}
      <Menu.Item asChild><Link href="/revamp/profile" prefetch={false} className={styles.walletMenuItem}><ProfileMenuLabel claimCount={account.claimCount}/></Link></Menu.Item>
      <Menu.Item className={styles.walletMenuItem} data-exit="" onSelect={() => disconnect()}><span className={styles.exitIcon} aria-hidden />Disconnect wallet</Menu.Item>
    </Menu.Group>
    <WalletFooter admin={admin}/>
    </>}
  </>;
}
