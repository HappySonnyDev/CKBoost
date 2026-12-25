"use client";
import {type RefObject,useEffect,useRef,useState,useSyncExternalStore} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {ccc} from "@ckb-ccc/connector-react";
import {usePendingTransactions} from "@/lib/providers/pending-transaction-provider";
import type {ProfileReadScope} from "@/lib/revamp/profile-model";
import {makeProfileReadScope} from "@/lib/revamp/profile-model";
import type {PublicContributor} from "@/lib/revamp/public-leaderboard-model";
import {formatRewardAmount} from "@/lib/revamp/admin-rewards-model";
import {personalTipAssets,readPersonalTipBalance,personalTipReceiptKey,readSavedPersonalTip,confirmPersonalTip,preparePersonalTip,signPersonalTip,submitPersonalTip,ProposalTipUnavailable,type PersonalTipEvent,type PersonalTipPrepared,type PersonalTipReceipt} from "@/lib/revamp/personal-tip-transactions";
import {walletRequestCanceled} from "@/lib/revamp/submission-review-feedback";
import {useHeaderAccount} from "@/lib/revamp/use-header-account";
import {CommunityModal,CopyWallet,shortWallet} from "./community-shared";
import {RevampButton,RevampInput,RevampSelect,RevampTextarea} from "./ui";
import {FigmaIcon} from "./figma-icon";
import {useRevampSnackbar} from "./snackbar";
import styles from "./public-community.module.css";
import tipStyles from "./personal-tip.module.css";
import {PersonalTipReceiptView} from "./personal-tip-receipt";
import {SigningProgress,type SigningStage} from "./signing-progress";

interface DirectTipProps {
 scope:ProfileReadScope;
 recipient:PublicContributor;
 proposalId?:ccc.Hex;
 proposalUnavailable?:boolean;
 onClose:()=>void;
 onConfirmed?:()=>void;
 onDirectTipSent?:(message:string)=>void;
 poolDeposit?:boolean;
}

// Keep the notice in the member page so closing the dialog preserves the
// current tab, scroll position and access to the refreshed activity receipt.
export function ProfileTipButton({scope,recipient,onConnect}:Pick<DirectTipProps,"scope"|"recipient">&{onConnect?:()=>void}){
 const [open,setOpen]=useState(false);
 const {show,clear,snackbar}=useRevampSnackbar();
 return <>
  <RevampButton onClick={()=>{clear();if(onConnect)onConnect();else setOpen(true);}}>Send tip</RevampButton>
  {snackbar}
  {open&&<DirectTipModal scope={scope} recipient={recipient} onClose={()=>setOpen(false)}
   onDirectTipSent={message=>{setOpen(false);show("success",message);}}/>}
 </>;
}

export function DirectTipModal(props:DirectTipProps){
 const {scope,recipient,proposalId,poolDeposit}=props;
 const account=useHeaderAccount({protocolCell:scope.protocolCell});
 const key=[scope.network,scope.protocolHash,account.lockHash,recipient.lock.hash(),proposalId,poolDeposit].join(":");
 // Wallet resolution resets transaction state. The original opener must survive that remount.
 const opener=useRef<HTMLElement|null>(null);
 return <TipDialog key={key} {...props} account={account} opener={opener}/>;
}

function recipientAddress(address:string,proposal=false){
 if(proposal&&address.length>22)return `${address.slice(0,11)}…${address.slice(-11)}`;
 return address.length>20?`${address.slice(0,10)}…${address.slice(-8)}`:address;
}

function pendingTip(scope:ProfileReadScope,actor:ccc.Hex|null){
 try{return {saved:actor?readSavedPersonalTip(scope,actor):null,error:null};}
 catch{return {saved:null,error:"The previous transaction receipt could not be verified. Keep the receipt and check its status before sending another payment."};}
}


const receiptTitle="Personal tip successfully added";
// Observe the page's read-only data without replacing its query function or
// adding network requests on pages where the tip history is not available.
function useCachedTipData<T>(key:readonly unknown[]){
 const client=useQueryClient();
 return useSyncExternalStore(client.getQueryCache().subscribe,()=>client.getQueryData<T>(key),()=>undefined);
}

function ProposalReceipt({scope,recipient,sender,receipt,amount,onClose}:Pick<DirectTipProps,"scope"|"recipient"|"onClose">&{
 sender:string;receipt:PersonalTipReceipt;amount:string;
}){
 const {memo,transactionHash}=receipt;
 const key=["revamp-public-tipping",scope.network,scope.protocolHash,scope.protocolCell?.outPoint?.txHash];
 const person=useCachedTipData<Map<string,PublicContributor>>([...key,"people"])?.get(memo.sender);
 // usePublicTipping refreshes the canonical history after confirmation. A receipt
 // alone has no block timestamp, so never substitute the time of this click.
 const history=useCachedTipData<PersonalTipEvent[]>([...key,"personal",memo.recipient,memo.proposalId]);
 const event=history?.find(entry=>entry.transactionHash===transactionHash&&entry.memo.proposalId===memo.proposalId&&entry.memo.sender===memo.sender&&entry.memo.recipient===memo.recipient);
 return <PersonalTipReceiptView
  title={receiptTitle} amount={amount} network={scope.network} transactionHash={transactionHash}
  at={event?.at} onClose={onClose}
  sender={{name:person?.address===sender&&person.name?.trim()||"You",address:sender}}
  recipient={{name:recipient.name?.trim()||"Anonymous",address:recipient.address}}
 />;
}

function TipDialog({scope,recipient,proposalId,proposalUnavailable,onClose,onConfirmed,onDirectTipSent,poolDeposit=false,account,opener}:DirectTipProps&{account:ReturnType<typeof useHeaderAccount>;opener:RefObject<HTMLElement|null>}){
 const {show,snackbar}=useRevampSnackbar();
 const {register}=usePendingTransactions();
 const signer=ccc.useSigner(),{open,wallet:connectedWallet}=ccc.useCcc(),queries=useQueryClient();
 const [assetId,setAssetId]=useState("ckb"),[amount,setAmount]=useState(""),[message,setMessage]=useState(""),[prepared,setPrepared]=useState<PersonalTipPrepared|null>(null);
 const [pending,setPending]=useState(()=>pendingTip(scope,account.lockHash));
 const proposal=Boolean(proposalId&&!poolDeposit);
 const [closed,setClosed]=useState(false);
 const [stage,setStage]=useState<SigningStage>("preparing");
 const blocked=proposal&&(proposalUnavailable||closed||recipient.lockHash===account.lockHash);
 const [walletOutcome,setWalletOutcome]=useState<"declined"|"unknown"|null>(null);
 const declined=walletOutcome==="declined";
 const [busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[confirmed,setConfirmed]=useState<PersonalTipReceipt|null>(null),[notice,setNotice]=useState<string|null>(null);
 const active=useRef(false),assets=personalTipAssets(scope),asset=assets.find(a=>a.id===assetId)??assets[0];
 const {saved}=pending,receipt=saved?.receipt;
 const payment=confirmed??receipt;
 const savedAsset=payment&&assets.find(a=>a.id===payment.memo.assetId);
 const savedAmount=payment&&savedAsset?`${formatRewardAmount(payment.memo.amount,savedAsset.decimals)} ${savedAsset.symbol}`:null;
 const sameTarget=Boolean(saved&&saved.poolDeposit===poolDeposit&&saved.receipt.memo.recipient===recipient.lock.hash()&&saved.receipt.memo.recipient===recipient.lockHash&&saved.address===recipient.address&&saved.receipt.memo.proposalId===(proposalId??null));
 const wallet=useQuery({queryKey:["personal-tip-wallet",scope.network,scope.protocolHash,account.address],enabled:Boolean(signer&&account.address&&!receipt&&!pending.error&&!confirmed),retry:false,queryFn:async()=>makeProfileReadScope(scope.client,scope.protocolCell,await signer!.getRecommendedAddressObj(),scope.network)});
 const balance=useQuery({queryKey:["personal-tip-balance",scope.network,scope.protocolHash,account.address,asset.id],enabled:Boolean(wallet.data&&!receipt&&!pending.error&&!confirmed),retry:false,refetchOnWindowFocus:false,queryFn:({signal})=>readPersonalTipBalance(wallet.data!,asset,signal)});
 useEffect(()=>{
  active.current=true;
  const refresh=(event:StorageEvent)=>{
   if(!account.lockHash||event.key!==null&&event.key!==personalTipReceiptKey(scope,account.lockHash))return;
   const next=pendingTip(scope,account.lockHash);
   setPending(next);
   if(next.saved)setWalletOutcome(null);
   setPrepared(null);setNotice(null);setError(null);
  };
  window.addEventListener("storage",refresh);
  return()=>{active.current=false;window.removeEventListener("storage",refresh);};
 },[scope,account.lockHash]);
 function update(action:()=>void){if(busy||receipt)return;action();setPrepared(null);setError(null);setNotice(null);setWalletOutcome(null);}
 async function run(action:()=>Promise<void>){
  if(busy)return;
  setStage("preparing");setBusy(true);setError(null);setNotice(null);
  try{await action();}
  catch(error){
   if(proposal&&error instanceof ProposalTipUnavailable){
    setPrepared(null);
    setClosed(error.closed);
   }
   if(proposal&&receipt&&!pendingTip(scope,account.lockHash).saved)setWalletOutcome("unknown");
   setError(error instanceof Error?error.message:"The tip could not be completed.");
  }
  finally{
   // A failed RPC can still leave a broadcast-attempted receipt. Read it back
   // before offering another action, even when submission threw.
   setPending(pendingTip(scope,account.lockHash));setBusy(false);
  }
 }
 async function check(){
  if(!receipt||!account.lockHash)return;
  setStage("confirming");
  if(!await confirmPersonalTip(scope,account.lockHash,receipt)){
   setNotice(receipt.memo.proposalId&&receipt.phase==="signed"
    ?"Six confirmations could not be verified. Your signature is still saved. Do not send a replacement."
    :"Awaiting six confirmations. No further signature is needed.");return;
  }
  if(!active.current)return;
  register(receipt.transactionHash,{label:saved?.poolDeposit?"Add funds":receipt.memo.proposalId?"Send personal tip":"Send direct tip"});
  if(sameTarget&&saved){
   setConfirmed(receipt);
   if(!poolDeposit&&!proposal&&savedAmount){
    const message=`Tip sent! ${savedAmount} transferred to ${recipient.name?.trim()||recipientAddress(saved.address)}.`;
    if(onDirectTipSent)onDirectTipSent(message);
    else show("success",message);
   }
   onConfirmed?.();
  }
  else{setPrepared(null);setNotice("Previous transaction confirmed. You can now review a new payment.");}
  void queries.invalidateQueries({predicate:q=>["profile-personal-tips","public-tip-pool-history","personal-tip-balance"].includes(String(q.queryKey[0]))&&q.queryKey[1]===scope.network&&q.queryKey[2]===scope.protocolHash||q.queryKey[0]==="revamp-public-tipping"&&q.queryKey[1]===scope.network&&q.queryKey[2]===scope.protocolHash&&["personal","pool"].includes(String(q.queryKey[4]))});
 }
 async function submit(savedReceipt:PersonalTipReceipt){
  if(!signer)return;
  setStage("submitting");
  await submitPersonalTip(scope,signer,savedReceipt);
  register(savedReceipt.transactionHash,{label:title});
  setNotice("Submitted. Check confirmation to continue.");
 }
 async function reviewOrSign(){
  if(!signer||!account.lockHash)return;
  if(readSavedPersonalTip(scope,account.lockHash))throw new Error("Check the previous transaction first.");
  if(!prepared){
   const next=await preparePersonalTip({scope,signer,recipient:recipient.lock,asset,amount,message,proposalId});
   setPrepared(next);return;
  }
  if(prepared.actor!==account.lockHash||prepared.memo.recipient!==recipient.lock.hash()||prepared.memo.proposalId!==(proposalId??null)||prepared.memo.assetId!==asset.id)throw new Error("The payment details changed. Review the transaction again.");
  let signed:PersonalTipReceipt|undefined;
  try{
   signed=await signPersonalTip(scope,signer,prepared,()=>setStage("wallet"));
   if(active.current){
    // Surface the signed receipt while the transport performs its final
    // checks. A saved signature alone is not evidence of submission.
    setPending(pendingTip(scope,account.lockHash));
    await submit(signed);
   }
  }catch(cause){
   if(!proposal||cause instanceof ProposalTipUnavailable)throw cause;
   const latest=pendingTip(scope,account.lockHash);
   if(latest.saved||latest.error)throw cause;
   // Only an explicit refusal before signing can return to the same review.
   // A storage error or ambiguous submission may follow a valid signature.
   setWalletOutcome(!signed&&walletRequestCanceled(cause)?"declined":"unknown");
  }
 }
 const title=saved&&!sameTarget?"Previous transaction":poolDeposit?"Add funds":proposalId?"Send personal tip":"Send direct tip";
 if(busy&&!receipt&&prepared)return <SigningProgress title={title} stage={stage}/>;
 if(pending.error)return <CommunityModal opener={opener} title="Previous transaction" onClose={onClose}><p role="alert" className={styles.error}>{pending.error}</p></CommunityModal>;
 if(saved&&receipt&&!confirmed){
  const destination=saved.poolDeposit?"Community tip pool":receipt.memo.proposalId?"Proposal recipient":"Direct tip recipient";
  const needsSubmit=receipt.phase==="signed";
  return <SigningProgress title={title} stage={needsSubmit?"submitting":busy?stage:"confirming"} txHash={receipt.transactionHash}
    paused={needsSubmit&&(!busy||stage==="confirming")} error={error} onClose={busy?undefined:onClose}
    detail={notice??(busy&&needsSubmit&&stage==="confirming"?"Checking the saved transaction…":
      !busy&&needsSubmit&&!blocked&&!error?"Signature saved. Check the payment before submission.":undefined)}>
   {!sameTarget&&<p className={styles.note}>This wallet has a different pending payment. Check it before starting a new one.</p>}
   <div className={styles.recipient}><small>{destination}</small>
    {sameTarget&&<strong>{recipient.name||"Anonymous"}</strong>}
    <span className={styles.address}>{recipientAddress(saved.address)}<CopyWallet value={saved.address}/></span>
   </div>
   <div className={styles.modalText}>
    {receipt.memo.proposalId&&<p>Proposal <a className={styles.textLink} href={`/revamp/tipping/${receipt.memo.proposalId}`}>{shortWallet(receipt.memo.proposalId)}</a></p>}
    <p>{savedAmount??`${receipt.memo.amount} base units · ${shortWallet(receipt.memo.assetId)}`}</p>
    <p>Transaction {shortWallet(receipt.transactionHash)}. {receipt.phase==="signed"?"Your signature is saved.":"Submission attempted. No further signature is needed."}</p>
    {!sameTarget&&receipt.phase==="signed"&&<p>{receipt.memo.proposalId?"Check the saved proposal tip before starting another payment.":"Return to the original payment to submit its saved signature."}</p>}
    {!savedAsset&&<p>This asset is no longer available. Only confirmation is possible.</p>}
   </div>
   {blocked&&sameTarget&&receipt.phase==="signed"&&<p className={styles.note}>This proposal is unavailable for new payments. No broadcast attempt is recorded for this signed tip. Keep the receipt and check its status. Do not send a replacement.</p>}
   <a className={styles.textLink} href={`https://pudge.explorer.nervos.org/transaction/${receipt.transactionHash}`} target="_blank" rel="noopener noreferrer">View transaction</a>
   <div className={styles.modalActions}>
    {sameTarget&&!blocked&&savedAsset&&receipt.phase==="signed"&&<RevampButton disabled={busy} onClick={()=>void run(()=>submit(receipt))}>Submit saved signature</RevampButton>}
    <RevampButton variant="secondary" loading={busy} onClick={()=>void run(check)}>Check confirmation</RevampButton>
   </div>
  </SigningProgress>;
 }
 if(proposal&&confirmed&&account.address)return <CommunityModal opener={opener} title={receiptTitle} hideHeader onClose={onClose}>
  <ProposalReceipt scope={scope} recipient={recipient} sender={account.address} receipt={confirmed}
   amount={savedAmount??`${confirmed.memo.amount} base units · ${shortWallet(confirmed.memo.assetId)}`} onClose={onClose}/>
 </CommunityModal>;
 if(walletOutcome==="unknown")return <CommunityModal opener={opener} title="Send personal tip" onClose={onClose}>
  <p role="alert" className={styles.error}>The wallet response could not be verified. Check your wallet activity before starting another tip.</p>
  {prepared&&<a className={styles.textLink} href={`https://pudge.explorer.nervos.org/transaction/${prepared.transaction.hash()}`} target="_blank" rel="noopener noreferrer">View transaction</a>}
 </CommunityModal>;
 if(blocked)return <CommunityModal opener={opener} title="Send personal tip" busy={busy} onClose={onClose}>
  <p role="alert" className={styles.error}>{error||"This proposal is unavailable for new payments. Refresh the proposal to check its status and recipient."}</p>
 </CommunityModal>;
 const reserve=wallet.data?ccc.CellOutput.from({lock:wallet.data.walletLock},"0x").capacity+100_000000n:0n;
 const rawMax=balance.data==null?null:asset.kind==="ckb"?balance.data>reserve?balance.data-reserve:0n:balance.data;
 const canSpend=rawMax!==null&&rawMax>0n&&!balance.error;
 const hasAmount=amount.trim()!==""&&!/^0+(?:\.0*)?$/.test(amount.trim());
 return <CommunityModal interactive={!confirmed} opener={opener} title={confirmed?poolDeposit?"Funds added":"Tip sent":poolDeposit?"Add funds":proposalId?"Send personal tip":"Send direct tip"} busy={busy} onClose={onClose}
  description={poolDeposit&&!prepared&&!confirmed?"Funds are added to the shared community tip pool.":undefined}>
  {(!poolDeposit || prepared || confirmed) && <div className={styles.recipient}><small>{poolDeposit?"Pool":"Recipient"}</small><strong>{recipient.name||"Anonymous"}</strong><span className={proposal ? styles.address+" "+tipStyles.proposalAddress : styles.address}>{recipientAddress(recipient.address,proposal)}<CopyWallet value={recipient.address}/></span></div>}
  {!account.isConnected?<><p className={styles.note}>Connect your wallet to {poolDeposit?"add funds":"send a tip"}.</p><RevampButton onClick={open}>Connect wallet</RevampButton></>:!account.lockHash?<p className={styles.note}>{account.error||"Checking wallet…"}</p>:confirmed?<>{snackbar&&<div className={styles.tipFeedback}>{snackbar}</div>}<p className={styles.success}>{poolDeposit?"Your funds are available in the community tip pool.":"Your tip has been sent to the recipient’s wallet."}</p><p className={styles.note}>{savedAmount??`${confirmed.memo.amount} base units · ${shortWallet(confirmed.memo.assetId)}`} · {shortWallet(confirmed.transactionHash)}</p><a className={styles.textLink} href={`https://pudge.explorer.nervos.org/transaction/${confirmed.transactionHash}`} target="_blank" rel="noopener noreferrer">View transaction</a><div className={styles.modalActions}><RevampButton onClick={onClose}>Done</RevampButton></div></>:<>
  <div className={styles.walletIdentity}>
   <span className={styles.tipWalletIcon} aria-hidden="true">
    {/joyid/i.test(connectedWallet?.name??"")?<span className={styles.tipJoyId}/>:<FigmaIcon name="wallet" size={24}/>}
   </span>
   <div>
    <small>{account.displayAddress??"Connected wallet"}{account.address&&<CopyWallet value={account.address}/>}</small>
    <strong>{balance.data!=null?`${formatRewardAmount(balance.data,asset.decimals).replace(/^\d+/, n=>BigInt(n).toLocaleString("en-US"))} ${asset.symbol}`:balance.isPending?"Loading balance…":"Balance unavailable"}</strong>
   </div>
  </div>
  <div className={`${styles.assetAmount} ${!poolDeposit?tipStyles.fields:""}`}>
   {!declined&&<label className={styles.formField}>Asset
    <span className={styles.tipAsset}>
     <FigmaIcon name={asset.kind==="ckb"?"ckb":"udt"} size={16}/>
     <RevampSelect triggerClassName={styles.tipAssetTrigger} contentClassName={styles.modalSelect+" "+tipStyles.assetOptions} label="Tip asset" value={asset.id} disabled={busy}
       onValueChange={value=>update(()=>{setAssetId(value);setAmount("");})} options={assets.map(a=>({value:a.id,label:a.symbol}))}/>
    </span>
   </label>}
   <label className={`${styles.formField} ${declined?tipStyles.singleAmount:""}`}>Amount{declined&&` (${asset.symbol})`}
    <div className={styles.amountWrap}>
     <RevampInput aria-label="Tip amount" inputMode="decimal" value={amount} disabled={busy} onChange={e=>update(()=>setAmount(e.target.value))}/>
     <button type="button" className={styles.max} disabled={busy||!canSpend} onClick={()=>update(()=>setAmount(formatRewardAmount(rawMax!,asset.decimals)))}>MAX</button>
    </div>
   </label>
   {rawMax===0n&&!balance.error?<p role="status" className={styles.note}>
     {asset.kind==="ckb" ? `No CKB is available after reserving ${formatRewardAmount(reserve,8)} CKB for change and fees.` : `No ${asset.symbol} is available in this wallet.`}
   </p>:proposal&&!declined&&<p>{assets.length===1 ? `Tip with ${asset.symbol} from your connected wallet.` : "Tip with CKB or any supported UDT in your connected wallet."}</p>}
  </div>
  {declined&&<div role="alert" className={tipStyles.declined}>
   <strong>Wallet request declined</strong>
   <p>The transaction wasn’t submitted. Try again when you’re ready.</p>
  </div>}
  {!poolDeposit&&!declined&&<label className={styles.formField}>Message (optional)<RevampTextarea aria-label="Tip message" maxLength={500} disabled={busy} placeholder={`Add a short note for ${recipient.name||"the recipient"}…`} value={message} onChange={e=>update(()=>setMessage(e.target.value))}/></label>}
  {prepared&&!declined&&<div className={styles.modalText}><p>Network: CKB Testnet</p><p>Network fee: {formatRewardAmount(prepared.fee,8)} tCKB</p>{asset.kind==="udt"&&<p>Recipient cell storage: {formatRewardAmount(prepared.recipientCapacity,8)} tCKB</p>}<p>{amount} {asset.symbol} will be sent to the recipient above.</p></div>}
  {balance.error&&<p role="alert" className={styles.error}>{balance.error.message}</p>}{error&&<p role="alert" className={styles.error}>{error}</p>}{notice&&<p role="status" className={styles.note}>{notice}</p>}
  <div className={styles.modalActions}>{declined?<RevampButton disabled={busy} onClick={()=>setWalletOutcome(null)}>Try again</RevampButton>:<RevampButton key={prepared?"ready":"input"} loading={busy} disabled={!hasAmount||!canSpend} onClick={()=>void run(reviewOrSign)}>{proposal||poolDeposit ? (prepared?"Continue to wallet":"Review transaction") : (prepared?"Confirm in wallet":"Continue to wallet")}</RevampButton>}</div>
  </>}
 </CommunityModal>;
}
