import {parseRewardPreviewAmount,formatRewardPreviewAmount} from "./reward-creation";

export const previewCandidates = ["Fiber Builder","Jade Lin","Noah Park","Mina Chen","Alex Tan","Leah Wong","Sam Rivera"];
export const previewQuestTitles = ["Complete the Fiber multi-hop tutorial","Verify a payment receipt"];
export type PreviewAwardAsset = "ckb-testnet"|"ckb-mainnet"|"rusd";
export interface PreviewAward {points:string;asset:PreviewAwardAsset;amount:string;token:boolean;extra?:{asset:PreviewAwardAsset;amount:string}[]}
export interface PreviewQuestAwards {winners:string[];ranked:boolean;same:PreviewAward;placements:PreviewAward[]}
export const previewAssetOptions = [{value:"ckb-testnet",label:"CKB (Testnet)"},{value:"ckb-mainnet",label:"CKB (Mainnet)"},{value:"rusd",label:"RUSD"}];
export const previewAwardLabel = (asset:PreviewAwardAsset) => previewAssetOptions.find(option=>option.value===asset)!.label;
export const blankPreviewAward = ():PreviewAward => ({points:"400",asset:"ckb-testnet",amount:"150",token:true});
export function previewAwardTokens(award:PreviewAward){return [...(award.token?[{asset:award.asset,amount:award.amount}]:[]),...(award.extra??[])];}
// Keep awards attached to their positions when the organizer swaps winners.
export function initialPreviewAwards(selected = true): PreviewQuestAwards[] {
  return [0, 1].map((index) => ({
    winners: selected && index === 0 ? previewCandidates.slice(0, 2) : [],
    ranked: false,
    same: blankPreviewAward(),
    placements: [
      { points: "500", asset: "ckb-testnet", amount: "200", token: true },
      { points: "300", asset: "ckb-testnet", amount: "100", token: true },
      { points: "100", asset: "ckb-testnet", amount: "50", token: true },
    ],
  }));
}
export function exactPreviewBonus(raw:string,asset:PreviewAwardAsset):bigint {
  if (/^0+(\.0{1,8})?$/.test(raw)) return 0n;
  return parseRewardPreviewAmount(raw,asset==="rusd"?"rusd":"ckb");
}
export function previewAwardsTotal(quests:PreviewQuestAwards[]) {
  let points=0n; const assets=new Map<PreviewAwardAsset,bigint>(); const errors:string[]=[];
  quests.forEach((quest,index)=>quest.winners.forEach((name,rank)=>{
    const award=quest.ranked?quest.placements[rank]:quest.same;
    if(!award){errors.push(`Choose an award for ${name}.`);return;}
    if(!/^\d{1,10}$/.test(award.points)||BigInt(award.points)>0xffffffffn)errors.push(`Quest ${index+1}: enter valid bonus Points.`);
    else points+=BigInt(award.points);
    for(const token of previewAwardTokens(award))try{const amount=exactPreviewBonus(token.amount,token.asset),sum=(assets.get(token.asset)??0n)+amount;if(sum>(token.asset==="rusd"?(1n<<128n)-1n:(1n<<64n)-1n))throw new Error("Total exceeds asset limit.");assets.set(token.asset,sum);}catch(error){errors.push(`Quest ${index+1}: ${(error as Error).message}`);}
  }));
  return {points,assets,errors,valid:errors.length===0};
}
export function previewAwardText(award:PreviewAward) {
  return `${award.points||"0"} Points`+previewAwardTokens(award).map(token=>{let amount="—";try{amount=formatRewardPreviewAmount(exactPreviewBonus(token.amount,token.asset));}catch{/* Invalid draft. */}return ` + ${amount} ${previewAwardLabel(token.asset)}`;}).join("");
}
export function previewCsv(rows:string[][]):string {return rows.map(row=>row.map(value=>`"${/^[=+@\-\t\r]/.test(value)?"'":""}${value.replaceAll('"','""')}"`).join(",")).join("\r\n");}
