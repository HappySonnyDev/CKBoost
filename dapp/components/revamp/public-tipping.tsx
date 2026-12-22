"use client";
import {useEffect,useMemo,useRef,useState} from "react";
import Link from "next/link";
import {ccc} from "@ckb-ccc/connector-react";
import {usePublicTipping} from "@/lib/revamp/use-public-tipping";
import {isPublicTip,needsTipReview} from "@/lib/revamp/tip-review-queue";
import {resolvePublicWallet} from "@/lib/revamp/public-wallet";
import {formatRewardAmount} from "@/lib/revamp/admin-rewards-model";
import type {AdminTipRow,AdminTipReward} from "@/lib/revamp/admin-tipping-model";
import type {PublicContributor} from "@/lib/revamp/public-leaderboard-model";
import {RevampSiteShell} from "./site-shell";
import {CommunityHero,ContributorIdentity} from "./community-shared";
import {RevampButton,RevampInput,RevampSelect} from "./ui";
import {CommunityTipStatus} from "./community-tip-status";
import {FigmaIcon} from "./figma-icon";
import {TippingPoolChart} from "./tipping-pool-chart";
import {TippingVerification} from "./tipping-verification";
import {DirectTipModal} from "./personal-tip";
import common from "./public-community.module.css";
import styles from "./public-tipping.module.css";

export {CommunityTipStatus};
function displayAmount(value: bigint | string, decimals: number) {
  return formatRewardAmount(value, decimals).replace(/^\d+/, amount => BigInt(amount).toLocaleString("en-US"));
}

export function TipRewardAmounts({rewards}:{rewards:readonly AdminTipReward[]}){return <span className={styles.rewards}>{rewards.map((r,i)=><span className={styles.reward} key={`${r.asset.id}:${i}`}><span><FigmaIcon name={r.asset.kind==="points"?"trophy":r.asset.kind==="ckb"?"ckb":"udt"} size={16}/></span>{displayAmount(r.amount,r.asset.decimals)} {r.asset.kind==="points"?(r.amount===1n?"point":"points"):r.asset.symbol}</span>)}</span>;}
type State=ReturnType<typeof usePublicTipping>;
function ReviewNotice({rows, account}: Pick<State, "rows" | "account">) {
  const queue = rows?.filter(row => needsTipReview(row, account.lockHash));
  const pending = queue?.filter(row => row.status === "pending").length;
  const endorsing = queue?.filter(row => row.status === "endorsing").length;
  const total = (pending ?? 0) + (endorsing ?? 0);
  const counts = rows ? `${pending} pending admin review · ${endorsing} awaiting endorsement` : null;
  return <div className={styles.verificationNotice}>
    <div>
      <h2>{total ? `${total} ${total === 1 ? "proposal needs" : "proposals need"} your attention` : "Proposal review queue"}</h2>
      <p>{counts ?? "Review proposals in the admin console."}</p>
    </div>
    <RevampButton variant="secondary" asChild>
      <Link prefetch={false} href="/revamp/admin/tipping">Open review queue</Link>
    </RevampButton>
  </div>;
}

function VerificationNotice({state}: {state: State}) {
  switch (state.verificationStatus) {
    case "checking":
      return <div className={styles.verificationNotice} role="status">
        <div><h2>Checking Telegram verification…</h2><p>You can browse public proposals while we check.</p></div>
      </div>;
    case "error":
      return <div className={styles.verificationNotice} role="alert">
        <div><h2>Couldn’t check your Telegram verification</h2><p>Try again before adding a proposal.</p></div>
        <RevampButton onClick={() => void state.retryVerification()}>Retry verification</RevampButton>
      </div>;
    case "unverified":
      return <TippingVerification state={state}/>;
    default:
      return null;
  }
}

export function PublicTippingPage(){
 const state=usePublicTipping(),{open}=ccc.useCcc(),[search,setSearch]=useState(""),[sort,setSort]=useState<{key:"recipient"|"title";ascending:boolean}|null>(null),[tip,setTip]=useState<{person:PublicContributor;proposalId?:ccc.Hex;session:string}|null>(null),[funding,setFunding]=useState(false),[recipientError,setRecipientError]=useState<string|null>(null);
 const wallet = state.account.isConnected ? state.account.lockHash : null;
 const verifiedWallet = state.verificationStatus === "verified" ? wallet : null;
 // Telegram gates creation. A wallet may already own proposals from the
 // organizer flow even when its profile has no Telegram verification.
 const existingAuthor = wallet && state.verificationStatus === "unverified" &&
   !state.error && state.rows?.some(row => row.proposer.lockHash === wallet);
 const historyWallet = existingAuthor ? wallet : verifiedWallet;
 const [mineFor,setMineFor] = useState<string|null>(null);
 const [status,setStatus] = useState("all");
 const view = mineFor && mineFor === historyWallet ? "mine" : "public";
 function showPublic() {
   // A private search may contain the title of a pending or rejected proposal.
   if (mineFor) setSearch("");
   setMineFor(null);
   if (status === "pending" || status === "rejected" || status === "expired") setStatus("all");
 }
 // Private filters must never carry over to another account or reappear
 // when the previous wallet reconnects. Keep unrelated public filters.
 if (mineFor && mineFor !== historyWallet) showPublic();
 const rows = useMemo(() => {
   const query = search.trim().toLocaleLowerCase();
   const title = (row: AdminTipRow) => row.title || "Untitled proposal";
   const recipient = (row: AdminTipRow) => row.recipient.name || "Anonymous";
   return (state.rows ?? [])
     .filter(row => view === "mine" ? row.proposer.lockHash === wallet : isPublicTip(row))
     .filter(row => status === "all" || row.status === status)
     .filter(row => !query || [title(row), row.summary, recipient(row), row.recipient.address, row.recipient.lockHash]
       .some(text => text?.toLocaleLowerCase().includes(query)))
     .sort((a, b) => {
       if (!sort) return 0;
       const label = sort.key === "title" ? title : recipient;
       return label(a).localeCompare(label(b)) * (sort.ascending ? 1 : -1) || a.id.localeCompare(b.id);
     });
 }, [state.rows, wallet, view, status, search, sort]);
 const session=[state.scope?.network,state.scope?.protocolHash,wallet].join(":");
 const latestRows=useRef(state.rows);
 const resolving=useRef<AbortController|null>(null);
 useEffect(()=>{latestRows.current=state.error?null:state.rows;},[state.rows,state.error]);
 useEffect(()=>()=>{resolving.current?.abort();resolving.current=null;},[session,tip,funding]);
 if(tip && tip.session!==session)setTip(null);
 const proposalUnavailable=Boolean(tip?.proposalId&&(state.error||!state.rows?.some(row=>
   row.id===tip.proposalId&&row.status==="endorsing"&&row.recipient.lockHash===tip.person.lockHash
 )));
 async function addTip(row:AdminTipRow){
   function unavailable(){
     state.recheckDeadlines();
     setRecipientError("This proposal is no longer open for tips.");
   }
   if(row.expiresAt!=null && Date.now()>=row.expiresAt)return unavailable();
   if(!state.account.isConnected){open();return;}
   if(!wallet || !state.scope || resolving.current)return;
   setRecipientError(null);
   const request=new AbortController();
   resolving.current=request;
   try {
     const person=state.people.get(row.recipient.lockHash)??await resolvePublicWallet(state.scope,row.recipient.lockHash,request.signal);
     if(resolving.current!==request)return;
     // Resolving a lock can outlive a proposal or the originating account.
     const current=latestRows.current?.find(item=>item.id===row.id);
     if(!current || current.status!=="endorsing" || current.recipient.lockHash!==row.recipient.lockHash ||
        current.expiresAt!==row.expiresAt || (current.expiresAt!=null && Date.now()>=current.expiresAt))return unavailable();
     if(person.lockHash!==current.recipient.lockHash || person.lock.hash()!==person.lockHash){
       setRecipientError("The recipient could not be verified. Refresh the list.");
       return;
     }
     setTip({person,proposalId:row.id,session});
   }catch(error){
     if(resolving.current===request)setRecipientError(error instanceof Error?error.message:String(error));
   }finally{
     if(resolving.current===request)resolving.current=null;
   }
 }

 return <RevampSiteShell><main id="revamp-main" className={common.main}><CommunityHero kind="tipping"/><div className={common.body}><div className={styles.columns}><section>
 {state.isAdmin && <ReviewNotice rows={state.rows} account={state.account}/>}
 {historyWallet && <div className={styles.segments} aria-label="Proposal view">
   <button type="button" aria-pressed={view==="public"} onClick={showPublic}>Public proposals</button>
   <button type="button" aria-pressed={view==="mine"} onClick={()=>setMineFor(historyWallet)}>My proposals</button>
 </div>}
 <VerificationNotice state={state}/>
 <div className={styles.toolbar} data-view={view}><div className={styles.search}><img src="/assets/revamp/search.svg" alt=""/><RevampInput aria-label="Search proposals" placeholder="Search proposals…" value={search} onChange={e=>setSearch(e.target.value)}/></div><RevampSelect triggerClassName={styles.statusSelect} label="Proposal status" value={status} onValueChange={setStatus} options={[{value:"all",label:"Status: All"},...(view==="mine"?[{value:"pending",label:"Pending review"},{value:"rejected",label:"Rejected"}]:[]),{value:"endorsing",label:"Endorsing"},{value:"granted",label:"Granted"},...(view==="mine"?[{value:"expired",label:"Expired"}]:[])]}/>
   {!state.account.isConnected ? <RevampButton onClick={open}>Add proposal</RevampButton>
     : verifiedWallet && <RevampButton asChild><Link prefetch={false} href="/revamp/tipping/new">Add proposal</Link></RevampButton>}
 </div>
 {recipientError&&<p className={common.error} role="alert">{recipientError}</p>}{state.loading&&<p className={common.notice} role="status">Loading proposals…</p>}{state.error&&<div className={common.notice} role="alert">{state.error.message}<RevampButton size="small" variant="secondary" onClick={()=>void state.refresh()}>Retry proposals</RevampButton></div>}{state.peopleError&&!state.account.isConnected&&<p className={common.error} role="alert">Contributor names are unavailable. <button type="button" onClick={()=>void state.refresh()}>Retry</button></p>}
 <div className={styles.scroll}><table className={styles.table} role="table" aria-label="Tip proposals"><colgroup><col style={{width:188}}/><col style={{width:200}}/><col/><col style={{width:128}}/><col style={{width:72}}/></colgroup><thead role="rowgroup"><tr role="row">{([['recipient','Recipient'],['title','Proposal']] as const).map(([key,label])=><th role="columnheader" scope="col" key={key} aria-sort={sort?.key===key?sort.ascending?"ascending":"descending":"none"}><button type="button" onClick={()=>setSort({key,ascending:sort?.key===key?!sort.ascending:true})}>{label}<img src={sort?.key === key ? "/assets/revamp/admin-campaign-sort-ascending.svg" : "/assets/revamp/admin-campaign-sort-default.svg"} width="14" height="14" alt=""/></button></th>)}<th role="columnheader" scope="col">Rewards</th><th role="columnheader" scope="col">Status</th><th role="columnheader" scope="col" aria-label="Actions"/></tr></thead><tbody role="rowgroup">{rows.map(row=>{const person=state.people.get(row.recipient.lockHash);return <tr role="row" key={row.id}>
    <td role="cell"><span className={styles.fieldLabel} aria-hidden="true">Recipient</span>{person?<ContributorIdentity person={person} own={person.lockHash===state.account.lockHash} onTip={p=>state.account.isConnected?setTip({person:p,session}):open()}/>:<span title={row.recipient.lockHash}>{row.recipient.name||"Anonymous"}</span>}</td>
    <td role="cell"><span className={styles.fieldLabel} aria-hidden="true">Proposal</span><Link prefetch={false} href={`/revamp/tipping/${row.id}`} title={row.title}>{row.title||"Untitled proposal"}</Link></td>
    <td role="cell"><span className={styles.fieldLabel} aria-hidden="true">Rewards</span><TipRewardAmounts rewards={row.rewards}/></td>
    <td role="cell"><span className={styles.fieldLabel} aria-hidden="true">Status</span><CommunityTipStatus row={row}/></td>
    <td role="cell">{row.status==="endorsing"&&row.recipient.lockHash!==state.account.lockHash&&<button type="button" className={common.textLink} onClick={()=>addTip(row)}>Add tip</button>}</td>
  </tr>;})}</tbody></table></div>{!state.loading&&!state.error&&!rows.length&&<p className={common.notice}>{search||status!=="all"?"No proposals match these filters.":view==="mine"?"You have not submitted any proposals yet.":"No approved proposals yet."}</p>}</section><TippingPool state={state} onFund={()=>state.account.isConnected?setFunding(true):open()}/></div></div></main>
 {tip&&state.scope&&<DirectTipModal scope={state.scope} recipient={tip.person} proposalId={tip.proposalId} proposalUnavailable={proposalUnavailable} onClose={()=>setTip(null)} onConfirmed={()=>void state.refresh()}/>} {funding&&state.scope&&<PoolDepositModal state={state} onClose={()=>setFunding(false)}/>}</RevampSiteShell>;
}
export function PoolDepositModal({state,onClose}:{state:State;onClose:()=>void}){const scope=state.scope!,lock=ccc.Script.from({codeHash:ccc.hexFrom(scope.protocol.protocol_config.script_code_hashes.ckb_boost_funding_lock_code_hash),hashType:"type",args:scope.protocolHash}),person:PublicContributor={lockHash:lock.hash(),lock,address:ccc.Address.fromScript(lock,scope.client).toString(),name:"Community tip pool",userTypeId:null,telegram:false,submissions:[]};return <DirectTipModal scope={scope} recipient={person} poolDeposit onClose={onClose} onConfirmed={()=>void state.refresh()}/>;}
export function TippingPool({state,onFund}:{state:State;onFund:()=>void}){const [token,setToken]=useState(""),selected=state.pool?.udts.find(u=>u.asset.id===token)??state.pool?.udts[0];return <aside className={styles.pool}><div className={styles.poolTitle}><h2>Community tip pool</h2><button type="button" className={common.textLink} onClick={onFund}>＋ Add funds</button></div>{state.poolError&&<p className={common.error} role="alert">{state.poolError.message}</p>}<div className={styles.poolMetric}><p>CKB tipping pool</p><strong>{state.pool?displayAmount(state.pool.ckb,8):"—"}</strong><small>CKB available</small><div>{state.scope?<TippingPoolChart scope={state.scope} asset={{id:"ckb",kind:"ckb",symbol:"CKB",decimals:8}}/>:<div className={styles.poolHistory}>Loading balance…</div>}</div></div><div className={styles.poolMetric}><p>UDT tipping pool</p>{state.pool&&state.pool.udts.length>0&&<div className={styles.poolToken}><RevampSelect label="Pool UDT asset" contentClassName={styles.poolOptions} value={selected?.asset.id} onValueChange={setToken} options={state.pool.udts.map(u=>({value:u.asset.id,label:u.asset.symbol}))}/></div>}<div className={styles.tokenBalance}><strong>{selected?displayAmount(selected.amount,selected.asset.decimals):state.pool?"0":"—"}</strong><small>{selected?.asset.symbol??"UDT"} available</small></div><div>{state.scope&&selected?<TippingPoolChart scope={state.scope} asset={selected.asset}/>:<div className={styles.poolHistory}>{state.poolLoading?"Loading balance…":"No supported UDT deposits"}</div>}</div></div></aside>;}
