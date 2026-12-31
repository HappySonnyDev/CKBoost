import type {ReactNode} from "react";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {RevampTag} from "./ui";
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

const benefits = [
  ["Access more quests", "Some campaigns require a verified Telegram account before you can join."],
  ["Discourage duplicate accounts", "Linking Telegram makes it harder to enter the same quest with multiple wallets."],
  ["Keep rewards fair", "Fewer duplicate entries give more contributors a chance to earn limited rewards."],
  ["Build community trust", "Your profile shows that you’ve linked a Telegram account to your wallet."],
];

type Method = typeof groups[number]["methods"][number][0];

// Keep the view independent of the Telegram widget and the legacy UserProvider.
// Hosted QA can read verification status but cannot process a login callback.
export function IdentityView({tag, message, actions, alert, loading, methods, children}: {
  tag?: ReactNode;
  message: ReactNode;
  actions: ReactNode;
  alert?: ReactNode;
  loading?: boolean;
  methods?: Partial<Record<Method, boolean>>;
  children?: ReactNode;
}) {
  return <main id="revamp-main" className={profile.main}>
    {children}
    <div className={`${profile.container} ${styles.content}`}>
      <div className={styles.heading}>
        <h1>Verify identity</h1>
        <p>Link your Telegram account to participate in quests that require verification.</p>
      </div>
      <section className={styles.panel} aria-labelledby="telegram-title">
        <div className={styles.telegram}>
          <img src="/assets/revamp/telegram.svg" width="64" height="64" alt="" />
          <div className={profile.information}>
            <div className={styles.title}>
              <h2 id="telegram-title">Telegram</h2>
              {tag}
            </div>
            <div aria-live="polite">{message}</div>
          </div>
          <div className={styles.actions}>{actions}</div>
        </div>
        {alert}
      </section>
      <section className={styles.panel} aria-labelledby="why-verify">
        <h2 id="why-verify">Why Identity Verification Matters</h2>
        <div className={styles.groups}>
          {benefits.map(([title, detail]) => <div key={title} className={styles.benefit}>
            <h3>{title}</h3>
            <p>{detail}</p>
          </div>)}
        </div>
      </section>
      <div className={styles.groups}>
        {groups.map(group => <section className={styles.panel} key={group.title}>
          <h2>{group.title}</h2>
          <ul>{group.methods.map(([key, label]) => <li key={key}>
            {label}
            {loading ? <LoadingSkeleton /> : methods?.[key] ?
              <RevampTag pill tone="green">Verified</RevampTag> : <span>Coming soon</span>}
          </li>)}</ul>
        </section>)}
      </div>
    </div>
  </main>;
}
