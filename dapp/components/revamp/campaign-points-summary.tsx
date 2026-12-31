import type { CampaignDataLike } from "ssri-ckboost/types";
import { buildCampaignRewards, type CampaignReward, type CampaignRewardDisplay } from "@/lib/revamp/campaign-rewards";
import { FigmaIcon } from "./figma-icon";
import styles from "./campaign-points-summary.module.css";

type SummaryProps = {
  amount?: string;
  assets?: CampaignReward[];
  pool?: CampaignDataLike["metadata"]["total_rewards"];
  display?: CampaignRewardDisplay;
};

function groupAmount(value: string) {
  const [whole, fraction] = value.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

export function CampaignPointsSummary({ amount, assets = [], pool, display }: SummaryProps) {
  // Quest amounts are per participant. Only campaign-level assets represent the fixed pool.
  const fixed = pool ? buildCampaignRewards({quests:[{points:0, rewards_on_completion:[pool]}]}, display) : [];
  const rewards = fixed.length ? fixed : assets;
  if (!amount && !rewards.length) return null;
  return (
    <div className={styles.summary}>
      {amount && <div>
        <strong><FigmaIcon name="trophy" size={18} />{groupAmount(amount)}</strong>
        <span>Total points</span>
      </div>}
      {rewards.length > 0 && <div>
        {rewards.map(asset => <strong key={asset.key}>
          <FigmaIcon name={asset.kind === "ckb" ? "ckb" : "udt"} size={18} />
          <span>{groupAmount(asset.amount)} {asset.label}</span>
        </strong>)}
        <span>{fixed.length ? "Fixed reward pool" : "Reward per participant"}</span>
      </div>}
    </div>
  );
}
