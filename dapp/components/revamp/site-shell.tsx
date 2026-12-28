"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import dynamic from "next/dynamic";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ccc } from "@ckb-ccc/connector-react";
import { ProtocolData } from "ssri-ckboost/types";
import { usePendingTransactions } from "@/lib/providers/pending-transaction-provider";
import { useDiscovery, useDiscoveryProtocol } from "@/lib/revamp/discovery-provider";
import { useHeaderAccount, type HeaderAccountScope } from "@/lib/revamp/use-header-account";
import { RevampButton, RevampIcon } from "./ui";
import { darkSurfaceStyle } from "./tokens";
import { ProfileMenuLabel, WalletFooter, WalletMenu } from "./wallet-menu";
import { useRevampTheme } from "./theme";
import { TransactionMonitor } from "./transaction-monitor";
import { FigmaIcon } from "./figma-icon";
import styles from "./site-shell.module.css";
// Keep the dialog styles mounted across hot updates and lazy wallet chunks.
import "./onboarding.module.css";
import "./avatar-crop.module.css";

const BusinessHeader = dynamic(() => import("./business-header"));
const HomeOnboarding = dynamic(() => import("./qa-onboarding").then(m => m.HomeOnboarding), {ssr: false});

export function RevampSiteHeader() {
  const pathname = usePathname();
  if (pathname === "/revamp") return <DiscoveryHeader />;
  if (pathname === "/revamp/leaderboard" || pathname === "/revamp/tipping") return <PublicHeader />;
  return <BusinessHeader />;
}

function PublicHeader() {
  const {configuration, protocol} = useDiscoveryProtocol();
  return <RevampHeaderAccount protocolCell={protocol.data?.cell ?? null}
    protocolLoading={!configuration.error && protocol.isPending}
    protocolError={(configuration.error ?? protocol.error)?.message} />;
}

function DiscoveryHeader() {
  const discovery = useDiscovery();
  return <RevampHeaderAccount protocolCell={discovery.protocolCell} protocolLoading={discovery.protocolLoading} protocolError={discovery.protocolError?.message} />;
}

function NavigationLinks({pathname, admin, onNavigate}: {pathname:string; admin:boolean; onNavigate?:()=>void}) {
  return <>
      <Link onClick={onNavigate} href="/revamp" aria-current={pathname === "/revamp" || pathname.startsWith("/revamp/campaign") ? "page" : undefined}><span className={styles.navFlag} aria-hidden="true" />Campaigns</Link>
      <Link onClick={onNavigate} href="/revamp/leaderboard" aria-current={pathname.startsWith("/revamp/leaderboard")?"page":undefined}><FigmaIcon name="trophy" size={18} />Leaderboard</Link>
      <Link onClick={onNavigate} href="/revamp/tipping" aria-current={pathname.startsWith("/revamp/tipping")?"page":undefined}><FigmaIcon name="udt" size={18} />Tipping</Link>
      {admin && <Link onClick={onNavigate} href="/revamp/admin" aria-current={pathname === "/revamp/admin" || pathname.startsWith("/revamp/admin/") ? "page" : undefined}><span className={styles.navAdmin} aria-hidden="true" />Admin console</Link>}
  </>;
}

function WalletControls({account, isPlatformAdmin, onOpenChange}: {
  onOpenChange: (open:boolean)=>void;
  account: ReturnType<typeof useHeaderAccount>;
  isPlatformAdmin: boolean;
}) {
  const { open } = ccc.useCcc();
  const { portalContainer } = useRevampTheme();
  const [notice, setNotice] = useState<{message: string; failed: boolean}>();
  const operation = useRef(0);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(undefined), 4000);
    return () => clearTimeout(timer);
  }, [notice]);
  async function copyAddress() {
    const address = account.address;
    if (!address) return;
    const id = ++operation.current;
    try {
      await navigator.clipboard.writeText(address);
      if (operation.current === id) setNotice({message: "Wallet address copied.", failed: false});
    } catch {
      if (operation.current === id) setNotice({message: "Copy failed. Select the address in My profile.", failed: true});
    }
  }
  const points = account.points?.toLocaleString("en-US") ?? "—";

  const walletButton = (
    <RevampButton onClick={account.isConnected ? undefined : () => open()} variant={account.isConnected ? "secondary" : "primary"} className={`${styles.wallet} ${account.isConnected ? styles.connectedWallet : ""}`}
      aria-label={account.isConnected ? `Open wallet${account.address ? ` ${account.address}` : ""}` : "Connect wallet"}>
      {account.isConnected && <span className={styles.walletPoints} title={account.error ?? (account.isLoading ? "Loading Points balance" : account.points === null ? "Points balance unavailable" : `${points} spendable Points`)} aria-label={account.points === null ? "Points balance unavailable" : `${points} spendable Points`}>
        <FigmaIcon name="trophy" size={18} /><span>{points}</span>
      </span>}
      <span className={styles.walletAddress}><FigmaIcon name="wallet" size={18} /><span className={styles.walletLabel}>{account.isConnected ? account.displayAddress ?? "Wallet" : "Connect wallet"}</span></span>
    </RevampButton>
  );
  // A menu trigger consumes Enter and Space. Guests need native button activation.
  return <div className={styles.walletGroup}>
    {account.isConnected ? (
      <DropdownMenu.Root onOpenChange={onOpenChange}>
        <DropdownMenu.Trigger asChild>{walletButton}</DropdownMenu.Trigger>
        <DropdownMenu.Portal container={portalContainer ?? undefined}>
          <DropdownMenu.Content align="end" sideOffset={8} collisionPadding={12} className={styles.walletMenu} aria-label="Wallet">
            <WalletMenu account={account} admin={isPlatformAdmin} points={points} copyAddress={copyAddress} />
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    ) : walletButton}
    {notice && (
      <span className={styles.copyNotice} role={notice.failed ? "alert" : "status"}>{notice.message}</span>
    )}
  </div>;
}

export function RevampHeaderAccount(scope: HeaderAccountScope) {
  const { theme, toggleTheme } = useRevampTheme();
  const pathname = usePathname();
  const {open, disconnect} = ccc.useCcc();
  const [mobileMenuOpen,setMobileMenuOpen] = useState(false);
  const [walletMenuOpen,setWalletMenuOpen] = useState(false);
  const account = useHeaderAccount(scope, mobileMenuOpen || walletMenuOpen);
  const isPlatformAdmin = useMemo(() => {
    if (!account.isConnected || !account.lockHash || !scope.protocolCell || scope.protocolLoading || scope.protocolError) return false;
    try {
      return ProtocolData.decode(scope.protocolCell.outputData).protocol_config.admin_lock_hash_vec.some(value => ccc.hexFrom(value).toLowerCase() === account.lockHash!.toLowerCase());
    } catch { return false; }
  }, [account.isConnected, account.lockHash, scope.protocolCell, scope.protocolLoading, scope.protocolError]);
  useEffect(() => { setWalletMenuOpen(false); }, [account.address, account.isConnected]);
  useEffect(() => { setMobileMenuOpen(false); }, [pathname]);
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") setMobileMenuOpen(false); };
    const onResize = () => { if (window.innerWidth > 899) setMobileMenuOpen(false); };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
    };
  }, [mobileMenuOpen]);
  const { activeCount } = usePendingTransactions();
  // Finishing a transaction must not clear the resolved wallet or unmount its menu.
  const { refreshPoints } = account;
  const previousPending = useRef(activeCount);
  useEffect(() => {
    if (previousPending.current > 0 && activeCount === 0) refreshPoints();
    previousPending.current = activeCount;
  }, [activeCount, refreshPoints]);

  return <><header style={darkSurfaceStyle} className={styles.header} data-menu-open={mobileMenuOpen || undefined}>
    <Link href="/revamp" prefetch={false} className={styles.brand} aria-label="CKBoost home">
      <span className={styles.wordmark} aria-hidden="true">
        <img src="/assets/revamp/logo-blue.svg" alt="" className={styles.blue} />
        <img src="/assets/revamp/logo-magenta.svg" alt="" className={styles.magenta} />
        <span className={styles.ink} />
      </span>
    </Link>
    <nav className={styles.navigation} aria-label="Main navigation">
      <NavigationLinks pathname={pathname} admin={isPlatformAdmin}/>
    </nav>
    <div className={styles.actions}>
      <WalletControls key={account.isConnected ? account.address ?? "connecting" : "disconnected"}
        account={account} isPlatformAdmin={isPlatformAdmin} onOpenChange={setWalletMenuOpen} />
      {account.isConnected && <TransactionMonitor lockHash={account.lockHash}/>}
      <RevampButton variant="secondary" size="icon" className={styles.theme}
        onClick={toggleTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}>
        <RevampIcon name={theme === "dark" ? "sun" : "moon"} />
      </RevampButton>
    </div>
    {process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA === "1"
      && pathname === "/revamp" && account.lockHash && scope.protocolCell && !scope.protocolLoading && !scope.protocolError &&
      <HomeOnboarding key={account.lockHash} actor={account.lockHash} protocol={scope.protocolCell} />}
    <RevampButton variant="secondary" size="icon" className={styles.menuToggle}
      onClick={() => setMobileMenuOpen(prev => !prev)}
      aria-expanded={mobileMenuOpen}
      aria-controls="revamp-mobile-menu"
      aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}>
      <span aria-hidden="true" className={mobileMenuOpen ? styles.iconClose : styles.iconHamburger} />
    </RevampButton>
  </header>
  {mobileMenuOpen && <div id="revamp-mobile-menu" className={styles.mobileMenu} role="dialog" aria-modal="true" aria-label="Navigation menu">
    <nav className={styles.mobileNav} aria-label="Mobile navigation">
      <NavigationLinks pathname={pathname} admin={isPlatformAdmin} onNavigate={()=>setMobileMenuOpen(false)}/>
      {account.isConnected && <Link href="/revamp/profile" prefetch={false} aria-current={pathname.startsWith("/revamp/profile") ? "page" : undefined} onClick={() => setMobileMenuOpen(false)}>
        <ProfileMenuLabel claimCount={account.claimCount} />
      </Link>}
    </nav>
    <hr className={styles.mobileDivider} />
    <div className={styles.mobilePreference} role="group" aria-labelledby="mobile-preference">
      <span id="mobile-preference">Preference</span>
      <div className={styles.themeOptions}>
        {(["light", "dark"] as const).map(mode => (
          <button key={mode} type="button" aria-pressed={theme === mode}
            onClick={() => { if (theme !== mode) toggleTheme(); }}>
            <RevampIcon name={mode === "light" ? "sun" : "moon"} />
            {mode === "light" ? "Light mode" : "Dark mode"}
          </button>
        ))}
      </div>
    </div>
    <hr className={styles.mobileDivider} />
    <div className={styles.mobileSection}>
      {account.isConnected ? <div className={styles.walletMenu}>
        <WalletMenu key={account.lockHash} account={account} admin={isPlatformAdmin}
          points={account.points?.toLocaleString("en-US") ?? "—"} mobile />
      </div> : <RevampButton size="large" className={styles.mobileFullButton} onClick={() => { setMobileMenuOpen(false); open(); }}><FigmaIcon name="wallet" size={18} />Connect wallet</RevampButton>}
    </div>
    {account.isConnected && <RevampButton variant="secondary" danger size="large" className={styles.mobileDisconnect}
      onClick={() => { setMobileMenuOpen(false); disconnect(); }}>
      <span className={styles.exitGlyph} aria-hidden="true" />Disconnect wallet
    </RevampButton>}
    {account.isConnected && <WalletFooter admin={isPlatformAdmin} mobile />}
  </div>}</>;
}

export function RevampSiteFooter() {
  return <footer className={styles.footer}>
    <span>© {new Date().getFullYear()} CKBoost</span>
    <div><Link href="/docs" prefetch={false}>Documentation</Link>{"          "}<a href="https://github.com/Alive24/CKBoost" target="_blank" rel="noreferrer">GitHub</a></div>
  </footer>;
}

export function RevampSiteShell({ children }: { children: ReactNode }) {
  return <div className={styles.shell}>
    <a href="#revamp-main" className={styles.skip}>Skip to content</a>
    <RevampSiteHeader />{children}<RevampSiteFooter />
  </div>;
}
