"use client";

import { FigmaIcon } from "./figma-icon";
import { useRef, useState, type RefObject } from "react";
import type { ccc } from "@ckb-ccc/connector-react";
import { campaignPointUnit } from "@/lib/revamp/campaign-labels";
import { WORKFLOW_LIMITS } from "@/lib/revamp/reward-workflow-codec";
import {
  assignPlace,
  displayPrize,
  newPrize,
  type AwardUnits,
  type CampaignAsset,
  type CampaignQuest,
  type CampaignSummary,
  type CampaignWinners,
  type CampaignPrize,
} from "@/lib/revamp/campaign-conclusion";
import { WinnerSelection } from "./winner-selection";
import { assetMenuPlacement, OrganizerPayoutInfo, organizerPayoutHint } from "./reward-conclusion-dialog";
import { RevampButton, RevampIcon, RevampInput, RevampSelect } from "./ui";
import ui from "./reward-workflow-preview.module.css";
import styles from "./reward-conclusion.module.css";

type Common = {
  quests: CampaignQuest[];
  choices: CampaignWinners[];
  asset: CampaignAsset;
  update: (index: number, value: CampaignWinners) => void;
};
const count = (n: number) => (n === 0 ? "No winners" : n === 1 ? "1 winner" : n + " winners");
const place = ["1st place", "2nd place", "3rd place"];
const labels = { points: "Points", native: "CKB (Testnet)", mainnet: "CKB (Mainnet)", token: "QAUDT" };
const columns = ["points", "native", "mainnet", "token"] as const;
const fundedColumns = ["points", "native", "token"] as const;
const mixedColumns = [...fundedColumns, "mainnet"] as const;
type Budget = NonNullable<CampaignQuest["fundedByAsset"]>;
type Token = NonNullable<CampaignPrize["extra"]>;
type Drafts = RefObject<Map<string, string>>;
const tokenOrder = ["native", "token", "mainnet"] as const;
const menuOrder = ["native", "mainnet", "token"] as const;

function firstAsset(budget: Budget | undefined, asset: CampaignAsset): CampaignAsset {
  if (!budget) return asset;
  return budget.native > 0n ? "native" : budget.token > 0n ? "token" : "points";
}

function budgetLabel(budget: Budget) {
  return fundedColumns.filter((key) => budget[key] > 0n).map((key) =>
    displayPrize(budget[key], key === "native" ? 8 : 0) + " " +
    (key === "points" ? campaignPointUnit(budget.points) : labels[key])
  ).join(" · ") || "No funded bonuses";
}
const format = (row: AwardUnits, key: keyof AwardUnits) =>
  displayPrize(row[key], key === "points" || key === "token" ? 0 : 8);
const short = (address: string) => address.slice(0, 6) + "…" + address.slice(-6);

export function WinnerPicker({ quests, choices, asset, update }: Common) {
  // A contributor winning two different quests consumes two award slots.
  const atLimit = choices.reduce((sum, item) => sum + item.selected.length, 0) >= WORKFLOW_LIMITS.awards;
  function select(index: number, user: ccc.Hex, checked: boolean) {
    if (checked && atLimit) return;
    const choice = choices[index];
    const selected = checked ? [...choice.selected, user] : choice.selected.filter((v) => v !== user);
    // Amounts belong to places, so only discard the last slot when removing someone.
    const preferred = firstAsset(quests[index].fundedByAsset, asset);
    const placements = checked ? [...choice.placements, newPrize(preferred)] : choice.placements.slice(0, -1);
    const untouched = !choice.same.amount && !choice.same.extra && choice.same.points === "0" &&
      choice.same.mainnetAmount === undefined && choice.same.asset === newPrize(asset).asset;
    const same = checked && !choice.selected.length && preferred !== asset && untouched
      ? newPrize(preferred)
      : choice.same;
    update(index, { ...choice, same, selected, placements, ranked: choice.ranked && selected.length <= 3 });
  }
  return (
    <WinnerSelection
      quests={quests}
      selections={choices.map((choice) => choice.selected)}
      limit={atLimit ? WORKFLOW_LIMITS.awards : undefined}
      onSelect={select}
    />
  );
}

function AwardFields({
  asset,
  budget,
  allowMainnetDeclaration = true,
  drafts,
  value,
  set,
  prefix,
  ranked,
}: {
  asset: CampaignAsset;
  budget?: Budget;
  allowMainnetDeclaration?: boolean;
  drafts: Drafts;
  value: CampaignPrize;
  set: (p: CampaignPrize) => void;
  prefix: string;
  ranked: boolean;
}) {
  const tokensEnabled = !!budget || asset !== "points";
  const used = [value.asset, value.extra?.asset, value.mainnetAmount === undefined ? undefined : "mainnet"];
  const available = (key: Token["asset"]) =>
    key === "mainnet" ? allowMainnetDeclaration : (budget ? budget[key] > 0n : key === asset);
  const next = tokenOrder.find((key) => available(key) && !used.includes(key));
  const draftKey = (key: CampaignPrize["asset"]) => prefix + ":" + key;
  function addToken(key: Token["asset"]) {
    const token = { asset: key, amount: drafts.current.get(draftKey(key)) ?? "" };
    if (value.asset === "none") return set({ ...value, ...token });
    if (!value.extra) return set({ ...value, extra: token });
    // Both pool assets must keep their own slots. The third amount is a declaration only.
    const rows = [{ asset: value.asset, amount: value.amount }, value.extra, token];
    const [primary, extra] = rows.filter((row) => row.asset !== "mainnet");
    const declaration = rows.find((row) => row.asset === "mainnet");
    if (budget && primary && extra && declaration)
      set({ points: value.points, ...primary, extra, mainnetAmount: declaration.amount });
  }
  function tokenRow(token: Pick<CampaignPrize, "asset" | "amount">, second = false) {
    const name = prefix + (second ? " second" : "");
    const options = [
      ...(budget ? menuOrder : tokenOrder).filter(available).map((key) => ({
        value: key, label: labels[key], disabled: key !== token.asset && used.includes(key),
        description: key === "mainnet" ? organizerPayoutHint : undefined,
      })),
      ...(ranked && !second && !value.extra ? [{ value: "none", label: "No token" }] : []),
    ];
    function patch(next: typeof token) {
      if (!second) set({ ...value, ...next });
      else if (next.asset !== "none") set({ ...value, extra: { asset: next.asset, amount: next.amount } });
    }
    function switchAsset(key: CampaignPrize["asset"]) {
      if (key === token.asset || used.includes(key)) return;
      if (token.asset !== "none") drafts.current.set(draftKey(token.asset), token.amount);
      patch({ asset: key, amount: drafts.current.get(draftKey(key)) ?? "" });
    }
    function remove() {
      drafts.current.delete(draftKey(token.asset));
      const keep = second ? value : value.extra ?? { asset: "none" as const, amount: "" };
      set({
        points: value.points, asset: keep.asset, amount: keep.amount,
        ...(value.mainnetAmount !== undefined && { extra: { asset: "mainnet" as const, amount: value.mainnetAmount } }),
      });
    }
    return (
      <div className={styles.tokens} data-extra={second || undefined}>
        <div className={styles.field}>
          <span>Reward asset {token.asset === "mainnet" && <OrganizerPayoutInfo />}</span>
          <RevampSelect
            contentClassName={ui.selectLayer + " " + styles.assetMenu}
            placement={assetMenuPlacement}
            label={name + " reward asset"}
            value={token.asset}
            options={options}
            onValueChange={(next) => switchAsset(next as CampaignPrize["asset"])}
          />
        </div>
        <label className={styles.field}>
          Amount
          <RevampInput
            disabled={token.asset === "none"}
            inputMode={token.asset === "token" ? "numeric" : "decimal"}
            aria-label={name + " amount"}
            value={token.amount}
            onChange={(e) => patch({ ...token, amount: e.target.value })}
          />
        </label>
        {(!ranked || second) && (
          <RevampButton
            size="icon"
            variant="secondary"
            className={ui.danger}
            aria-label={name + " remove token"}
            onClick={remove}
          >
            <FigmaIcon name="trash" size={18}/>
          </RevampButton>
        )}
      </div>
    );
  }
  return (
    <>
      <label className={styles.field}>
        Bonus Points
        <RevampInput
          inputMode="numeric"
          aria-label={prefix + " bonus points"}
          value={value.points}
          onChange={(e) => set({ ...value, points: e.target.value })}
        />
      </label>
      {!tokensEnabled && value.asset === "none" && (
        <RevampButton
          variant="secondary"
          size="small"
          className={styles.add}
          aria-label={prefix + " add organizer-paid CKB"}
          onClick={() => set({ ...value, asset: "mainnet", amount: "" })}
        >
          + Add organizer-paid CKB
        </RevampButton>
      )}
      {tokensEnabled && (value.asset !== "none" || ranked) && tokenRow(value)}
      {tokensEnabled && value.extra && tokenRow(value.extra, true)}
      {((!tokensEnabled && value.asset === "mainnet") || value.mainnetAmount !== undefined) && (
        <div className={styles.external}>
          <div className={styles.field}>
            <span>CKB (Mainnet) <OrganizerPayoutInfo /></span>
            <RevampInput
              aria-label={prefix + " organizer-paid CKB"}
              inputMode="decimal"
              value={tokensEnabled ? value.mainnetAmount : value.amount}
              onChange={(e) => set(tokensEnabled
                ? { ...value, mainnetAmount: e.target.value } : { ...value, amount: e.target.value })}
            />
          </div>
          <RevampButton
            size="icon"
            variant="secondary"
            aria-label={prefix + " remove organizer-paid CKB"}
            className={ui.danger}
            onClick={() => {
              drafts.current.delete(draftKey("mainnet"));
              set(tokensEnabled ? { ...value, mainnetAmount: undefined } : { points: value.points, asset: "none", amount: "" });
            }}
          >
            <FigmaIcon name="trash" size={18}/>
          </RevampButton>
        </div>
      )}
      {tokensEnabled && next && (!ranked || (budget && value.asset !== "none")) && (
        <RevampButton
          size="small"
          variant="secondary"
          className={styles.add}
          aria-label={budget ? prefix + (next === "mainnet" ? " add organizer-paid CKB" : " add token award") : undefined}
          onClick={() => addToken(next)}
        >
          {budget && next === "mainnet" ? "+ Add organizer-paid CKB" : "+ Add token award"}
        </RevampButton>
      )}
    </>
  );
}

function AwardSummary({ group, pointsOnly, prefix }: {
  group: CampaignSummary["groups"][number];
  pointsOnly: boolean;
  prefix: string;
}) {
  const mixed = !!group.quest.fundedByAsset;
  const visible = (mixed ? mixedColumns : columns).filter((key) => group.subtotal[key] > 0n);
  const heading = (key: keyof AwardUnits) =>
    key === "points" ? "Bonus points" : mixed && key === "native" ? "Testnet CKB" : labels[key];
  return (
    <table
      className={styles.review}
      data-points={pointsOnly || undefined}
      data-mixed={mixed || undefined}
      data-split={(pointsOnly || mixed) && visible.length === 2 || undefined}
      data-dense={mixed && visible.length > 2 || undefined}
    >
      <thead>
        <tr>
          <th>Winner</th>
          {visible.map((key) => (
            <th key={key}>
              {heading(key)} {key === "mainnet" && <OrganizerPayoutInfo />}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {group.rows.map((w) => (
          <tr key={w.candidate.user}>
            <td title={w.candidate.address}>
              {w.rank > 0 && w.rank + ". "}
              {w.candidate.name}
              {((!pointsOnly && !mixed) || group.rows.some((other) =>
                other.candidate.user !== w.candidate.user && other.candidate.name === w.candidate.name
              )) && <small>{short(w.candidate.address)}</small>}
            </td>
            {visible.map((key) => (
              <td key={key} data-label={heading(key)}>{format(w.amounts, key)}</td>
            ))}
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">{pointsOnly || mixed ? prefix + " total" : "Quest total"}</th>
          {visible.map((key) => (
            <td key={key} data-label={heading(key)}>{format(group.subtotal, key)}</td>
          ))}
        </tr>
      </tfoot>
    </table>
  );
}

export function AwardEditor({
  quests,
  choices,
  asset,
  update,
  summary,
  review,
}: Common & {
  summary: CampaignSummary | null;
  review: boolean;
}) {
  // Keep inactive edits out of the awards passed to review, scoped to this editor session.
  const drafts = useRef(new Map<string, string>());
  const mixed = quests.length > 0 && quests.every((q) => !!q.fundedByAsset);
  const pointsOnly = !mixed && asset === "points";
  const [expanded, toggle] = useState([
    Math.max(
      0,
      choices.findIndex((c) => c.selected.length)
    ),
  ]);
  return (
    <div className={ui.awardColumns} data-points={pointsOnly || undefined} data-mixed={mixed || undefined}>
      <div className={ui.awardQuests}>
        {quests.map((q, i) => {
          const item = choices[i],
            prefix = "Quest " + (i + 1),
            open = expanded.includes(i);
          const set = (patch: Partial<CampaignWinners>) => update(i, { ...item, ...patch });
          const rankedWinners = item.ranked
            ? item.selected.map(user => q.candidates.find(c => c.user === user)!)
            : [];
          const winnerOptions = rankedWinners.map(c => ({
            value: c.user,
            label: c.name + " · " + short(c.address),
          }));
          return (
            <section className={ui.awardQuest} key={q.id}>
              <button
                className={ui.accordion}
                aria-expanded={open}
                onClick={() => toggle(open ? expanded.filter((k) => k !== i) : [...expanded, i])}
              >
                <strong>
                  <RevampIcon name="caret-down" />
                  {prefix} · {q.title}
                </strong>
                <small>{count(item.selected.length)}</small>
              </button>
              {open && (
                <div className={ui.awardBody}>
                  {(pointsOnly || mixed) && item.selected.length > 0 && !review && (
                    <p>Available for this quest · {q.fundedByAsset
                      ? budgetLabel(q.fundedByAsset) : displayPrize(q.funded, 0) + " " + campaignPointUnit(q.funded)}</p>
                  )}
                  {!item.selected.length ? (
                    <p>No winners selected for this quest. No bonus rewards will be assigned.</p>
                  ) : review && summary ? (
                    <AwardSummary group={summary.groups[i]} prefix={prefix} pointsOnly={pointsOnly} />
                  ) : (
                    <>
                      <div className={ui.radioGroup}>
                        <label>
                          <input
                            type="radio"
                            name={"ranking-" + i}
                            checked={!item.ranked}
                            onChange={() => set({ ranked: false })}
                          />
                          Same award for all winners
                        </label>
                        <label>
                          <input
                            type="radio"
                            name={"ranking-" + i}
                            checked={item.ranked}
                            disabled={item.selected.length > 3}
                            onChange={() => set({ ranked: true })}
                          />
                          Awards by placement
                        </label>
                      </div>
                      {item.selected.length > 3 && <p>Placements are available for up to 3 winners.</p>}
                      {item.ranked ? (
                        item.selected.map((user, j) => (
                          <div key={j} className={styles.placement}>
                            <div className={styles.field}>
                              <strong>{place[j]}</strong>
                              <RevampSelect
                                contentClassName={ui.selectLayer + " " + styles.names}
                                label={prefix + " " + place[j]}
                                value={user}
                                displayValue={rankedWinners.some(c => c.user !== user && c.name === rankedWinners[j].name)
                                  ? undefined : rankedWinners[j].name}
                                options={winnerOptions}
                                onValueChange={(next) => update(i, assignPlace(item, j, next as ccc.Hex))}
                              />
                            </div>
                            <AwardFields
                              asset={asset}
                              budget={mixed ? q.fundedByAsset : undefined}
                              allowMainnetDeclaration={q.allowMainnetDeclaration}
                              drafts={drafts}
                              value={item.placements[j]}
                              ranked
                              prefix={prefix + " " + place[j]}
                              set={(award) => set({ placements: item.placements.map((w, k) => (k === j ? award : w)) })}
                            />
                          </div>
                        ))
                      ) : (
                        <AwardFields
                          asset={asset}
                          budget={mixed ? q.fundedByAsset : undefined}
                          allowMainnetDeclaration={q.allowMainnetDeclaration}
                          drafts={drafts}
                          value={item.same}
                          ranked={false}
                          prefix={prefix}
                          set={(same) => set({ same })}
                        />
                      )}
                    </>
                  )}
                </div>
              )}
            </section>
          );
        })}
      </div>
      <aside className={ui.awardTotal}>
        <h3>Total quest reward bonus</h3>
        {summary &&
          (mixed ? mixedColumns : columns)
            .filter((key) => summary.total[key] > 0n)
            .map((key) => (
              <strong key={key}>
                {format(summary.total, key)} {key === "points" ? campaignPointUnit(summary.total.points) : labels[key]}
              </strong>
            ))}
        {summary && summary.total.mainnet > 0n && (
          <p>Mainnet CKB is paid separately by the organizer. Only the declaration is saved on Testnet.</p>
        )}
        {!mixed && asset !== "points" && summary && summary.total.points > 0n && (
          <p role="alert">This pool cannot publish bonus Points. Remove them to publish supported awards.</p>
        )}
      </aside>
    </div>
  );
}
