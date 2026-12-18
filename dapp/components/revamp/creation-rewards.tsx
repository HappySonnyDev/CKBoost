"use client";

import type {CreationErrors, CreationModel, CreationQuest} from "@/lib/revamp/creation-model";
import {formatCreationReward, summarizeCreationRewards, type CreationRewardAsset, type CreationRewardRow} from "@/lib/revamp/creation-rewards";
import {RevampButton, RevampInput, RevampSelect} from "./ui";
import {CreationAsset, CreationField} from "./creation-quest-editor";
import styles from "./creation-workspace.module.css";
import rewards from "./creation-rewards.module.css";

type QuestRewardsProps = {
  quest: CreationQuest;
  index: number;
  assets: CreationRewardAsset[];
  errors: CreationErrors;
  disabled: boolean;
  onChange: (rows: CreationRewardRow[]) => void;
};

export function CreationQuestRewards({quest, index, assets, errors, disabled, onChange}: QuestRewardsProps) {
  const rows = quest.rewards ?? [];
  const available = assets.find(asset => !rows.some(row => row.asset === asset.id));
  const set = (id: number, patch: Partial<CreationRewardRow>) =>
    onChange(rows.map(row => row.id === id ? {...row, ...patch} : row));

  return <div className={rewards.fixed}>
    <div>
      <div className={rewards.heading}>
        <h3>Fixed token reward{rows.length > 1 ? "s" : ""}</h3>
        <span className={styles.caption}>(optional)</span>
      </div>
      <p className={rewards.description}>Contributors can claim this reward after approval. You can top up during approval.</p>
    </div>
    {rows.map((row, rowIndex) => {
      const key = `quest.${quest.id}.reward.${row.id}`;
      const label = `Quest ${index + 1} reward ${rowIndex + 1}`;
      const field = (name: string) => ({errorKey: `${key}.${name}`, error: errors[`${key}.${name}`]});
      return <div className={rewards.row} key={row.id}>
        <CreationField label="Reward asset" {...field("asset")}>
          <RevampSelect label={`${label} asset`} value={row.asset} disabled={disabled}
            options={assets.map(asset => ({
              value: asset.id, label: asset.symbol,
              disabled: rows.some(other => other.id !== row.id && other.asset === asset.id),
            }))}
            onValueChange={asset => set(row.id, {asset})}/>
        </CreationField>
        <CreationField label="Reward per approved submission" {...field("amount")}>
          <RevampInput aria-label={`${label} amount`} value={row.amount} inputMode="decimal" disabled={disabled}
            aria-invalid={Boolean(errors[`${key}.amount`])} onChange={event => set(row.id, {amount: event.target.value})}/>
        </CreationField>
        <CreationField label="Submissions to fund upfront" {...field("count")}>
          <RevampInput aria-label={`${label} upfront submissions`} value={row.count} inputMode="numeric" disabled={disabled}
            aria-invalid={Boolean(errors[`${key}.count`])} onChange={event => set(row.id, {count: event.target.value})}/>
        </CreationField>
        <RevampButton variant="secondary" size="icon" className={rewards.remove} aria-label={`Remove ${label.toLowerCase()}`}
          disabled={disabled} onClick={() => onChange(rows.filter(item => item.id !== row.id))}>
          <CreationAsset name="trash"/>
        </RevampButton>
      </div>;
    })}
    <button className={`${styles.textButton} ${rewards.add}`} type="button" disabled={disabled || !available || rows.length >= 9}
      onClick={() => {
        if (available) onChange([...rows, {
          id: Math.max(0, ...rows.map(row => row.id)) + 1, asset: available.id,
          amount: available.id === "ckb" ? "100" : "1", count: "1",
        }]);
      }}>
      <CreationAsset name="plus"/>Add token reward
    </button>
  </div>;
}

function displayAmount(units: bigint, asset: CreationRewardAsset) {
  return `${formatCreationReward(units, asset.decimals)} ${asset.symbol}`;
}

export function CreationFundingSummary({model, assets, review = false}: {
  model: CreationModel;
  assets: CreationRewardAsset[];
  review?: boolean;
}) {
  if (!model.quests.some(quest => quest.rewards?.length)) return null;
  const summary = summarizeCreationRewards(model.quests, assets);
  return <section className={rewards.funding} aria-label="Upfront funding">
    <h3>Upfront funding</h3>
    {summary.valid ? <>
      <p className={rewards.total}>
        {assets.filter(asset => summary.totals.has(asset.id))
          .map(asset => displayAmount(summary.totals.get(asset.id)!, asset)).join(" + ")}
      </p>
      {model.quests.map((quest, index) => {
        const rows = summary.rows.filter(row => row.quest === quest.id);
        if (!rows.length) return null;
        return <div className={rewards.breakdown} key={quest.id}>
          <p>Quest {index + 1}</p>
          {rows.map(row => <div className={rewards.line} key={row.row}>
            <small>{row.count.toString()} {row.count === 1n ? "reward" : "rewards"} × {displayAmount(row.amount, row.asset)}</small>
            <strong>{displayAmount(row.total, row.asset)}</strong>
          </div>)}
        </div>;
      })}
      {review && <p className={styles.caption}>Token-cell storage and the network fee are additional CKB costs shown by your wallet. Upfront submissions set the initial funding, not a participation limit.</p>}
    </> : <p className={styles.fieldError}>Complete the reward amounts to see upfront funding.</p>}
  </section>;
}
