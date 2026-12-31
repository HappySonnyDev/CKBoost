"use client";
import {useEffect, useRef, useState} from "react";
import {RevampButton} from "./ui";
import styles from "./public-community.module.css";

type SiteProvider = {
  request(input: {method: "eth_accounts"} | {
    method: "wallet_requestPermissions";
    params: [{eth_accounts: Record<string, never>}];
  }): Promise<unknown>;
};

// The selected CCC signer owns the connection. Another extension may have
// injected window.ethereum, and its account list is unrelated to this claim.
export function metaMaskProvider(walletName: string | undefined, signer: unknown): SiteProvider | undefined {
  if (walletName !== "MetaMask" || !signer || typeof signer !== "object" || !("provider" in signer)) return;
  const provider = signer.provider;
  if (provider && typeof provider === "object" && "request" in provider && typeof provider.request === "function") {
    return provider as SiteProvider;
  }
}

export function LeaderboardWalletHint({walletLabel, provider}: {
  walletLabel: string;
  provider?: SiteProvider;
}) {
  const [count, setCount] = useState<number>();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  useEffect(() => {
    if (!provider) return;
    let active = true;
    void provider.request({method: "eth_accounts"}).then(accounts => {
      if (active && Array.isArray(accounts)) setCount(accounts.length);
    }).catch(() => { /* Choosing an account is still available if the read failed. */ });
    return () => { active = false; };
  }, [provider]);

  async function choose() {
    if (!provider || pending.current) return;
    pending.current = true;
    setBusy(true);
    setNotice("");
    try {
      // Only ask which accounts this site can see. The normal CCC account
      // change event drives the ranking. Never use the permission as proof.
      await provider.request({method: "wallet_requestPermissions", params: [{eth_accounts: {}}]});
      const accounts = await provider.request({method: "eth_accounts"});
      if (Array.isArray(accounts)) setCount(accounts.length);
      setNotice("If the address hasn’t changed, connect only the account that earned the reward for this site.");
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? error.code : null;
      setNotice(code === 4001 || code === 4100 ? "Account selection canceled." :
        code === -32002 ? "Check the pending request in MetaMask." :
        "Open MetaMask and check which accounts are connected to this site.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <>
    <p className={styles.note}>
      Connected as <strong>{walletLabel}</strong>.{" "}
      {!provider ? "To claim a reward for another address, switch accounts in your wallet." :
        count === undefined ? "Check which account MetaMask shares with this site." :
        count === 1 ? "MetaMask shares one account with this site." :
        `MetaMask shares ${count} accounts with this site.`}
    </p>
    {provider && <RevampButton size="small" variant="secondary" loading={busy} onClick={choose}>
      {busy ? "Check MetaMask" : "Choose account in MetaMask"}
    </RevampButton>}
    {notice && <p role="status" className={styles.note}>{notice}</p>}
  </>;
}
