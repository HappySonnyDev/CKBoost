import { FigmaIcon } from "./figma-icon";
import type { CampaignReward } from "@/lib/revamp/campaign-rewards";
import styles from "./campaign-points-summary.module.css";

export function CampaignPointsSummary({ amount, assets }: { amount?: string; assets?: CampaignReward[] }) {
  if (assets?.length) return (
    <div className={`${styles.summary} ${styles.combined}`}>
      {amount && <div>
        <strong><FigmaIcon name="trophy" size={18} />{amount}</strong>
        <span>Total points</span>
      </div>}
      <div>
        {assets.map(asset => <strong key={asset.key}>
          <FigmaIcon name={asset.kind === "ckb" ? "ckb" : "udt"} size={18} />
          <span>{asset.amount} {asset.label}</span>
        </strong>)}
        <span>Reward per participant</span>
      </div>
    </div>
  );
  return (
    <div className={styles.summary}>
      <strong><FigmaIcon name="trophy" size={20} />{amount}</strong>
      <span>Total points</span>
    </div>
  );
}
