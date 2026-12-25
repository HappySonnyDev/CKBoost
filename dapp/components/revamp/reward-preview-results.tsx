"use client";
import { useState } from "react";
import { previewAwardTokens, previewQuestTitles, type PreviewQuestAwards } from "@/lib/revamp/reward-preview-model";
import { FigmaIcon } from "./figma-icon";
import { RewardPreviewAvatar } from "./reward-preview-ui";
import { RevampButton, RevampTag } from "./ui";
import styles from "./reward-workflow-preview.module.css";

type WinnerListProps = {
  awards: PreviewQuestAwards[];
  claimedBy?: string;
  addressOf: (name: string) => string;
  onView: (index: number, name: string) => void;
};

export function PreviewWinnerList({ awards, claimedBy, addressOf, onView }: WinnerListProps) {
  const [collapsed, setCollapsed] = useState<number[]>([]);
  return (
    <section className={styles.panel} aria-label="Winner list">
      <h2>Winner list</h2>
      <p className={styles.muted}>
        {awards.some((item) => item.winners.length) ? "Published Nov 20, 2026" : "No quest winners were selected."}
      </p>
      {awards.map((item, index) => {
        if (!item.winners.length) return null;
        const open = !collapsed.includes(index);
        const title = `Quest ${index + 1} · ${previewQuestTitles[index]}`;
        return (
          <section className={styles.winnerQuest} key={index}>
            <button
              className={styles.accordion}
              aria-expanded={open}
              onClick={() =>
                setCollapsed((previous) => (open ? [...previous, index] : previous.filter((i) => i !== index)))
              }
            >
              <span>
                <span aria-hidden>{open ? "▾" : "▸"}</span> {title}
              </span>
              <small>
                {item.winners.length} {item.winners.length === 1 ? "winner" : "winners"}
              </small>
            </button>
            {open && (
              <div className={styles.tableScroll}>
                <table aria-label={title} data-ranked={item.ranked}>
                  <thead>
                    <tr>
                      {item.ranked && <th>Rank</th>}
                      <th>Winner</th>
                      <th>Rewards bonus</th>
                      <th>Status</th>
                      <th aria-label="Submission" />
                    </tr>
                  </thead>
                  <tbody>
                    {item.winners.map((name, rank) => {
                      const award = item.ranked ? item.placements[rank] : item.same;
                      const tokens = previewAwardTokens(award);
                      const claimed = index === 0 && name === claimedBy;
                      const organizerOnly = tokens.every((token) => token.asset === "ckb-mainnet");
                      const crown = (
                        <img
                          src={`/assets/revamp/reward-crown-${
                            item.ranked ? ["gold", "silver", "bronze"][rank] : "violet"
                          }.svg`}
                          alt=""
                        />
                      );
                      return (
                        <tr key={name}>
                          {item.ranked && (
                            <td>
                              <span className={styles.placement}>
                                {crown}
                                {["1st", "2nd", "3rd"][rank]} place
                              </span>
                            </td>
                          )}
                          <td>
                            <span className={styles.placement}>
                              {!item.ranked && crown}
                              <span>
                                <strong>{name}</strong>
                                <small>{addressOf(name)}</small>
                              </span>
                            </span>
                          </td>
                          <td>
                            <span className={styles.rewardChip}>
                              <span>
                                <FigmaIcon name="trophy" size={18} />
                                {award.points} points
                              </span>
                              {tokens.map((token) => (
                                <span key={token.asset}>
                                  <FigmaIcon name={token.asset === "rusd" ? "udt" : "ckb"} size={18} />
                                  {token.amount}{" "}
                                  {token.asset === "rusd"
                                    ? "RUSD"
                                    : token.asset === "ckb-mainnet"
                                    ? "CKB (Mainnet)"
                                    : "CKB"}
                                </span>
                              ))}
                            </span>
                            {tokens.some((token) => token.asset === "ckb-mainnet") && (
                              <small>Mainnet CKB is paid by the organizer.</small>
                            )}
                          </td>
                          <td>
                            <RevampTag pill tone={claimed ? "green" : "violet"}>
                              {claimed ? (organizerOnly && tokens.length ? "Points claimed" : "Claimed") : organizerOnly ? "Points claimable" : "Claimable"}
                            </RevampTag>
                          </td>
                          <td>
                            <RevampButton variant="secondary" size="small" onClick={() => onView(index, name)}>
                              View submission
                            </RevampButton>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      })}
    </section>
  );
}

export function PreviewRankings({ viewer }: { viewer?: string }) {
  const rows = [
    { name: "Fiber Builder", address: "ckt1…9x4k", points: 250 },
    { name: "Jade Lin", address: "ckt1…6h2m", points: 150 },
    { name: "Sam Wu", address: "ckt1…7w5m", points: 100 },
  ];
  const position = rows.findIndex((row) => row.name === viewer);
  return (
    <section className={`${styles.panel} ${styles.rankings}`}>
      <h2>Campaign rankings</h2>
      <p className={styles.muted}>Ranked by total Points earned across all quests in this campaign.</p>
      {position >= 0 && (
        <div className={styles.previewStanding}>
          Your standing
          <strong>
            #{position + 1} · {rows[position].points} Points
          </strong>
        </div>
      )}
      <div className={styles.tableScroll}>
        <table aria-label="Campaign rankings">
          <thead>
            <tr>
              <th>Rank</th>
              <th>Participant</th>
              <th>Total Points</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ name, address, points }, index) => (
              <tr key={name} data-me={name === viewer || undefined}>
                <td>#{index + 1}</td>
                <td>
                  <span className={styles.person}>
                    <RewardPreviewAvatar name={name} />
                    <span>
                      <strong data-person-name title={name}>{name}</strong>
                      <small>{address}</small>
                    </span>
                    {name === viewer && <RevampTag pill>You</RevampTag>}
                  </span>
                </td>
                <td>{points}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
