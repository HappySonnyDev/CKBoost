import Link from "next/link";
import type { usePublicTipping } from "@/lib/revamp/use-public-tipping";
import { RevampButton } from "./ui";
import common from "./public-community.module.css";
import styles from "./public-tipping.module.css";

type VerificationState = Pick<ReturnType<typeof usePublicTipping>, "verificationHref" | "retryVerification">;

export function TippingVerification({state, inline = false}: {state: VerificationState; inline?: boolean}) {
  const href = state.verificationHref;
  const onCheck = () => void state.retryVerification();
  const identity = href === "/identity" || href === "/revamp/profile/identity";
  const message = identity ? "Link your Telegram account to your wallet before submitting a proposal."
    : href ? <>
      <a className={common.textLink} href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
        Open local QA verification on port 9004
      </a> in a new tab, then return here to check again.
    </> : "Switch to a Telegram-verified QA wallet, then check again.";

  if (inline) return <p className={common.note}>
    Telegram verification is required.{" "}
    {identity ? <Link prefetch={false} href={href}>Verify identity →</Link> : <>
      {message}{" "}
      <button type="button" className={common.textLink} onClick={onCheck}>Check verification</button>
    </>}
  </p>;
  return <div className={styles.verificationNotice}>
    <div>
      <h2>Verify Telegram to add a proposal</h2>
      <p>{message}</p>
    </div>
    {identity
      ? <RevampButton asChild><Link prefetch={false} href={href}>Verify identity</Link></RevampButton>
      : <RevampButton type="button" onClick={onCheck}>Check verification</RevampButton>}
  </div>;
}
