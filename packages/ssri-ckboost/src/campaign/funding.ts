import {ccc} from "@ckb-ccc/core";

/** UDT data is byte encoded; hex character offsets truncate large amounts. */
export function fundingUdtAmount(data:ccc.HexLike):bigint {
 const bytes=ccc.bytesFrom(data);
 if(bytes.length<16)throw new Error("Funding UDT data must contain a complete 16-byte amount.");
 return ccc.numFromBytes(bytes.slice(0,16));
}

/** Select enough native funding to leave either no change or a valid funding
 * cell. Stopping as soon as the reward is covered can leave unspendable dust. */
export function selectNativeRewardFunding(cells:readonly ccc.Cell[],required:bigint,minimumChange:bigint){
 if(required<=0n||minimumChange<=0n)throw new Error("Native reward funding requires positive amounts.");
 const selected:ccc.Cell[]=[],seen=new Set<string>();let total=0n;
 for(const cell of cells){
  const point=ccc.hexFrom(cell.outPoint.toBytes());if(seen.has(point))throw new Error("Native funding inputs must not be repeated.");seen.add(point);
  if(cell.cellOutput.type||cell.outputData!=="0x")throw new Error("Native reward funding must use plain funding cells.");
  selected.push(cell);total+=cell.cellOutput.capacity;
  const change=total-required;
  if(change===0n||change>=minimumChange)return {cells:selected,total,change};
 }
 if(total<required)throw new Error(`Insufficient CKB balance for rewards. Required: ${required}, available: ${total}`);
 throw new Error("Insufficient usable CKB funding: the remaining change is below the funding cell minimum. Top up before approving.");
}
