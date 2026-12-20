"use client";

import { useRef, useState, type RefObject } from "react";
import type { ccc } from "@ckb-ccc/connector-react";
import { campaignPointUnit } from "@/lib/revamp/campaign-labels";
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
import { OrganizerPayoutInfo } from "./reward-conclusion-dialog";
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
  const [index, focus] = useState(0);
  const [search, query] = useState("");
  const choice = choices[index],
    needle = search.trim().toLowerCase();
  const matches = quests[index].candidates.filter((c) =>
    [c.name, c.user, c.address].some((v) => v.toLowerCase().includes(needle))
  );
  function select(user: ccc.Hex, checked: boolean) {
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
    <div className={ui.winnerSelection}>
      <div className={styles.tabs}>
        {quests.map((q, i) => (
          <button
            key={q.id}
            aria-pressed={i === index}
            onClick={() => {
              focus(i);
              query("");
            }}
          >
            <strong>
              Quest {i + 1} · {q.title}
            </strong>
            <span>{choices[i].selected.length} selected</span>
          </button>
        ))}
      </div>
      <div className={styles.list} data-funded={quests[index].fundedByAsset ? true : undefined}>
        <div className={ui.search}>
          <RevampIcon name="search" />
          <RevampInput
            aria-label="Search contributors"
            placeholder="Search contributors"
            value={search}
            onChange={(e) => query(e.target.value)}
          />
          {search && (
            <button aria-label="Clear search" className={styles.clear} onClick={() => query("")}>
              <span aria-hidden />
            </button>
          )}
        </div>
        <p role="status">
          {matches.length} {matches.length === 1 ? "result" : "results"}
        </p>
        <div className={ui.candidates} data-candidates="">
          {matches.map((c) => (
            <label key={c.user}>
              <input
                type="checkbox"
                checked={choice.selected.includes(c.user)}
                onChange={(e) => select(c.user, e.target.checked)}
              />
              <strong>{c.name}</strong>
              <span title={c.address}>{short(c.address)}</span>
            </label>
          ))}
          {!matches.length && (
            <p>{needle ? "No contributors match this search." : "No approved contributors for this quest."}</p>
          )}
        </div>
      </div>
    </div>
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
      })),
      ...(ranked && !second && !value.extra ? [{ value: "none", label: "No token" }] : []),
    ];
    function patch(next: typeof token) {
      if (!second) set({ ...value, ...next });
      else if (next.asset !== "none") set({ ...value, extra: { asset: next.asset, amount: next.amount } });
    }
    function switchAsset(key: CampaignPrize["asset"]) {
      if (key === token.asset || used.includes(key)) return;
      if (budget && token.asset !== "none") drafts.current.set(draftKey(token.asset), token.amount);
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
            contentClassName={budget ? ui.selectLayer + " " + styles.assetMenu : ui.selectLayer}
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
            <span className={ui.trash} />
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
            <span className={ui.trash} />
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
          <th>{pointsOnly || mixed ? prefix + " total" : "Quest total"}</th>
          {visible.map((key) => (
            <th key={key} data-label={heading(key)}>{format(group.subtotal, key)}</th>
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
                                displayValue={q.candidates.find((c) => c.user === user)?.name}
                                options={item.selected.map((value) => {
                                  const c = q.candidates.find((v) => v.user === value)!;
                                  return { value, label: c.name + " · " + short(c.address) };
                                })}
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
