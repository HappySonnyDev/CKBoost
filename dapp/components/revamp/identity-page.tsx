"use client";

import Link from "next/link";
import {useSearchParams} from "next/navigation";
import {useEffect, useState} from "react";
import {useQuery, useQueryClient} from "@tanstack/react-query";
import {ccc} from "@ckb-ccc/connector-react";
import {telegramLoginAvailable, TelegramWidgetSection} from "@/components/identity/TelegramWidgetSection";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {useProtocol} from "@/lib/providers/protocol-provider";
import {useUser} from "@/lib/providers/user-provider";
import type {TelegramVerificationData} from "@/lib/types/identity";
import {RevampAlert, RevampButton, RevampTag} from "./ui";
import {ProgressDock} from "./signing-progress";
import profile from "./profile-badges.module.css";
import styles from "./identity-page.module.css";

const groups = [
  {title: "Other verification methods", methods: [
    ["kyc", "Government ID (KYC)"], ["did", "Decentralized identity (DID)"], ["manual_review", "Manual review"],
  ]},
  {title: "Social accounts", methods: [
    ["twitter", "X (Twitter)"], ["discord", "Discord"], ["reddit", "Reddit"],
  ]},
] as const;

function telegramLogin(params: URLSearchParams): TelegramVerificationData | null {
  const id = params.get("id"), hash = params.get("hash"), auth_date = params.get("auth_date");
  if (params.get("source") !== "telegram" || !id || !hash || !auth_date) return null;
  return {
    id, hash, auth_date,
    username: params.get("username") ?? "",
    first_name: params.get("first_name") ?? "",
    last_name: params.get("last_name") ?? undefined,
    photo_url: params.get("photo_url") ?? undefined,
  };
}

export function IdentityPage() {
  const {open} = ccc.useCcc();
  const signer = ccc.useSigner();
  const protocol = useProtocol();
  const {userService, userRecommendedAddressObj, isLoading, error} = useUser();
  const address = signer ? userRecommendedAddressObj?.toString() : undefined;
  const params = useSearchParams();
  const [login, setLogin] = useState(() => telegramLogin(params));
  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState<{account: string; step: 0 | 1 | 2 | 3}>();
  const [minimized, setMinimized] = useState(false);
  const [submitted, setSubmitted] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const queries = useQueryClient();
  const pending = Boolean(address && submitted === address);
  const status = useQuery({
    queryKey: ["identity-verification", protocol.protocolCell?.cellOutput.type?.hash(), address],
    enabled: Boolean(address && userService && !isLoading && !protocol.error),
    queryFn: () => userService!.getUserVerificationStatus(),
    retry: false,
    staleTime: 0,
    refetchInterval: pending ? 8000 : false,
  });
  const verified = status.data?.telegram;
  const step = progress?.account === address && progress ? progress.step : undefined;
  const username = status.data?.telegram_data?.username;
  const loginUnavailable = typeof window !== "undefined" && !telegramLoginAvailable(window.location.hostname);
  const unavailable = Boolean(protocol.error || error || status.isError);
  const loading = Boolean(signer && !unavailable && (isLoading || protocol.isLoading || status.isPending));

  useEffect(() => {
    if (params.get("source") !== "telegram") return;
    setLogin(telegramLogin(params));
    window.history.replaceState(null, "", "/identity");
  }, [params]);

  useEffect(() => {
    if (pending && verified) {
      setSubmitted(undefined);
      void queries.invalidateQueries({queryKey: ["revamp-wallet-profile"]});
    }
  }, [pending, verified, queries]);

  async function bind() {
    if (!login || !signer || !userService || !address || submitting || pending) return;
    setSubmitting(true);
    setFailure(undefined);
    setMinimized(false);
    setProgress({account: address, step: 0});
    try {
      if (await signer.getRecommendedAddress() !== address) {
        setProgress(undefined);
        setFailure("Your wallet changed. Reconnect it and try again.");
        return;
      }
      await userService.updateTelegramVerification(login, phase => {
        setProgress({account: address, step: phase === "verifying" ? 1 : 2});
      });
      setProgress({account: address, step: 3});
      setLogin(null);
      setSubmitted(address);
      await status.refetch();
    } catch {
      setProgress(undefined);
      setFailure("Couldn’t link Telegram. Check your wallet or sign in to Telegram again.");
    } finally {
      setSubmitting(false);
    }
  }

  return <main id="revamp-main" className={profile.main}>
    {step !== undefined && <ProgressDock title="Link Telegram" label="Telegram verification" controlsLabel="signing"
      steps={["Prepare profile", "Verify Telegram details", "Sign and submit in your wallet", "Confirm on CKB"]}
      count={step === 3 && verified ? 4 : step} wallet={step === 2}
      status={step === 0 ? "Preparing your profile…" : step === 1 ? "Checking your Telegram account…" :
        step === 2 ? "Check the request in your wallet." : verified ? "Telegram linked." : "Waiting for confirmation. No further signature needed."}
      onClose={step === 3 ? () => setProgress(undefined) : undefined}
      minimized={minimized} onMinimize={() => setMinimized(value => !value)}/>}
    <div className={profile.container}>
      <div className={profile.heading}>
        <h1>Verify identity</h1>
      </div>
      <section className={styles.panel} aria-labelledby="telegram-title">
        <div className={styles.telegram}>
          <img src="/assets/revamp/telegram.svg" width="64" height="64" alt="" />
          <div className={profile.information}>
            <div className={styles.title}>
              <h2 id="telegram-title">Telegram</h2>
              {signer && !loading && !unavailable && <RevampTag pill tone={verified ? "green" : "amber"}>
                {verified ? "Verified" : pending ? "Pending" : "Unverified"}
              </RevampTag>}
            </div>
            {loading ? <LoadingSkeleton label="Checking verification" /> : signer && <p>
              {unavailable ? "Couldn’t check your verification status." :
                verified ? `${username ? "@"+username : "Your Telegram account"} is linked to this wallet.` :
                pending ? "Waiting for your wallet transaction to confirm." :
                login ? `Link ${login.username ? "@"+login.username : login.first_name || "Telegram"} to ${address?.slice(0,8)}…${address?.slice(-8)}?` :
                loginUnavailable ? "Telegram sign-in isn’t configured for this domain." :
                "Sign in to Telegram, then confirm the link in your wallet."}
            </p>}
          </div>
          <div className={styles.actions}>
            {!signer ? <RevampButton onClick={()=>open()}>Connect wallet</RevampButton> :
              unavailable ? <RevampButton variant="secondary" onClick={()=>status.isError ? void status.refetch() : window.location.reload()}>Retry</RevampButton> :
              loading ? <LoadingSkeleton label="Loading account" /> :
              verified ? <RevampButton asChild variant="secondary"><Link href="/revamp/profile">My profile</Link></RevampButton> :
              pending ? <RevampButton variant="secondary" loading={status.isFetching} onClick={()=>void status.refetch()}>Check status</RevampButton> :
              login ? <>
                <RevampButton variant="secondary" disabled={submitting} onClick={()=>{setLogin(null);setFailure(undefined);}}>Cancel</RevampButton>
                <RevampButton loading={submitting} onClick={bind}>Link Telegram</RevampButton>
              </> : loginUnavailable ? null : <TelegramWidgetSection />}
          </div>
        </div>
        {failure && <RevampAlert tone="error">{failure}</RevampAlert>}
      </section>
      <section className={styles.panel} aria-labelledby="why-verify">
        <h2 id="why-verify">Why Identity Verification Matters</h2>
        <div className={styles.groups}>
          <div className={styles.benefit}>
            <h3>Access more quests</h3>
            <p>Some quests require a verified Telegram account.</p>
          </div>
          <div className={styles.benefit}>
            <h3>Keep rewards fair</h3>
            <p>Verification helps prevent duplicate entries across wallets.</p>
          </div>
        </div>
      </section>
      <div className={styles.groups}>
        {groups.map(group=><section className={styles.panel} key={group.title}>
          <h2>{group.title}</h2>
          <ul>{group.methods.map(([key, label])=><li key={key}>
            {label}
            {loading ? <LoadingSkeleton /> : status.data?.[key] ?
              <RevampTag pill tone="green">Verified</RevampTag> : <RevampTag pill>Coming soon</RevampTag>}
          </li>)}</ul>
        </section>)}
      </div>
    </div>
  </main>;
}
