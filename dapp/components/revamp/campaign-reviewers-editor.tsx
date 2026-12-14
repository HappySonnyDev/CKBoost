"use client";
import {useEffect,useId,useRef,useState}from"react";
import {ccc}from"@ckb-ccc/connector-react";
import {changeCampaignReviewers,reviewerDraft,decodeCampaignReviewers,REVIEWER_QA_PROTOCOL,type CampaignReviewer}from"@/lib/revamp/reviewer-access";
import {RevampButton,RevampInput,RevampSelect,RevampTag}from"./ui";
import styles from"./reward-reviewer-invitation.module.css";

export function CampaignReviewersEditor({words,original,client,disabled=false,onChange}:{words:string[];original:string[];client:ccc.Client;disabled?:boolean;onChange:(words:string[])=>void}){
 const [method,setMethod]=useState("address"),[identifier,setIdentifier]=useState(""),[permission,setPermission]=useState<"view"|"edit">("view"),[error,setError]=useState(""),[notice,setNotice]=useState(""),[resolving,setResolving]=useState(false),[undo,setUndo]=useState<string[]|null>(null);
 const id=useId(),input=useRef<HTMLInputElement>(null);
 const active=useRef(true),generation=useRef(0),locked=useRef(disabled);locked.current=disabled;
 useEffect(()=>{active.current=true;return()=>{active.current=false;generation.current++;};},[client]);
 const rows=reviewerDraft(words),legacy=decodeCampaignReviewers(words,REVIEWER_QA_PROTOCOL).version===1;
 const set=(next:Pick<CampaignReviewer,"lock"|"permission">[])=>{setError("");setNotice("");onChange(changeCampaignReviewers(original,next));};
 const detectedMethod=(value:string)=>/^0x/i.test(value.trim())?"hash":/^(ckt|ckb)1/i.test(value.trim())?"address":null;
 const cancelResolution=()=>{generation.current++;setResolving(false);setError("");setNotice("");};
 async function invite(){
  if(disabled||resolving)return;const version=++generation.current;setResolving(true);setError("");setNotice("");
  try{
   const value=identifier.trim(),kind=detectedMethod(value)??method;setMethod(kind);
   let lock:string;
   if(kind==="hash"){
    if(!/^0x[0-9a-f]{64}$/i.test(value)||/^0x0{64}$/i.test(value))throw Error("Enter a complete, nonzero 32-byte lock hash starting with 0x.");
    lock=value.toLowerCase();
   }else{
    if(!value.startsWith("ckt1"))throw Error("Enter a complete Testnet CKB address starting with ckt1, or a 32-byte lock hash.");
    try{lock=(await ccc.Address.fromString(value,client)).script.hash();}catch{throw Error("This Testnet CKB address is invalid. Paste the full address or use its lock hash.");}
   }
   if(!active.current||generation.current!==version||locked.current)return;
   if(rows.some(r=>r.lock===lock))throw Error("This wallet is already a reviewer.");
   set([...rows,{lock,permission}]);setIdentifier("");setPermission("view");setUndo(null);
   setNotice("Reviewer added to pending changes. Review and sign to send the invitation.");
  }catch(e){if(active.current&&version===generation.current){setError(e instanceof Error?e.message:"Unable to resolve the reviewer.");input.current?.focus();}}
  finally{if(active.current&&version===generation.current)setResolving(false);}
 }
 return <section className={styles.panel} aria-label="Campaign permissions"><div className={styles.heading}><h2>Campaign permissions</h2><p>Invite reviewers and choose what they can do in this campaign.</p></div>
  {!disabled&&<form className={styles.invitation} onSubmit={e=>{e.preventDefault();void invite();}}>
   <div className={styles.field}><span>Input method</span><RevampSelect label="Reviewer input method" value={method} options={[{value:"address",label:"CKB address"},{value:"hash",label:"Lock hash"}]} onValueChange={v=>{cancelResolution();setMethod(v);}}/></div>
   <div className={styles.field}><label htmlFor={`${id}-identifier`}>Reviewer {method==="address"?"CKB address":"lock hash"}</label><RevampInput ref={input} id={`${id}-identifier`} aria-label="Reviewer address or lock hash" aria-invalid={Boolean(error)} aria-describedby={error?`${id}-error`:undefined} value={identifier} onChange={e=>{cancelResolution();setIdentifier(e.target.value);const kind=detectedMethod(e.target.value);if(kind)setMethod(kind);}} autoComplete="off" spellCheck={false}/>{error&&<p id={`${id}-error`} role="alert" className={styles.error}>{error}</p>}</div>
   <div className={styles.field}><span>Permission</span><RevampSelect label="Invitation permission" value={permission} options={[{value:"view",label:"View"},{value:"edit",label:"Edit"}]} onValueChange={v=>{cancelResolution();setPermission(v as "view"|"edit");}}/></div>
   <RevampButton type="submit" className={styles.invite} disabled={!identifier.trim()} loading={resolving}>Add reviewer</RevampButton>
  </form>}
  {notice&&<p role="status" className={styles.notice}>{notice}</p>}
  <p>View: view campaign details, quests and export submissions.</p><p>Edit: also edit campaign settings, extend deadlines, approve submissions, fund rewards and conclude the campaign. Reviewer management stays with the owner and platform admins.</p>
  <h3>Current reviewers</h3><div className={styles.list}>{rows.length?rows.map((r,index)=><div className={styles.reviewer} key={r.lock} role="group" aria-label={`Reviewer ${index+1}`}>
   <div className={styles.identity}><span className={styles.avatar} aria-hidden="true">{index+1}</span><div><strong>Reviewer {index+1}</strong><p title={r.lock}>{r.lock.slice(0,12)}…{r.lock.slice(-8)}</p><RevampTag pill tone={r.accepted?"green":"amber"}>{legacy?"Legacy reviewer":r.accepted?"Accepted":"Pending acceptance"}</RevampTag></div></div>
   <div className={styles.reviewerPermission}><RevampSelect label={`Permission for reviewer ${index+1}`} value={r.permission} disabled={disabled} options={[{value:"view",label:"View"},{value:"edit",label:"Edit"}]} onValueChange={permission=>{set(rows.map(p=>p.lock===r.lock?{...p,permission:permission as "view"|"edit"}:p));setUndo(null);}}/></div>
   {!disabled&&<RevampButton variant="secondary" onClick={()=>{setUndo([...words]);set(rows.filter(p=>p.lock!==r.lock));}} aria-label={`Remove reviewer ${index+1}`}>Remove</RevampButton>}
  </div>):<p>No reviewers yet.</p>}</div>
  {legacy&&rows.length>0&&<p>Saving changes converts the legacy list to View/Edit invitations. All reviewers will need to accept their new permission.</p>}
  <p>New invitations and changed permissions require the invited wallet's acceptance.</p>
  {undo&&!disabled&&<p role="status">Reviewer removed from these pending changes. <button type="button" onClick={()=>{onChange(undo);setUndo(null);}}>Undo</button></p>}
 </section>;
}
