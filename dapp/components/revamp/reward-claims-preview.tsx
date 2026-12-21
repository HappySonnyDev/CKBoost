"use client";
import { ThemeIcon } from "./theme-icon";
import { useId, useState } from "react";
import { FigmaIcon } from "./figma-icon";
import { RewardPreviewModal } from "./reward-preview-ui";
import { RevampButton, RevampInput, RevampTag } from "./ui";
import profile from "./profile-workspace.module.css";
import styles from "./reward-workflow-preview.module.css";

type ClaimRow = { id: string; title: string; source: string; points: string; token: string };

// Only the development preview remembers simulated claims, scoped to this tab and example.
export function usePreviewClaims(screen: string) {
  const initial = screen === "profile-claimed" ? ["quest", "winner"] : screen === "claim-complete" ? ["winner"] : [];
  const cache = "ckboost:ui-preview:claims:v1:" + screen;
  const enabled = typeof window !== "undefined" && window.location.pathname === "/revamp/rewards/preview";
  const [claimed, setClaimed] = useState<string[]>(() => {
    if (!enabled) return initial;
    try {
      const saved: unknown = JSON.parse(sessionStorage.getItem(cache) ?? "null");
      if (Array.isArray(saved))
        return [...new Set([...initial, ...saved.filter((id) => id === "quest" || id === "winner")])];
    } catch {
      /* Blocked storage or obsolete preview state. */
    }
    return initial;
  });
  function save(ids: string[]) {
    setClaimed(ids);
    if (!enabled) return;
    try {
      if (ids.length === initial.length) sessionStorage.removeItem(cache);
      else sessionStorage.setItem(cache, JSON.stringify(ids));
    } catch {
      /* The preview can still run entirely in memory. */
    }
  }
  return {
    claimed,
    added: claimed.filter((id) => !initial.includes(id)),
    claim: (ids: string[]) => save([...new Set([...claimed, ...ids])]),
    reset: () => save(initial),
  };
}

const identifiers = [
  [
    "Wallet address",
    "ckt1qrfrwcdnvssswdwpn3s9v8fp87emat306ctjwsm3nmlkjg8qyza2cqgqq9zuyhnp0wmjejcpznmn7srdduvxa5r4xgr7wmxq",
  ],
  ["User type ID", "0x8d129ef3b64a7520c1d8e7f695a43b2c0e619f8d75c2a690b13e4d5f6728a91f"],
];

export function PreviewProfileIdentity({
  name,
  points,
  onRename,
}: {
  name: string;
  points: string;
  onRename: (name: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setMessage(label + " copied.");
    } catch {
      setMessage("Copy unavailable. Select the full value below.");
    }
  }
  return (
    <>
      <div className={profile.portrait}>
        <div className={profile.cover} aria-hidden="true">
          <img src="/assets/revamp/profile-cover.svg" width="1512" height="112" alt="" />
        </div>
        <span className={profile.avatar} aria-hidden>
          {name
            .split(/\s+/)
            .slice(0, 2)
            .map((part) => Array.from(part)[0])
            .join("")}
        </span>
      </div>
      <div className={profile.identity}>
        <div className={profile.nameRow}>
          <h2>{name}</h2>
          <button className={styles.profileEdit} aria-label="Edit preview display name" onClick={() => setDraft(name)}>
            <span aria-hidden="true" className={`${profile.icon} ${profile.edit}`} />
          </button>
        </div>
        <p className={profile.lastActive}>Last active · Nov 18, 2026, 09:18 (UTC+08:00)</p>
        <RevampTag pill tone="blue">
          Telegram
        </RevampTag>
        <p className={profile.role}>Member</p>
      </div>
      <div className={profile.totals}>
        <div className={profile.totalPoints}>
          <p>Total points</p>
          <strong>{points}</strong>
        </div>
        <dl className={profile.counts}>
          {[
            ["Participated", 3],
            ["Created", 0],
            ["Quests", 6],
          ].map(([label, count]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{count}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className={profile.identifiers}>
        {identifiers.map(([label, value]) => (
          <div key={label}>
            <div className={profile.identifierLabel}>
              {label}
              <button aria-label={"Copy " + label.toLowerCase()} onClick={() => void copy(label, value)}>
                <span aria-hidden="true" className={`${profile.icon} ${profile.copy}`} />
              </button>
            </div>
            <code>{value}</code>
          </div>
        ))}
        {message && <small role="status">{message}</small>}
      </div>
      {draft !== null && (
        <RewardPreviewModal
          title="Edit display name"
          description="This change applies only to this preview."
          onClose={() => setDraft(null)}
        >
          <RevampInput aria-label="Display name" value={draft} onChange={(event) => setDraft(event.target.value)} />
          <div className={styles.modalActions}>
            <RevampButton variant="secondary" onClick={() => setDraft(null)}>
              Cancel
            </RevampButton>
            <RevampButton
              disabled={!draft.trim()}
              onClick={() => {
                onRename(draft.trim());
                setDraft(null);
              }}
            >
              Save preview
            </RevampButton>
          </div>
        </RewardPreviewModal>
      )}
    </>
  );
}

type PanelsProps = {
  rows: ClaimRow[];
  mainnet: boolean;
  claimed: string[];
  onClaim: (ids: string[]) => void;
  onResults: () => void;
  onRecord: () => void;
};

function RewardInfo({ mainnet }: { mainnet: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span
      className={styles.rewardInfo}
      onKeyDown={(event) => {
        if (event.key === "Escape") setOpen(false);
      }}
    >
      <button
        type="button"
        aria-label="About reward assets"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
        onBlur={() => setOpen(false)}
      >
        <ThemeIcon name="leaderboard-info" size={16}/>
      </button>
      {open && (
        <span id={id} role="tooltip">
          {mainnet
            ? "Only points can be claimed here. The organizer pays Mainnet CKB separately."
            : "Claim eligible points and Testnet CKB. Mainnet prizes are paid separately by the organizer."}
        </span>
      )}
    </span>
  );
}

export function PreviewRewardPanels({ rows, claimed, mainnet, onClaim, onResults, onRecord }: PanelsProps) {
  const available = rows.filter((row) => !claimed.includes(row.id));
  const history = rows.filter((row) => claimed.includes(row.id));
  return (
    <>
      <section className={styles.panel} aria-label="Available to claim">
        <div className={styles.between}>
          <h2 tabIndex={-1} data-claim-focus>
            Available to claim{" "}
            <span className={styles.mobileInfo}>
              <RewardInfo mainnet={mainnet} />
            </span>
          </h2>
          {available.length > 0 && (
            <RevampButton size="small" onClick={() => onClaim(available.map((row) => row.id))}>
              Claim all
            </RevampButton>
          )}
        </div>
        {mainnet && (
          <p className={styles.info}>
            Points are claimable in CKBoost. Mainnet CKB prizes are paid separately by the organizer.
          </p>
        )}
        {available.length ? (
          <div className={styles.tableScroll}>
            <table aria-label="Available rewards">
              <thead>
                <tr>
                  <th>Source</th>
                  <th>
                    Rewards <RewardInfo mainnet={mainnet} />
                  </th>
                  <th aria-label="Claim action" />
                </tr>
              </thead>
              <tbody>
                {available.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <button className={styles.link} onClick={onResults}>
                        {row.title}
                      </button>
                      <small>{row.source}</small>
                    </td>
                    <td>
                      <span className={styles.rewardChip}>
                        <span>
                          <FigmaIcon name="trophy" size={18} />
                          {row.points} points
                        </span>
                        <span>
                          <FigmaIcon name="ckb" size={18} />
                          {row.token}
                          {mainnet ? " (Mainnet)" : ""}
                        </span>
                      </span>
                    </td>
                    <td>
                      <button className={styles.link} onClick={() => onClaim([row.id])}>
                        {mainnet ? "Claim points" : "Claim"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className={styles.muted}>You’re caught up with your quest and winner rewards.</p>
        )}
      </section>
      <section className={styles.panel} aria-label="Reward history">
        <div>
          <h2>
            Reward history{" "}
            <span className={styles.mobileInfo}>
              <RewardInfo mainnet={mainnet} />
            </span>
          </h2>
          <p className={styles.muted}>Past rewards and their transaction records.</p>
        </div>
        <div className={styles.tableScroll}>
          <table aria-label="Reward history">
            <thead>
              <tr>
                <th>Source</th>
                <th>
                  Rewards <RewardInfo mainnet={mainnet} />
                </th>
                <th>Transaction ID</th>
              </tr>
            </thead>
            <tbody>
              {history.map((row) => (
                <tr key={row.id}>
                  <td>
                    <button className={styles.link} onClick={onResults}>
                      {row.title}
                    </button>
                    <small>Local UI claim · {row.source}</small>
                  </td>
                  <td>
                    {row.points} Points{!mainnet ? ` + ${row.token} (Testnet)` : ""}
                  </td>
                  <td>
                    <span className={styles.muted}>Local preview record</span>
                  </td>
                </tr>
              ))}
              <tr>
                <td>
                  Build your first CKB script<small>Nov 17, 2026 · Quest reward</small>
                </td>
                <td>400 Points</td>
                <td>
                  <button className={styles.link} onClick={onRecord}>
                    0xdb1093…60a9fc
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
