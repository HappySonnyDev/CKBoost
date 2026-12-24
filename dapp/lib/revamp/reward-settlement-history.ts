import {getLeaderboardClaimPin,leaderboardClaimRecipient,verifyLeaderboardClaimCode} from "./leaderboard-claims";
import {findRewardPool} from "./reward-period-pools";
import {publishedPeriodRanking} from "./reward-period-settlements";
import {ccc} from "@ckb-ccc/connector-react";
import {CampaignData,ConnectedTypeID,ProtocolData,UserData} from "ssri-ckboost/types";
import {decodeClaimablePoolData,encodeClaimablePoolData} from "ckb-claimable-pool-lock";
import {decodeAdminRegistry,registryHash,registryCanonical,registryUint} from "./admin-registry-model";
import {profileTimestamp,withProfileDeadline,type ProfileReadScope} from "./profile-model";
import {rewardSettlementConfigDigest,rewardSettlementPeriodKey,validateSettlementPeriod,type RewardSettlementSnapshot,type RewardSettlementAnchor} from "./reward-settlement-model";

/** A reviewed runtime dependency pin, not a lock code prefix. Its complete
 * live code Cell and canonical parent are checked before parsing any pool. */
export interface RewardSettlementClaimablePoolIdentity {
  codeHash:ccc.Hex;codeOutPoint:ccc.OutPointLike;codeDataHash:ccc.Hex;codeBytes:number;
}
export interface RewardSettlementReadOptions {
  scope:ProfileReadScope;registryCell:ccc.Cell;periodId:string;rankAllWallets?:boolean;confirmationTarget?:number;ledgerType?:ccc.ScriptLike;
  /** Required for pool payloads. Omitting it fails instead of dropping them. */
  claimablePool?:RewardSettlementClaimablePoolIdentity | RewardSettlementClaimablePoolIdentity[];
  /** Revalidation preserves reviewed metadata but re-proves canonicality,
   * confirmation depth and every current eligibility Cell at this anchor. */
  anchor?:RewardSettlementAnchor;
  signal?:AbortSignal;isCurrent?:()=>boolean|void|Promise<boolean|void>;
  limits?:{pageSize?:number;maxPages?:number;maxTransactions?:number;maxCells?:number;maxReads?:number;deadlineMs?:number};
}
type Parent=NonNullable<Awaited<ReturnType<ccc.Client["getTransactionNoCache"]>>>;
const point=(cell:ccc.Cell)=>`${cell.outPoint.txHash}:${ccc.numToHex(cell.outPoint.index)}`;
const rawScript=(s:ccc.Script)=>({codeHash:s.codeHash,hashType:s.hashType,args:s.args});
const copy=(cell:ccc.Cell)=>ccc.Cell.from({outPoint:ccc.OutPoint.fromBytes(cell.outPoint.toBytes()),cellOutput:ccc.CellOutput.fromBytes(cell.cellOutput.toBytes()),outputData:cell.outputData});
const same=(a:ccc.Cell|undefined,b:ccc.Cell)=>Boolean(a&&a.outPoint.eq(b.outPoint)&&ccc.hexFrom(a.cellOutput.toBytes())===ccc.hexFrom(b.cellOutput.toBytes())&&a.outputData===b.outputData);
function bounded(value:number|undefined,fallback:number,max:number){const n=value??fallback;if(!Number.isSafeInteger(n)||n<1||n>max)throw new Error("Invalid settlement read budget.");return n;}
function connected(cell:ccc.Cell,code:ccc.Hex,protocol:ccc.Hex):ccc.Hex|null {
  const s=cell.cellOutput.type;if(!s||s.hashType!=="type"||s.codeHash!==code)return null;
  let value;try{value=ConnectedTypeID.decode(s.args);}catch{throw new Error("Malformed configured-code ConnectedTypeID in the settlement snapshot.");}
  if(ccc.hexFrom(ConnectedTypeID.encode(value))!==s.args)throw new Error("Noncanonical ConnectedTypeID.");
  return registryHash(value.connected_key)===protocol?registryHash(value.type_id):null;
}

/** Complete bounded indexer enumeration, then canonical node evidence. No
 * old leaderboard cache, wallet, eligibility API, signing or broadcasting. */
export async function readRewardSettlementSnapshot(options:RewardSettlementReadOptions):Promise<RewardSettlementSnapshot> {
  const {scope,signal}=options,client=scope.client,protocolHash=registryHash(scope.protocolHash),protocolCell=copy(scope.protocolCell),registryCell=copy(options.registryCell);
  if(protocolCell.cellOutput.type?.hash()!==protocolHash||ccc.hexFrom(ProtocolData.encode(scope.protocol))!==protocolCell.outputData||scope.walletLock.hash()!==scope.lockHash||client.addressPrefix!==(scope.network==="testnet"?"ckt":"ckb"))throw new Error("Incoherent settlement protocol, wallet or network scope.");
  const protocol=ProtocolData.decode(protocolCell.outputData);
  const registryType=registryCell.cellOutput.type,registryTypeHash=registryType?.hash(),registryArgs=registryType?ccc.bytesFrom(registryType.args):null;
  if(!registryTypeHash||registryType!.hashType!=="type"||registryArgs?.length!==64||ccc.hexFrom(registryArgs.slice(32))!==protocolHash||!registryCell.cellOutput.lock.eq(registryType!))throw new Error("The settlement Registry requires its exact protocol-bound type and authorization lock.");
  const registry=decodeAdminRegistry(registryCell.outputData),selected=findRewardPool(registry.periods,options.periodId);
  if(registry.protocolTypeHash!==protocolHash||!selected)throw new Error("The reward period is not configured in this protocol's Registry.");
  const {root,period}=selected;
  validateSettlementPeriod(period,protocolHash);
  const pointsAsset=ccc.Script.from({codeHash:registryHash(protocol.protocol_config.script_code_hashes.ckb_boost_points_udt_type_code_hash),hashType:"type",args:protocolHash});
  if(period.asset.kind==="ckb"?(period.asset.id!=="ckb"||period.asset.decimals!==8||Boolean(period.asset.typeScript)):
    !period.asset.typeScript||ccc.Script.from(period.asset.typeScript).hash()!==period.asset.id||
    (period.asset.kind==="points"?!ccc.Script.from(period.asset.typeScript).eq(pointsAsset)||period.asset.decimals!==0:
      ccc.Script.from(period.asset.typeScript).eq(pointsAsset)||!protocol.protocol_config.script_code_hashes.accepted_udt_type_scripts.some(s=>ccc.Script.from(s).eq(period.asset.typeScript!))))throw new Error("The reward asset is no longer an exact configured protocol asset.");
  const first = root===period ? null : await publishedPeriodRanking(scope,root,signal);
  if(first && (first.registryTypeHash!==registryTypeHash || first.protocolHash!==protocolHash || !options.rankAllWallets ||
    (options.anchor && registryCanonical(options.anchor)!==registryCanonical(first.anchor)))) throw new Error("The frozen reward period changed.");
  const fixed=options.anchor?{...options.anchor}:first?.anchor??null,requestedDepth=options.confirmationTarget??fixed?.confirmationTarget??6;if(!Number.isSafeInteger(requestedDepth)||requestedDepth<1||requestedDepth>1000)throw new Error("Invalid settlement confirmation target.");const depth=Math.max(6,requestedDepth);
  if(fixed&&(fixed.confirmationTarget!==depth||!Number.isSafeInteger(fixed.timestampMs)||fixed.timestampMs<0||registryUint(fixed.tipNumber,64)-registryUint(fixed.number,64)<BigInt(depth)))throw new Error("Invalid reviewed settlement anchor metadata or confirmation depth.");
  if(fixed)registryHash(fixed.hash);
  const pageSize=bounded(options.limits?.pageSize,100,100),maxPages=bounded(options.limits?.maxPages,100,200),maxTransactions=bounded(options.limits?.maxTransactions,3000,10000),maxCells=bounded(options.limits?.maxCells,2000,5000),maxReads=bounded(options.limits?.maxReads,20000,40000),deadline=bounded(options.limits?.deadlineMs,60000,120000);
  if([client.getTransactionNoCache,client.getHeaderByNumberNoCache,client.getCellLiveNoCache,client.findCellsPagedNoCache,client.findTransactionsPaged,client.getTipHeader].some(fn=>typeof fn!=="function"))throw new Error("Complete settlement evidence requires uncached node and complete indexer APIs.");
  return withProfileDeadline(async active=>{
    async function current(){if(active.aborted)throw new Error("Settlement snapshot cancelled.");if(await options.isCurrent?.()===false)throw new Error("The settlement wallet or protocol changed.");}
    const maxConcurrentReads = 4;
    let slots=0,reads=0;const queue:Array<()=>void>=[];
    async function read<T>(fn:()=>Promise<T>):Promise<T>{await current();if(slots>=maxConcurrentReads)await new Promise<void>(resolve=>queue.push(resolve));else slots++;try{await current();if(++reads>maxReads)throw new Error("Settlement read budget exceeded; no partial snapshot is allowed.");const result=await fn();await current();return result;}finally{const next=queue.shift();if(next)next();else slots--;}}
    // Only the new Testnet leaderboard batches independent proofs. Apply them
    // in index order, even when a later RPC completes first. The shared read()
    // queue still limits all parent, header and live-cell requests together.
    const batchSize = options.rankAllWallets && scope.network === "testnet" ? maxConcurrentReads : 1;
    async function* verifiedInOrder<T, R>(items: Iterable<T>, verify: (item: T) => Promise<R>) {
      const batch: Promise<R>[] = [];
      for (const item of items) {
        batch.push(verify(item));
        if (batch.length === batchSize) {
          yield* await Promise.all(batch);
          batch.length = 0;
        }
      }
      if (batch.length) yield* await Promise.all(batch);
    }
    const headers=new Map<string,Promise<ccc.ClientBlockHeader>>(),parents=new Map<string,Promise<Parent>>();
    function header(height:bigint):Promise<ccc.ClientBlockHeader>{const k=height.toString();let pending=headers.get(k);if(!pending){pending=read(async()=>{const h=await client.getHeaderByNumberNoCache(height);if(!h||h.number!==height||!/^0x[0-9a-f]{64}$/i.test(h.hash)||h.timestamp<0n||!Number.isSafeInteger(Number(h.timestamp)))throw new Error("A canonical settlement header is missing or inconsistent.");return h;});headers.set(k,pending);}return pending;}
    const tip=await read(()=>client.getTipHeader());if(!tip||tip.number<BigInt(depth))throw new Error("There are not enough blocks for a confirmed settlement anchor.");
    const anchorNumber=fixed?registryUint(fixed.number,64):tip.number-BigInt(depth);
    if(tip.number-anchorNumber<BigInt(depth)||fixed&&registryUint(fixed.tipNumber,64)>tip.number)throw new Error("The reviewed settlement anchor no longer has sufficient confirmations.");
    const anchor=await header(anchorNumber),anchorTime=Number(anchor.timestamp);
    if(fixed&&(anchor.hash!==fixed.hash||anchorTime!==fixed.timestampMs))throw new Error("The reviewed settlement anchor changed or reorganized.");
    const anchorMetadata:RewardSettlementAnchor=fixed??{number:anchorNumber.toString(),hash:anchor.hash,timestampMs:anchorTime,tipNumber:tip.number.toString(),confirmationTarget:depth};
    if(!Number.isSafeInteger(anchorTime)||anchorTime<period.endAtMs)throw new Error("This reward period is not closed at the confirmed anchor yet.");
    const requestor=(client as unknown as {requestor?:{request:(method:string,params:unknown[])=>Promise<unknown>}}).requestor;
    if(!requestor?.request)throw new Error("Indexer coverage cannot be proven for this settlement client.");
    const indexed=await read(()=>requestor.request("get_indexer_tip",[])) as {block_number?:ccc.NumLike;block_hash?:string};
    if(indexed.block_number==null||ccc.numFrom(indexed.block_number)<tip.number||!indexed.block_hash||registryHash(indexed.block_hash)!==(await header(ccc.numFrom(indexed.block_number))).hash)throw new Error("The indexer is not caught up to a canonical captured chain tip. Retry after indexing.");
    function parent(hash:ccc.Hex):Promise<Parent>{let pending=parents.get(hash);if(!pending){pending=read(async()=>{const p=await client.getTransactionNoCache(hash);if(!p||p.status!=="committed"||p.transaction.hash()!==hash||p.blockNumber==null||p.blockNumber>anchorNumber||!p.blockHash)throw new Error("A canonical committed parent at or before the anchor is unavailable; wait for confirmations.");return p;}).then(async p=>{if((await header(p.blockNumber!)).hash!==p.blockHash)throw new Error("A settlement transaction is on a different canonical block.");return p;});parents.set(hash,pending);}return pending;}
    const snapshotCells=new Map<string,ccc.Cell>();
    async function proveCell(cell:ccc.Cell){const p=await parent(cell.outPoint.txHash),index=Number(cell.outPoint.index),output=p.transaction.outputs[index],data=p.transaction.outputsData[index];if(!Number.isSafeInteger(index)||!output||data===undefined||ccc.hexFrom(output.toBytes())!==ccc.hexFrom(cell.cellOutput.toBytes())||data!==cell.outputData||p.transaction.outputs.filter(o=>o.type?.eq(cell.cellOutput.type!)).length!==1)throw new Error("A snapshot Cell differs from its unique canonical parent output.");if(!same(await read(()=>client.getCellLiveNoCache(cell.outPoint,true,true)),cell))throw new Error("A snapshot Cell is spent or changed. No partial settlement is allowed.");snapshotCells.set(point(cell),copy(cell));}
    await Promise.all([proveCell(protocolCell),proveCell(registryCell)]);
    const configured = options.claimablePool;
    const poolPins = (Array.isArray(configured) ? configured : configured ? [configured] : []).map(pin => ({
      codeHash: registryHash(pin.codeHash), codeOutPoint: ccc.OutPoint.fromBytes(ccc.OutPoint.from(pin.codeOutPoint).toBytes()),
      codeDataHash: registryHash(pin.codeDataHash), codeBytes: bounded(pin.codeBytes,0,1000000),
    }));
    for (const poolPin of poolPins) {
      const code=await read(()=>client.getCellLiveNoCache(poolPin.codeOutPoint,true,true)),type=code?.cellOutput.type;
      if(!code||!code.outPoint.eq(poolPin.codeOutPoint)||type?.hash()!==poolPin.codeHash||type.hashType!=="type"||type.codeHash!=="0x00000000000000000000000000000000000000000000000000545950455f4944"||ccc.bytesFrom(type.args).length!==32||ccc.bytesFrom(code.outputData).length!==poolPin.codeBytes||ccc.hashCkb(code.outputData)!==poolPin.codeDataHash)throw new Error("The reviewed ClaimablePool code identity, binary or liveness could not be proven.");
      await proveCell(code);
    }
    async function cells(search:Parameters<ccc.Client["findCellsPagedNoCache"]>[0]):Promise<ccc.Cell[]>{const all:ccc.Cell[]=[],seen=new Set<string>();let cursor:string|undefined;for(let n=0;n<maxPages;n++){const p=await read(()=>client.findCellsPagedNoCache(search,"asc",pageSize,cursor));for(const cell of p.cells){const k=point(cell);if(seen.has(k))throw new Error("Repeated settlement Cell pagination.");seen.add(k);all.push(cell);if(all.length>maxCells)throw new Error("Settlement Cell budget exceeded.");}if(p.cells.length<pageSize)return all;if(!p.lastCursor||p.lastCursor===cursor)throw new Error("Incomplete settlement Cell pagination.");cursor=p.lastCursor;}throw new Error("Settlement Cell pagination budget exceeded; counts are unknown.");}
    const pointsType=ccc.Script.from({codeHash:registryHash(protocol.protocol_config.script_code_hashes.ckb_boost_points_udt_type_code_hash),hashType:"type",args:protocolHash}),ledgerType=options.ledgerType?ccc.Script.fromBytes(ccc.Script.from(options.ledgerType).toBytes()):null;
    const transactions=new Map<ccc.Hex,bigint>();let cursor:string|undefined,complete=false;
    for(let n=0;n<maxPages;n++){const p=await read(()=>client.findTransactionsPaged({script:pointsType,scriptType:"type",scriptSearchMode:"exact",filter:{blockRange:[0,anchorNumber+1n]},groupByTransaction:true},"asc",pageSize,cursor));for(const item of p.transactions){const hash=registryHash(item.txHash),height=ccc.numFrom(item.blockNumber);if(height>anchorNumber||transactions.has(hash)&&transactions.get(hash)!==height)throw new Error("The Points transaction index is inconsistent with the anchor.");transactions.set(hash,height);if(transactions.size>maxTransactions)throw new Error("Complete Points history exceeds the settlement budget.");}if(p.transactions.length<pageSize){complete=true;break;}if(!p.lastCursor||p.lastCursor===cursor)throw new Error("Points history pagination is incomplete.");cursor=p.lastCursor;}
    if(!complete)throw new Error("Points history pagination budget exceeded; no snapshot can be produced.");
    const leaderboardPin=options.rankAllWallets?getLeaderboardClaimPin(scope):null;if(leaderboardPin)await verifyLeaderboardClaimCode(scope,leaderboardPin,active);
    const scores=new Map<ccc.Hex,{points:bigint;lock:ccc.Script|null}>();let mintTransactions=0,excludedSettlementTransactions=0,poolMintTransactions=0;
    function score(hash:ccc.Hex,amount:bigint,lock:ccc.Script|null){const old=scores.get(hash);if(old?.lock&&lock&&!old.lock.eq(lock))throw new Error("Conflicting complete recipient locks.");scores.set(hash,{points:(old?.points??0n)+amount,lock:old?.lock??lock});if(scores.size>maxCells)throw new Error("Settlement recipient budget exceeded.");}
    function pointsValue(output:ccc.CellOutput,data:ccc.Hex){
      if(!output.type?.eq(pointsType))return null;
      if(poolPins.some(pin=>output.lock.codeHash===pin.codeHash)){
        if(output.lock.hashType!=="type"||ccc.bytesFrom(output.lock.args).length!==32)throw new Error("Malformed exact ClaimablePool lock identity.");
        const recycler=registryHash(output.lock.args),decoded=decodeClaimablePoolData(data),seen=new Set<ccc.Hex>();let sum=0n;
        if(decoded.entries.length>maxCells)throw new Error("ClaimablePool entry budget exceeded.");
        const entries=decoded.entries.map(entry=>{const recipient=registryHash(ccc.hexFrom(entry.claimantLockHash)),amount=ccc.numFrom(entry.amount);if(amount<=0n||seen.has(recipient))throw new Error("Duplicate or invalid ClaimablePool recipient.");seen.add(recipient);sum+=amount;return {recipient,amount};});
        if(sum>=(1n<<128n)||sum!==decoded.remainingAmount||encodeClaimablePoolData(decoded)!==data)throw new Error("ClaimablePool remaining amount, complete entries or canonical bytes disagree.");
        return {amount:sum,pool:{recycler,entries}};
      }
      if(ccc.bytesFrom(data).length!==16)throw new Error("Points amounts must be canonical Uint128 data, or require a verified exact ClaimablePool identity.");
      return {amount:ccc.numLeFromBytes(data),pool:null};
    }
    const events = verifiedInOrder(transactions, async ([hash, height]) => {
      const p = await parent(hash);
      if (p.blockNumber !== height) throw new Error("An indexed Points transaction has a different canonical height.");
      const h = await header(height), tx = p.transaction;
      if (h.timestamp < BigInt(period.startAtMs) || h.timestamp >= BigInt(period.endAtMs)) return null;
      const inputs = await Promise.all(tx.inputs.map(async reference => {
        const input = await parent(reference.previousOutput.txHash), i = Number(reference.previousOutput.index);
        if (input.blockNumber! > height || !input.transaction.outputs[i] || input.transaction.outputsData[i] === undefined)
          throw new Error("A Points input parent output is unavailable or from the future.");
        return {output: input.transaction.outputs[i], data: input.transaction.outputsData[i]};
      }));
      return {tx, inputs};
    });
    for await (const event of events) {
      if (!event) continue;
      const {tx, inputs} = event;
      const wallets=new Map<ccc.Hex,{net:bigint;lock:ccc.Script}>(),poolOutputs:Array<NonNullable<ReturnType<typeof pointsValue>>["pool"]>=[];let total=0n,matched=false,pointsInputs=0;
      const add=(output:ccc.CellOutput,data:ccc.Hex,sign:bigint)=>{const value=pointsValue(output,data);if(!value)return;matched=true;total+=value.amount*sign;if(sign<0n)pointsInputs++;if(value.pool){if(sign>0n)poolOutputs.push(value.pool);return;}const recipient=leaderboardPin&&output.lock.codeHash===ccc.Script.from(leaderboardPin.typeScript).hash()?leaderboardClaimRecipient(leaderboardPin,output.lock,ccc.hexFrom(ccc.bytesFrom(output.lock.args).slice(40,72))):null,lock=recipient??output.lock,amount=value.amount*sign,k=lock.hash(),old=wallets.get(k);wallets.set(k,{net:(old?.net??0n)+amount,lock});};
      inputs.forEach(i=>add(i.output,i.data,-1n));tx.outputs.forEach((o,i)=>{if(tx.outputsData[i]===undefined)throw new Error("Missing Points transaction output data.");add(o,tx.outputsData[i],1n);});if(!matched)throw new Error("The index returned a transaction without this complete Points type.");
      if(total<=0n)continue;
      if(!options.rankAllWallets&&ledgerType&&inputs.some(i=>i.output.type?.eq(ledgerType))){excludedSettlementTransactions++;continue;}
      if(pointsInputs)throw new Error("Positive Points mint with existing Points inputs is unsupported, including valid merged mint/transfer transactions. Use a separate standalone mint; no partial score is returned.");
      if([...wallets.values()].some(w=>w.net<0n))throw new Error("Mixed transfer and mint has ambiguous per-wallet attribution. Settlement was stopped.");
      if(poolOutputs.length){
        // Standalone mint has no old Points rights to confuse with new awards.
        // Claims with global mint zero were skipped above and never score twice.
        const recipients=new Set<ccc.Hex>();let attributed=0n;
        for(const pool of poolOutputs){if(!pool)throw new Error("Invalid ClaimablePool attribution.");if(!inputs.some(input=>!input.output.type&&input.data==="0x"&&input.output.lock.hash()===pool.recycler))throw new Error("ClaimablePool recycler has no canonical plain funding input.");for(const entry of pool.entries){if(recipients.has(entry.recipient)||(wallets.get(entry.recipient)?.net??0n)>0n)throw new Error("Duplicate ClaimablePool recipient across mint outputs.");recipients.add(entry.recipient);attributed+=entry.amount;score(entry.recipient,entry.amount,null);}}
        for(const w of wallets.values())if(w.net>0n)attributed+=w.net;
        if(attributed!==total)throw new Error("Complete ClaimablePool rights do not equal the transaction's Points mint.");poolMintTransactions++;
      }
      mintTransactions++;for(const [k,w] of wallets)if(w.net>0n)score(k,w.net,w.lock);
    }
    const userCode=registryHash(protocol.protocol_config.script_code_hashes.ckb_boost_user_type_code_hash),campaignCode=registryHash(protocol.protocol_config.script_code_hashes.ckb_boost_campaign_type_code_hash);
    const userCells=(await cells({script:{codeHash:userCode,hashType:"type",args:"0x"},scriptType:"type",scriptSearchMode:"prefix",withData:true})).filter(c=>connected(c,userCode,protocolHash));
    const users=new Map<ccc.Hex,{cell:ccc.Cell;id:ccc.Hex;data:ReturnType<typeof UserData.decode>}>();
    await Promise.all(userCells.map(async cell=>{await proveCell(cell);const id=connected(cell,userCode,protocolHash)!,data=UserData.decode(cell.outputData),wallet=cell.cellOutput.lock.hash();if(ccc.hexFrom(UserData.encode(data))!==cell.outputData||users.has(wallet))throw new Error("Noncanonical or ambiguous current User identities for a settlement wallet.");users.set(wallet,{cell,id,data});}));
    const approved=protocol.campaigns_approved.map(registryHash);if(new Set(approved).size!==approved.length)throw new Error("Duplicate approved Campaign identities.");
    const campaigns=new Map<ccc.Hex,ReturnType<typeof CampaignData.decode>>();
    const approvedCampaigns = verifiedInOrder(approved, async id => {
      const type = ccc.Script.from({codeHash: campaignCode, hashType: "type",
        args: ccc.hexFrom(ConnectedTypeID.encode({type_id: id, connected_key: protocolHash}))});
      const found = await cells({script: type, scriptType: "type", scriptSearchMode: "exact", withData: true});
      if (found.length !== 1 || !found[0].cellOutput.type?.eq(type))
        throw new Error("An approved Campaign is unavailable or ambiguous.");
      await proveCell(found[0]);
      const data = CampaignData.decode(found[0].outputData);
      if (ccc.hexFrom(CampaignData.encode(data)) !== found[0].outputData) throw new Error("Noncanonical Campaign data.");
      return {id, data};
    });
    for await (const {id, data} of approvedCampaigns) campaigns.set(id, data);
    const participants=[...scores].map(([lockHash,score])=>{const user=users.get(lockHash),lock=score.lock??user?.cell.cellOutput.lock;if(!lock||lock.hash()!==lockHash)throw new Error("A ClaimablePool recipient has no verified current User full lock script.");let quests=0;const joined=new Set<string>(),seen=new Set<string>();
      if(user)for(const r of user.data.submission_records){const campaign=registryHash(r.campaign_type_id),questId=ccc.numFrom(r.quest_id),k=`${campaign}:${questId}`;if(seen.has(k))throw new Error("Ambiguous duplicate retained quest submissions.");seen.add(k);const at=profileTimestamp(r.submission_timestamp);if(at===null)throw new Error("A submission timestamp cannot prove period eligibility.");const quest=campaigns.get(campaign)?.quests.filter(q=>ccc.numFrom(q.quest_id)===questId);if(quest&&quest.length>1)throw new Error("Ambiguous Campaign quest IDs.");if(at>=period.startAtMs&&at<period.endAtMs){joined.add(campaign);if(quest?.[0]?.accepted_submission_user_type_ids.some(id=>registryHash(id)===user.id))quests++;}}
      const manual=Boolean(user&&registry.attestations.some(a=>a.verified&&a.userTypeId===user.id&&a.userTypeHash===user.cell.cellOutput.type!.hash()&&a.walletLockHash===lockHash&&a.verifiedAt<=anchorTime));
      return {lockHash,lockScript:rawScript(lock),points:score.points.toString(),userTypeId:user?.id??null,userTypeHash:user?.cell.cellOutput.type?.hash()??null,approvedQuests:quests,...(options.rankAllWallets?{campaignsJoined:joined.size}:{}),telegram:Boolean(user&&user.data.verification_data.telegram_personal_chat_id>0n),manual};
    });
    // Finish against the same canonical anchor and exact current state. We do
    // not pretend these current retained records reconstruct historical grants.
    await Promise.all([...snapshotCells.values()].map(async cell=>{if(!same(await read(()=>client.getCellLiveNoCache(cell.outPoint,true,true)),cell))throw new Error("Settlement state changed during the snapshot. Recompute before signing.");}));
    const finalAnchor=await read(()=>client.getHeaderByNumberNoCache(anchorNumber));if(!finalAnchor||finalAnchor.hash!==anchor.hash||finalAnchor.timestamp!==anchor.timestamp)throw new Error("The settlement anchor reorganized. Recompute the snapshot.");
    if(!same(scope.protocolCell,protocolCell)||ccc.hexFrom(ProtocolData.encode(scope.protocol))!==protocolCell.outputData||!same(options.registryCell,registryCell))throw new Error("The settlement configuration changed during the read.");
    await current();
    return {schema:"ckboost-reward-settlement-snapshot/v1",protocolHash,registryTypeHash,period:JSON.parse(registryCanonical(period)),periodKey:rewardSettlementPeriodKey(protocolHash,registryTypeHash,period.id),configDigest:rewardSettlementConfigDigest(period),anchor:anchorMetadata,participants,coverage:{historyComplete:true,...(options.rankAllWallets?{rankAllWallets:true as const}:{}),eligibility:"current-records-at-confirmed-anchor",historicalApprovalTimeProven:false,transactionsScanned:transactions.size,mintTransactions,poolMintTransactions,excludedSettlementTransactions,userCells:users.size,campaignCells:campaigns.size,limitations:["Complete bounded indexer pagination is trusted for discovery; canonical node bodies and headers are independently checked.","Eligibility uses current retained User and approved Campaign records whose parent is at or before the anchor; deleted records are not reconstructed.","Current acceptance and verification are snapshot facts, not proof that approval or verification happened inside the period.","Positive period mint requires no existing Points inputs. Valid merged mint/transfer transactions are unsupported; use standalone mint transactions. No partial scores are returned.","Verified ClaimablePool rights are scored at mint, using recipients' canonical current User locks; claiming those rights later does not score twice."]}};
  },signal,deadline);
}
