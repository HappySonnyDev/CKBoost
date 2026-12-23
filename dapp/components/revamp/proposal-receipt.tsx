"use client";
import type {SocialState} from "@/scripts/qa-host/storage/social-schema.mjs";
import {TipCommentText} from "./tip-comment-editor";
import {useCopyValue} from "./copy-feedback";
import { ThemeIcon } from "./theme-icon";
import {useRef, useState, type ReactNode} from "react";
import * as Dialog from "@radix-ui/react-dialog";
import type {AdminTipHistory, AdminTipReward, AdminTipRow} from "@/lib/revamp/admin-tipping-model";
import {tipRewards} from "@/lib/revamp/admin-tipping-model";
import {formatRewardAmount} from "@/lib/revamp/admin-rewards-model";
import type {PublicContributor} from "@/lib/revamp/public-leaderboard-model";
import type {ProfileTipGrant} from "@/lib/revamp/profile-tip-grants";
import type {PersonalTipEvent} from "@/lib/revamp/personal-tip-transactions";
import type {usePublicTipping} from "@/lib/revamp/use-public-tipping";
import {shortWallet} from "./community-shared";
import {TipRewardAmounts} from "./public-tipping";
import {useRevampTheme} from "./theme";
import {RevampButton} from "./ui";
import common from "./public-community.module.css";
import styles from "./proposal-receipt.module.css";

type State = ReturnType<typeof usePublicTipping>;
type Activity =
  | {kind: "liked"; event: SocialState["likes"][number]}
  | {kind: "comment"; event: SocialState["comments"][number]}
  | {kind: "personal"; event: PersonalTipEvent}
  | {kind: "granted"; event: ProfileTipGrant}
  | {kind: "proposal"; event: AdminTipHistory};
const names = {
  liked: "Proposal liked",
  comment: "Comment added",
  created: "Proposal submitted",
  approved: "Approved and published",
  endorsed: "Proposal endorsed",
  granted: "Community tip paid out",
  rejected: "Proposal rejected",
  resubmitted: "Proposal resubmitted",
  personal: "Personal tip sent",
};
const kindOf = (item: Activity) => (item.kind === "proposal" ? item.event.kind : item.kind);
const shortId = (id: string) => (id.length > 18 ? id.slice(0, 6) + "…" + id.slice(-4) : id);
const keyOf = (item: Activity) => {
  if (item.kind === "liked") return "liked:" + item.event.actor + ":" + item.event.at;
  if (item.kind === "comment") return "comment:" + item.event.id;
  return item.event.transactionHash + ":" + kindOf(item);
};

function timestamp(at: number, view: "history" | "receipt") {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: view === "history" ? "UTC" : undefined,
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "longOffset",
  });
  const parts = format.formatToParts(at);
  const get = (kind: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === kind)?.value;
  const zone = get("timeZoneName")?.replace(/^GMT/, "UTC");
  return (
    get("month") +
    " " +
    get("day") +
    " · " +
    get("hour") +
    ":" +
    get("minute") +
    (view === "history" ? " UTC" : " (" + (zone === "UTC" ? "UTC+00:00" : zone) + ")")
  );
}

function amount(value: string | bigint, decimals: number) {
  return formatRewardAmount(value, decimals).replace(/^\d+/, (part) => BigInt(part).toLocaleString("en-US"));
}

export function personalAmount({memo}: PersonalTipEvent, assets: State["assets"]) {
  const asset = assets.find((a) => a.id === memo.assetId);
  return asset
    ? amount(memo.amount, asset.decimals) + " " + asset.symbol
    : memo.amount + " base units · " + shortWallet(memo.assetId);
}

function rewardLabel({asset, amount: value, precisionKnown}: AdminTipReward) {
  if (!precisionKnown) return value + " base units · " + asset.symbol;
  return (
    amount(value, asset.decimals) + " " + (asset.kind === "points" ? (value === 1n ? "point" : "points") : asset.symbol)
  );
}

export function ProposalRewards({rewards}: {rewards: readonly AdminTipReward[]}) {
  if (!rewards.length) return <>Reward details unavailable</>;
  return rewards.every((r) => r.precisionKnown) ? (
    <TipRewardAmounts rewards={rewards} />
  ) : (
    <>{rewards.map(rewardLabel).join(" · ")}</>
  );
}

function Badge({kind, large = false}: {kind: keyof typeof names; large?: boolean}) {
  const icon = kind === "granted" ? "approved" : kind;
  const edit = icon === "created" || icon === "resubmitted";
  const file = large ? "tip-receipt-" + icon : "tip-event-" + (icon === "endorsed" ? "endorsement" : icon);
  const size = large ? 40 : 18;
  return (
    <span aria-hidden="true" className={styles.badge} data-kind={kind}>
      {kind === "rejected" ? (
        large ? "×" : <span className={styles.reject} />
      ) : edit ? (
        <span className={styles.edit} />
      ) : (
        <img src={"/assets/revamp/" + file + ".svg"} width={size} height={size} alt="" />
      )}
    </span>
  );
}

function CopyValue({value, label}: {value: string; label: string}) {
  const {copied,copy}=useCopyValue(value);
  return (
    <button
      type="button"
      className={styles.copy}
      onClick={copy}
      title={value}
      aria-label={copied ? "Copied " + label : "Copy " + label}
    >
      {copied === false && <span role="alert">Copy unavailable. {value}</span>}
    </button>
  );
}

function Identity({
  hash,
  people,
  mode = "inline",
}: {
  hash: string | null;
  people: ReadonlyMap<string, PublicContributor>;
  mode?: "inline" | "party" | "approval";
}) {
  if (!hash) return <>Actor unavailable</>;
  const person = people.get(hash);
  const name = person?.name || "Anonymous";
  const value = person?.address || hash;
  const label = person?.address ? "wallet address" : "lock hash";
  const short = person?.address ? shortWallet(value) : "Lock " + shortWallet(hash);
  const copy = <CopyValue value={value} label={label} />;
  if (mode === "inline")
    return (
      <span className={styles.inline}>
        {name} ({short}) {copy}
      </span>
    );
  const address = (
    <span className={styles.address}>
      {short}
      {copy}
    </span>
  );
  if (mode === "approval")
    return (
      <>
        <strong>{name}</strong>
        {address}
      </>
    );
  return (
    <div className={styles.party}>
      <span className={styles.avatar} aria-hidden="true">
        {person?.name
          ?.trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((n) => Array.from(n)[0])
          .join("")
          .toUpperCase() || "?"}
      </span>
      <div>
        <span data-person-name title={name}>{name}</span>
        {address}
      </div>
    </div>
  );
}

function Summary({item, state}: {item: Activity; state: State}) {
  if (item.kind === "personal") return <strong>{personalAmount(item.event, state.assets)}</strong>;
  if (item.kind === "granted") return <strong>{item.event.rewards.map(rewardLabel).join(" · ")}</strong>;
  if (item.kind === "liked" || item.kind === "comment") return <>
    <span>{item.kind === "liked" ? "Liked by" : "Commented by"}</span>
    <Identity hash={item.event.actor} people={state.people} mode="approval" />
    {item.kind === "comment" && <blockquote className={styles.quote}><TipCommentText text={item.event.text} /></blockquote>}
  </>;
  const {kind, data, actorLockHash} = item.event;
  if (kind === "approved")
    return (
      <>
        <span>Approved by</span>
        <Identity hash={actorLockHash} people={state.people} mode="approval" />
      </>
    );
  if (kind === "endorsed") {
    // Publication is not an endorsement. Only the event's verified registry
    // can supply the historical target. Rules can change between votes.
    const votes = (data?.supporter_lock_hashes.length ?? 0) - 1;
    const required = item.event.requiredEndorsements;
    const known = required !== undefined && Number.isSafeInteger(required) && required >= 0;
    const progress = known && votes <= required
      ? `${votes} of ${required} endorsement${required === 1 ? "" : "s"}`
      : `${votes} endorsement${votes === 1 ? "" : "s"}${known ? ` · ${required} required` : ""}`;
    return (
      <>
        <strong>{votes > 0 ? progress : "Endorsement recorded"}</strong>
        <span className={styles.inline}>
          Endorsed by <Identity hash={actorLockHash} people={state.people} />
        </span>
      </>
    );
  }
  if (kind === "rejected")
    return (
      <>
        <span>Rejected by</span>
        <Identity hash={actorLockHash} people={state.people} mode="approval" />
      </>
    );
  return (
    <>
      <span>Requested reward</span>
      <div className={styles.rewards}>
        {data && state.scope ? (
          <ProposalRewards rewards={tipRewards(state.scope, data.rewards)} />
        ) : (
          "Reward details unavailable"
        )}
      </div>
    </>
  );
}

function Detail({label, children}: {label: string; children: ReactNode}) {
  return (
    <div className={styles.detail}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Receipt({item, state, row, close}: {item: Activity; state: State; row: AdminTipRow; close: () => void}) {
  const {portalContainer} = useRevampTheme();
  const invoker = useRef<HTMLElement | null>(null);
  const kind = kindOf(item),
    {at} = item.event;
  const transactionHash = "transactionHash" in item.event ? item.event.transactionHash : "";
  const proposal = item.kind === "proposal" ? item.event : null;
  const request = kind === "created" || kind === "resubmitted";
  const explorer =
    state.scope?.network === "mainnet" ? "https://explorer.nervos.org" : "https://pudge.explorer.nervos.org";
  const transactionLink = (children: ReactNode) => (
    <a
      href={explorer + "/transaction/" + transactionHash}
      target="_blank"
      rel="noopener noreferrer"
      title={transactionHash}
      aria-label="View transaction in explorer"
    >
      {children}
    </a>
  );
  const time = <time dateTime={new Date(at).toISOString()}>{timestamp(at, "receipt")}</time>;
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal container={portalContainer ?? undefined}>
        <Dialog.Overlay className={common.modalOverlay} />
        <Dialog.Content
          className={common.modal}
          onOpenAutoFocus={() => {
            invoker.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (invoker.current?.isConnected && document.activeElement === document.body)
              invoker.current.focus({preventScroll: true});
          }}
        >
          <div className={styles.confirmation}>
            <Badge kind={kind} large />
            <Dialog.Title>{kind === "personal" ? "Personal tip successfully added" : names[kind]}</Dialog.Title>
            <Dialog.Description className={styles.srOnly}>
              {item.kind === "personal"
                ? "Personal tip associated with proposal " + item.event.memo.proposalId
                : "Proposal " + row.id}
            </Dialog.Description>
            <div className={styles.highlight}>
              <Summary item={item} state={state} />
            </div>
          </div>
          <dl className={styles.details}>
            {(item.kind === "granted" || item.kind === "personal") && (
              <div className={styles.transfer}>
                <dt className={styles.srOnly}>From</dt>
                <dd>
                  {item.kind === "personal" ? (
                    <Identity hash={item.event.memo.sender} people={state.people} mode="party" />
                  ) : (
                    "Community tip pool"
                  )}
                </dd>
                <dt>
                  <span aria-hidden="true">→</span>
                  <span className={styles.srOnly}>To</span>
                </dt>
                <dd>
                  <Identity
                    hash={item.kind === "personal" ? item.event.memo.recipient : row.recipient.lockHash}
                    people={state.people}
                    mode="party"
                  />
                </dd>
              </div>
            )}
            {item.kind !== "personal" && (
              <Detail label="Proposal">
                {item.kind === "granted"
                  ? item.event.title
                  : item.kind === "proposal" ? item.event.data?.metadata.contribution_title || "Title unavailable" : row.title}
              </Detail>
            )}
            {request && (
              <>
                <Detail label="Proposal ID">
                  <span className={styles.identifier} title={row.id}>
                    {shortId(row.id)}
                  </span>
                  <CopyValue value={row.id} label="proposal ID" />
                </Detail>
                <Detail label="Requested by">
                  <Identity hash={proposal?.actorLockHash ?? null} people={state.people} />
                </Detail>
              </>
            )}
            {kind === "rejected" && proposal?.data?.status.startsWith("rejected:") && (
              <Detail label="Reason">{proposal.data.status.slice(9)}</Detail>
            )}
            {item.kind === "personal" && item.event.memo.message && (
              <Detail label="Message">{item.event.memo.message}</Detail>
            )}
            {(item.kind === "granted" || item.kind === "personal") && (
              <Detail label="Transaction ID">
                <span className={styles.identifier} title={transactionHash}>
                  {item.kind === "personal" ? shortId(transactionHash) : transactionLink(shortId(transactionHash))}
                </span>
                <CopyValue value={transactionHash} label="transaction ID" />
                {item.kind === "personal" &&
                  transactionLink(<ThemeIcon name="tip-receipt-external" size={14}/>)}
              </Detail>
            )}
            <Detail label="Timestamp">{item.kind === "proposal" ? transactionLink(time) : time}</Detail>
          </dl>
          <div className={styles.footer}>
            <Dialog.Close asChild>
              <RevampButton>Done</RevampButton>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function ProposalHistory({
  state,
  row,
  grant,
  tips,
  social,
}: {
  state: State;
  row: AdminTipRow;
  grant: ProfileTipGrant | null;
  tips: PersonalTipEvent[];
  social?: SocialState | null;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  // A grant's final approval and payment share one transaction. Show them as
  // separate events, sourcing payment amounts only from the verified output.
  const events: Activity[] = [
    ...(social?.likes ?? []).map(event => ({kind: "liked" as const, event})),
    ...(social?.comments ?? []).map(event => ({kind: "comment" as const, event})),
    ...(grant ? [{kind: "granted" as const, event: grant}] : []),
    ...tips.map((event) => ({kind: "personal" as const, event})),
    ...(state.history ?? []).filter((e) => e.kind !== "granted").map((event) => ({kind: "proposal" as const, event})),
  ];
  events.sort((a, b) => b.event.at - a.event.at);
  const revisions = new Map<string, number>();
  for (const item of events.slice().reverse()) {
    if (kindOf(item) === "resubmitted") revisions.set(keyOf(item), revisions.size + 2);
  }
  const current = events.find((item) => keyOf(item) === selected);
  const loading = state.historyLoading || state.personalLoading;
  return (
    <section className={styles.history} data-tab={social !== undefined || undefined}>
      <h2 className={social === undefined ? undefined : styles.srOnly}>Proposal history</h2>
      {loading && (
        <p className={common.note} role="status">
          Loading confirmed history…
        </p>
      )}
      {state.historyError && (
        <p className={common.error} role="alert">
          {state.historyError.message}{" "}
          <button type="button" onClick={() => void state.refresh()}>
            Retry history
          </button>
        </p>
      )}
      {state.personalError && (
        <p className={common.error} role="alert">
          Personal tip history unavailable.{" "}
          <button type="button" onClick={() => void state.refresh()}>
            Retry
          </button>
        </p>
      )}
      {events.map((item) => {
        const kind = kindOf(item);
        const revision = revisions.get(keyOf(item));
        const actor =
          item.kind === "proposal"
            ? item.event.actorLockHash
            : item.kind === "personal"
            ? item.event.memo.sender
            : item.kind === "granted" ? row.recipient.lockHash : item.event.actor;
        const person = actor && state.people.get(actor);
        const label =
          (person && (person.name || shortWallet(person.address))) ||
          (actor ? shortWallet(actor) : "Actor unavailable");
        return (
          <button
            type="button"
            className={styles.event}
            key={keyOf(item)}
            aria-haspopup="dialog"
            onClick={() => setSelected(keyOf(item))}
          >
            <Badge kind={kind} />
            <span>
              <strong>{names[kind]}</strong>
              <small>
                {item.kind === "granted"
                  ? item.event.rewards.map(rewardLabel).join(" · ") + " to "
                  : item.kind === "personal"
                  ? personalAmount(item.event, state.assets) + " from "
                  : ""}
                {label}
                {revision && ` · Revision ${revision}`}
              </small>
            </span>
            <time dateTime={new Date(item.event.at).toISOString()}>{timestamp(item.event.at, "history")}</time>
          </button>
        );
      })}
      {!loading && !events.length && !state.historyError && !state.personalError && row.status !== "granted" && (
        <p className={common.note}>No confirmed events yet.</p>
      )}
      {current && <Receipt item={current} state={state} row={row} close={() => setSelected(null)} />}
    </section>
  );
}
