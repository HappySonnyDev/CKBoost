import {ccc} from "@ckb-ccc/connector-react";
import {registryCanonical} from "./admin-registry-model";
import {buildRewardSettlementPreview,type RewardSettlementPreview} from "./reward-settlement-model";
const PREFIX="CKBOOST_LEADERBOARD_FINAL_V1\n";
export function finalLeaderboardWitness(preview:RewardSettlementPreview):ccc.Hex{
 if(!preview.coverage.rankAllWallets)throw new Error("Public final standings require all ranked wallets.");
 return ccc.hexFrom(ccc.bytesFrom(PREFIX+registryCanonical(preview),"utf8"));
}
export function readFinalLeaderboardEvidence(tx:ccc.Transaction,evidenceHash:ccc.Hex):RewardSettlementPreview|null{
 const matching=tx.witnesses.slice(tx.inputs.length).map(w=>new TextDecoder().decode(ccc.bytesFrom(w))).filter(w=>w.startsWith(PREFIX));if(!matching.length)return null;
 if(matching.length!==1||matching[0].length>1_500_000)throw new Error("Ambiguous or oversized final standings.");
 const preview=JSON.parse(matching[0].slice(PREFIX.length)) as RewardSettlementPreview;
 if(!preview.coverage.rankAllWallets||ccc.hashCkb(ccc.bytesFrom(registryCanonical(preview),"utf8"))!==evidenceHash)throw new Error("The final standings do not match the published ledger commitment.");
 const rebuilt=buildRewardSettlementPreview({...preview,participants:preview.ranking});
 if(registryCanonical({...rebuilt,excluded:preview.excluded})!==registryCanonical(preview))throw new Error("Invalid final ranking or allocation.");return preview;
}
