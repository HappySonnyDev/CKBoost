import type {AssetListLike} from "ssri-ckboost/types";

/** Draft values only. Asset identity and precision are resolved again from the
 * current QA Protocol before any content upload or wallet operation. */
export interface CreationRewardRow {id:number;asset:string;amount:string;count:string}
export interface CreationRewardAsset {id:string;symbol:string;decimals:number;max:bigint}
export interface CreationRewardQuest {id:number;rewards?:CreationRewardRow[]}
export const CREATION_CKB:CreationRewardAsset={id:"ckb",symbol:"tCKB",decimals:8,max:(1n<<64n)-1n};
export const CREATION_TOKEN_MAX=(1n<<128n)-1n;
const SHANNONS_PER_CKB=100_000_000n;
// One untyped, empty-data output holds all native funding. Its lock uses the
// campaign script hash as args. Token outputs cover their own storage.
const MIN_NATIVE_UPFRONT_CKB=8n+33n+32n; // capacity + lock code hash and hash type + args
export function creationRewardUnits(text:string,asset:CreationRewardAsset):bigint {
  if(!Number.isInteger(asset.decimals)||asset.decimals<0||asset.decimals>18)throw Error("Unsupported asset precision.");
  const fraction=asset.decimals?`(?:\\.[0-9]{1,${asset.decimals}})?`:"";
  if(typeof text!=="string"||!new RegExp(`^(?:0|[1-9][0-9]{0,38})${fraction}$`).test(text))throw Error(`Enter a complete ${asset.symbol} amount with at most ${asset.decimals} decimal places.`);
  const [whole,tail=""]=text.split("."),units=BigInt(whole)*10n**BigInt(asset.decimals)+BigInt(tail.padEnd(asset.decimals,"0")||"0");
  if(units<=0n||units>asset.max)throw Error(`Enter a positive ${asset.symbol} amount within its supported range.`);
  return units;
}
export function formatCreationReward(units:bigint,decimals:number){
  const scale=10n**BigInt(decimals),whole=(units/scale).toString().replace(/\B(?=(\d{3})+(?!\d))/g,","),tail=decimals?(units%scale).toString().padStart(decimals,"0").replace(/0+$/,""):"";
  return whole+(tail?`.${tail}`:"");
}
export function summarizeCreationRewards(quests:CreationRewardQuest[],assets:CreationRewardAsset[]){
  const errors:Record<string,string>={},totals=new Map<string,bigint>();
  const rows:{quest:number;row:number;asset:CreationRewardAsset;amount:bigint;count:bigint;total:bigint}[]=[];
  for(const quest of quests){
    if(!Array.isArray(quest.rewards??[])||(quest.rewards?.length??0)>9){errors[`quest.${quest.id}.rewards`]="Use at most nine reward assets per quest.";continue;}
    const seen=new Set<string>(),ids=new Set<number>();
    for(const row of quest.rewards??[]){
      const key=`quest.${quest.id}.reward.${row.id}`,asset=assets.find(value=>value.id===row.asset);
      if(!Number.isSafeInteger(row.id)||row.id<1||ids.has(row.id)){errors[`${key}.asset`]="Reward rows need unique identifiers.";continue;}ids.add(row.id);
      if(!asset||seen.has(row.asset)){errors[`${key}.asset`]=asset?"Choose a different asset for each reward.":"This asset is unavailable in the current QA Protocol.";continue;}seen.add(row.asset);
      let amount:bigint;try{amount=creationRewardUnits(row.amount,asset);}catch(error){errors[`${key}.amount`]=(error as Error).message;continue;}
      if(typeof row.count!=="string"||!/^(?:0|[1-9][0-9]{0,9})$/.test(row.count)||BigInt(row.count)>0xffffffffn){errors[`${key}.count`]="Enter a whole number from 0 to 4,294,967,295.";continue;}
      const count=BigInt(row.count),total=amount*count,aggregate=(totals.get(asset.id)??0n)+total;
      if(total>asset.max||aggregate>asset.max){errors[`${key}.amount`]="The combined upfront funding exceeds the asset limit.";continue;}
      // A native reward output must itself be spendable by a QA OmniLock wallet.
      if(asset.id==="ckb"&&amount<63n*SHANNONS_PER_CKB){errors[`${key}.amount`]="Each native CKB reward needs at least 63 tCKB to create the recipient’s cell.";continue;}
      totals.set(asset.id,aggregate);rows.push({quest:quest.id,row:row.id,asset,amount,count,total});
    }
  }
  const nativeTotal=totals.get("ckb")??0n;
  if(nativeTotal>0n&&nativeTotal<MIN_NATIVE_UPFRONT_CKB*SHANNONS_PER_CKB){
    const funded=rows.find(row=>row.asset.id==="ckb"&&row.total>0n);
    if(funded)errors[`quest.${funded.quest}.reward.${funded.row}.count`]=`Fund at least ${MIN_NATIVE_UPFRONT_CKB} tCKB across all quests, or set upfront submissions to zero to fund later.`;
  }
  return {errors,valid:Object.keys(errors).length===0,totals,rows};
}
export function creationQuestRewardAssets(quest:number,summary:ReturnType<typeof summarizeCreationRewards>,scripts:ReadonlyMap<string,AssetListLike["udt_assets"][number]["udt_script"]>):AssetListLike[]{
  const selected=summary.rows.filter(row=>row.quest===quest);if(!selected.length)return [];
  return [{points_amount:0n,ckb_amount:selected.find(row=>row.asset.id==="ckb")?.amount??0n,nft_assets:[],udt_assets:selected.filter(row=>row.asset.id!=="ckb").map(row=>{
    const script=scripts.get(row.asset.id);if(!script)throw Error("The current reward token script is missing.");return {udt_script:script,amount:row.amount};
  })}];
}
