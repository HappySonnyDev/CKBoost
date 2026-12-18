import { ccc } from "@ckb-ccc/connector-react";
import { getIsolatedRuntime } from "@/lib/ckb/isolated-runtime.mjs";
import type { CampaignRewardDisplay } from "./campaign-rewards";
import { discoveryCampaignId } from "./discovery-cells";
import { REWARD_QA_PROFILE, REWARD_QA_PROTOCOL } from "./reward-qa-scope";

/** Resolve display metadata once, against the same fetched Protocol and
 * campaign cells used for the contributor page. No wallet or registry writes. */
export async function contributorRewardDisplay(
  protocolCell: ccc.Cell, campaignCell: ccc.Cell, accepted: readonly ccc.ScriptLike[],
): Promise<CampaignRewardDisplay | undefined> {
  const runtime = getIsolatedRuntime();
  if (runtime?.network !== "testnet" || runtime.profileHash !== REWARD_QA_PROFILE ||
      runtime.protocol.typeHash !== REWARD_QA_PROTOCOL ||
      protocolCell.cellOutput.type?.hash() !== REWARD_QA_PROTOCOL) return;
  const campaignCodeHash = runtime.current.testnet.ckboostCampaignType?.typeHash;
  if (!campaignCodeHash || !discoveryCampaignId(campaignCell, {
    campaignCodeHash: campaignCodeHash as ccc.Hex, protocolTypeHash: REWARD_QA_PROTOCOL,
  })) return;

  const display: CampaignRewardDisplay = {nativeSymbol: "tCKB"};
  if (!accepted.length) return display;
  const {QA_UDT_TYPE_SCRIPT, QA_UDT_METADATA, QA_UDT_TOKEN_TYPE_HASH} = await import("./qa-udt-setup");
  if (accepted.some(script => ccc.Script.from(script).eq(QA_UDT_TYPE_SCRIPT))) {
    display.token = {scriptHash: QA_UDT_TOKEN_TYPE_HASH, symbol: QA_UDT_METADATA.symbol, decimals: QA_UDT_METADATA.decimals};
  }
  return display;
}
