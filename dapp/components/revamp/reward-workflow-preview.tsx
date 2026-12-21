"use client";
import {useEffect,useRef,useState} from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import type {RewardScreen} from "@/lib/revamp/reward-preview-screens";
import {initialPreviewAwards,previewAwardText,previewCandidates,previewCsv,previewQuestTitles,type PreviewQuestAwards} from "@/lib/revamp/reward-preview-model";
import {previewApprovalCost,RewardFundingPreview} from "./reward-funding-preview";
import {formatRewardPreviewAmount as units} from "@/lib/revamp/reward-creation";
import {useRevampSnackbar} from "./snackbar";
import {FigmaIcon} from "./figma-icon";
import {useRevampTheme} from "./theme";
import {RevampButton,RevampInput,RevampTag} from "./ui";
import {RewardProfileBadgePreview} from "./reward-profile-badge-preview";
import {PreviewProfileIdentity, PreviewRewardPanels, usePreviewClaims} from "./reward-claims-preview";
import {PreviewRankings, PreviewWinnerList} from "./reward-preview-results";
import {RewardConclusionPreview} from "./reward-conclusion-preview";
import {RewardPreviewAvatar as Avatar,RewardPreviewSelect as RevampSelect,RewardPreviewField as Field,RewardPreviewFooter,RewardPreviewHeader,RewardPreviewModal as Modal,RewardPreviewTabs as Tabs} from "./reward-preview-ui";
import {ReviewQueueList, nextQueueSort, type QueueSort} from "./review-queue-list";
import evidence from "./submission-evidence.module.css";
import hero from "./contributor.module.css";
import styles from "./reward-workflow-preview.module.css";

// Local examples for the pending and approved review frames.
function sampleSubmission(name: string) {
  switch (name) {
    case "Fiber Builder": return {date:"Nov 17, 2026, 13:52", time:"2026-11-17 13:52", address:"ckt1…9x4k", event:"nevent1q…fiber-f-example",
      proof:"https://example.com/fiber-payment", answer:"We opened channels from Alice through Bob to Carol and shared the payment result."};
    case "Jade Lin": return {date:"Nov 17, 2026, 14:20", time:"2026-11-17 14:20", address:"ckt1…jade", event:"nevent1q…fiber-j-example",
      proof:"https://example.com/fiber-receipt", answer:"I compared the channel balances before and after the return payment."};
    case "Mina Chen": return {date:"Nov 18, 2026, 16:12", time:"2026-11-18 16:12", address:"ckt1…mina", event:"nevent1q…fiber-m-example",
      proof:"https://example.com/fiber-return", answer:"The return payment restored the channel balance apart from the routing fee."};
    default: return {date:"Nov 18, 2026, 16:12", time:"2026-11-18 16:12", address:"ckt1…e2p6", event:"nevent1q…fiber-example",
      proof:"https://example.com/fiber-transaction", answer:"Here is my transaction and a short note about the nodes used in my route."};
  }
}

const allApprovedKeys=["reviewer-ready","approved","review-complete","conclude-menu","conclude-without-winners"];
const initialFundKeys=["fund-approve","fund-multiple","fund-exact","fund-calculation"];
const endAt="2026-11-18T17:00",extendedAt="2026-11-25T17:00";
const dateLabel=(value:string)=>new Intl.DateTimeFormat("en-US",{timeZone:"Asia/Shanghai",month:"short",day:"numeric",year:"numeric",hour:"2-digit",minute:"2-digit",hour12:false}).format(new Date(`${value}:00+08:00`))+" (UTC+08:00)";
const badgeNames=["Telegram Verification","First Submission","First Quest Win"];
const badgeDescriptions=["Recognizes a verified Telegram account.","Recognizes your first quest submission.","Awarded when you win your first quest."];
const badgeAssets=["profile-telegram-80.svg","profile-first-submission-80.svg","reward-first-win.svg"];

function initialAwardsFor(key:string){
  const data = initialPreviewAwards(key !== "no-winners");
  const first = data[0];
  first.ranked = !["claim-unranked", "claim-complete", "unranked-results", "quest-results",
    "reviewer-results", "contributor-results", "points-results", "mainnet-results", "no-winners"].includes(key);
  if (key.startsWith("claim-") || key.startsWith("profile-")) first.placements[2].points = "150";
  if (key === "claim-complete") first.winners = previewCandidates.slice(0,1);
  if (first.ranked) first.winners = previewCandidates.slice(0,3);
  if (key === "ranked-results") first.placements.forEach(award => award.amount = award.points);
  if (key === "unranked-results") first.same = {...first.same, points:"500", amount:"500"};
  if (key === "quest-results") {
    data[1].winners = ["Noah Park"];
    data[1].same = {...data[1].same, points:"250", amount:"50"};
  }
  for (const quest of data) {
    for (const award of [quest.same,...quest.placements]) {
      if (key.includes("mainnet") || key === "profile-badge") award.asset = "ckb-mainnet";
      if (key.includes("points")) award.token = false;
    }
  }
  return data;
}
function fileDownload(name:string,body:string,type:string){const url=URL.createObjectURL(new Blob([body],{type})),anchor=document.createElement("a");anchor.href=url;anchor.download=name;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}

export function RewardWorkflowPreview({screen}:{screen:RewardScreen}){
 const key=screen.key,{portalContainer}=useRevampTheme();
 const conclusionButton = useRef<HTMLButtonElement>(null);
 const publishedExample = screen.view==="results" || screen.view==="profile";
 const showApproved = publishedExample || ["approved","review-complete","conclude-menu","conclude-without-winners"].includes(key);
 const [area,setArea]=useState<string>(screen.view==="wizard"?"review":screen.view==="badges"?(key==="achievement-registry"?"registry":"badges"):screen.view);
 const [tab,setTab]=useState(screen.view==="overview"?"Overview":publishedExample?"Results":"Submissions");
 const [deadline,setDeadline]=useState(key==="deadline-updated"?extendedAt:endAt),[newDeadline,setNewDeadline]=useState(extendedAt);
 const [pending,setPending]=useState<string[]>(screen.view==="wizard"||publishedExample||key.startsWith("reclaim")||allApprovedKeys.includes(key)?[]:key.includes("fund")||key==="insufficient"?["Noah Park","Mina Chen"]:["Noah Park"]);
 const [quest,setQuest]=useState("0"),[filter,setFilter]=useState(showApproved?"approved":"pending"),[selected,setSelected]=useState(showApproved?"":"Noah Park"),[expanded,setExpanded]=useState(true);
 const [dialog,setDialog]=useState<string|null>(key==="extend-modal"?"deadline":initialFundKeys.includes(key)?"fund":key==="reclaim-confirm"?"reclaim":key==="conclude-without-winners"?"no-winners":null);
 const [wizard,setWizard]=useState(screen.view==="wizard"),[notice,setNotice]=useState(""),[error,setError]=useState("");
 const [fundIds,setFundIds]=useState(["Noah Park"]),[walletRusd,setWalletRusd]=useState(25n*100_000_000n);
 const [concluded,setConcluded]=useState(publishedExample||["reclaim-ready","reclaim-confirm","reclaimed"].includes(key));
 const [fundingBalance,setFundingBalance]=useState(key==="reclaimed"||key==="insufficient"||initialFundKeys.includes(key)?0n:180000000000n),[rusdBalance,setRusdBalance]=useState(key==="fund-multiple"?200_000_000n:1000000000n),[walletBalance,setWalletBalance]=useState(50000000000n);
 const [reclaimed,setReclaimed]=useState(key==="reclaimed"),[awards,setAwards]=useState<PreviewQuestAwards[]>(()=>initialAwardsFor(key));
 const {claimed,added,claim,reset}=usePreviewClaims(key);
 const [claimTarget,setClaimTarget]=useState<string[]>([]);
 const [profileTab,setProfileTab]=useState("Rewards"),[badgeTab,setBadgeTab]=useState("Claimed"),[badges,setBadges]=useState(key==="badges"||key==="profile-badge"?[0,1,2]:[0,1]);
 const [badgeInfo,setBadgeInfo]=useState<number|null>(key==="profile-badge"?2:null),[achievement,setAchievement]=useState(2),[recordPage,setRecordPage]=useState(0),[menuOpen,setMenuOpen]=useState(key==="conclude-menu");
 const [published,setPublished] = useState<{quest:number; name:string} | null>(null);
 const [editingDeadline,setEditingDeadline]=useState(key==="edit-deadline");
 const contributor=key.startsWith("claim-")||screen.view==="profile";
 const readOnly=key==="reviewer-view"||key==="reviewer-results"||key==="contributor-results"||contributor;
 const viewer=key==="claim-second"?"Jade Lin":key==="claim-third"?"Noah Park":"Fiber Builder";
 const [displayName,setDisplayName]=useState(viewer);
 const participant = contributor || key==="contributor-results";
 const owner = !readOnly && !key.startsWith("reviewer-") && !["conclude-menu","conclude-without-winners"].includes(key);
 const multi=key==="fund-multiple"||key==="reviewer-edit";
 const fundingScenario=key==="insufficient"||initialFundKeys.includes(key);
 const approvedNames=["Fiber Builder",...(!fundingScenario?["Jade Lin"]:[]),...(!pending.includes("Noah Park")?["Noah Park"]:[]),...(!pending.includes("Mina Chen")&&fundingScenario?["Mina Chen"]:[])];
 const visibleRows=filter==="pending"?pending:approvedNames;
 const activeName=visibleRows.includes(selected)?selected:visibleRows[0];
 const submission=sampleSubmission(activeName);
 const [queueSort,setQueueSort]=useState<QueueSort>();
 const queueEntries=visibleRows.map(name=>{
   const item=sampleSubmission(name);
   return {name,key:name,title:item.address,submitted:item.date,timestamp:Date.parse(item.time.replace(" ","T")+":00+08:00")};
 });
 const simulation=(message:string)=>{setNotice(`Preview: ${message} No transaction was sent.`);setError("");};
 const applyApproval=(ids:string[])=>{
   const remaining=pending.filter(name=>!ids.includes(name));
   setPending(remaining);
   setDialog(null);
   setNotice("");
   setError("");
   if(!remaining.length && deadline===endAt){
     setFilter("approved");
     setSelected("");
     setExpanded(true);
   }
   showNotice("success",ids.length===1?"1 submission approved.":ids.length+" submissions approved.");
 };
 const approve=(ids:string[])=>{
   if(readOnly||!ids.length)return;
   const cost=previewApprovalCost(ids,key);
   if(fundingBalance<cost.ckb||rusdBalance<cost.rusd){
     setFundIds(ids);setDialog("fund");setError("");
   }else{
     setFundingBalance(value=>value-cost.ckb);
     setRusdBalance(value=>value-cost.rusd);
     applyApproval(ids);
   }
 };
 function confirmClaim(){
   claim(claimTarget);
   setDialog(null);
   setNotice("");
   showNotice("success","Reward claimed.");
   focusClaimSection();
 }
 const requestClaim=(ids:string[])=>{const available=ids.filter(id=>!claimed.includes(id));if(!available.length)return;setClaimTarget(available);setDialog("claim");};
 const finishConclusion=(data:PreviewQuestAwards[])=>{setAwards(data);setConcluded(true);setWizard(false);setDialog(null);setArea("results");setTab("Results");simulation("Campaign results published in this UI session.");};
 function focusClaimSection(){
   requestAnimationFrame(()=>document.querySelector<HTMLElement>("#revamp-main [data-claim-focus]")?.focus());
 }
 const showResults=()=>{setArea("results");setTab("Results");focusClaimSection();};
 const {show:showNotice,clear:clearNotice,snackbar}=useRevampSnackbar();
 useEffect(()=>{if(key==="approved")showNotice("success","1 submission approved.");
   if(key==="claim-complete")showNotice("success","Reward claimed.");},[key,showNotice]);
 const awardFor=(questIndex:number,name:string)=>awards[questIndex].ranked?awards[questIndex].placements[awards[questIndex].winners.indexOf(name)]:awards[questIndex].same;

 const reviewComplete = !readOnly && !concluded && deadline === endAt && !pending.length;
 const campaignHero=<header className={hero.hero}><div className={hero.stars} aria-hidden><img src="/assets/revamp/starlight.svg" alt=""/></div><div className={hero.heroInner}>
   <nav className={hero.breadcrumb} aria-label="Breadcrumb"><a href="?screen=campaigns">Campaigns</a><span>›</span><span>Build on CKB: Fiber Basics</span></nav><img className={hero.rabbit} src="/assets/revamp/contributor-logo.svg" alt=""/>
   <div className={hero.intro}><RevampTag pill tone={concluded?"violet":deadline!==endAt?"green":"neutral"}>{concluded?"Concluded":deadline!==endAt?"Active":"Submissions closed"}</RevampTag><div className={hero.introCopy}><h1>Build on CKB: Fiber Basics</h1><p className={hero.shortDescription}>Run a multi-hop payment on Fiber and share what you discover.</p></div><div className={hero.tags}><RevampTag tone="amber">Intermediate</RevampTag><RevampTag tone="cyan">Fiber</RevampTag><RevampTag tone="teal">Education</RevampTag></div></div>
   <div className={`${hero.banner} ${concluded?hero.bannerCustom:deadline!==endAt?hero.bannerOpen:hero.bannerClosed}`} role="status"><strong>{concluded?"Campaign results":deadline!==endAt?"Quest submissions are open":reviewComplete?"Submission review complete":"Quest submissions are closed"}</strong><span>{concluded?`Submissions closed on ${dateLabel(deadline)}.`:deadline!==endAt?`Submit each quest separately by ${dateLabel(deadline)}.`:reviewComplete?"You can extend the deadline until you conclude the campaign.":`The deadline was ${dateLabel(deadline)}.`}</span>{!readOnly&&!concluded&&<button className={styles.link} onClick={()=>{setDialog("deadline");setError("");}}>Extend deadline</button>}</div>
 </div></header>;

 const fundingPanel = <section className={styles.panel} aria-label="Unused quest funding">
   <h2>Unused quest funding</h2>
   <strong className={styles.bigNumber}>{reclaimed ? "0" : units(fundingBalance)} CKB</strong>
   <p className={styles.muted}>{reclaimed ? "All unused funding was reclaimed." : concluded
     ? "Available to reclaim on Testnet. Earned rewards stay reserved for contributors."
     : "Reclaim unused funds after you conclude the campaign."}</p>
   {concluded && !reclaimed && !readOnly && fundingBalance > 0n && (
     <RevampButton variant="secondary" onClick={()=>setDialog("reclaim")}>Reclaim unused funds</RevampButton>
   )}
 </section>;

 const overview=<div className={styles.overviewColumns}><section className={styles.description}>
   {editingDeadline?<section className={styles.panel}><h2>Edit campaign</h2><Field label="Campaign title"><RevampInput aria-label="Edit campaign title" defaultValue="Build on CKB: Fiber Basics"/></Field><Field label="End time (UTC+08:00)"><RevampInput aria-label="Edit campaign end time" type="datetime-local" value={newDeadline} onChange={event=>setNewDeadline(event.target.value)}/></Field>{error&&<p className={styles.error} role="alert">{error}</p>}<div className={styles.modalActions}><RevampButton variant="secondary" onClick={()=>setEditingDeadline(false)}>Cancel</RevampButton><RevampButton onClick={()=>{if(!newDeadline||newDeadline<=deadline){setError("Choose a deadline after the current end time.");return;}setDeadline(newDeadline);setEditingDeadline(false);simulation("Campaign deadline extended and submissions reopened.");}}>Save changes</RevampButton></div></section>:<>
   <h2>Description</h2><p>How do you pay someone when you don’t share a payment channel? In this campaign, you’ll run two independent Fiber nodes and send a real Testnet payment between them through Bottle, a public intermediary node. You’ll then reverse the payment direction to see how funds move between the two sides of each channel.</p><p>Use the interactive tutorial: <a href="#tutorial" className={styles.link}>Send a Multi-Hop Invoice Payment.</a></p><p>You can use the live demo directly in your browser, or download the project from the tutorial page and run it locally. Doing both is not required. The hosted demo and your local application use separate browser storage.</p><h3 id="tutorial">Send a multi-hop invoice payment</h3><ol><li>Prepare two independent browser nodes: Sender A and Receiver C.</li><li>Open or restore each node’s public channel with Bottle B.</li><li>Create an invoice on Receiver C for 1 CKB and send the payment from A.</li></ol><h3>Restore receiving liquidity</h3><p>Send 1 CKB back from Receiver C through Bottle B to Sender A. Inspect the liquidity in both channels and capture your results.</p><h3>Rewards</h3><p>Each quest lists its fixed rewards. Complete the tutorial activities and submit all required proof through CKBoost before the campaign deadline.</p><h2>Rules</h2><p>Must be in Build on CKB group.</p></>}
 </section><aside className={styles.sidebar}><section className={styles.panel}><div className={styles.statRow}><div><strong>2</strong><span>Total quests</span></div><div><strong>{pending.length+approvedNames.length}</strong><span>Submissions</span></div><div><strong>{pending.length+approvedNames.length}</strong><span>Participants</span></div></div><Field label="End time"><strong>{dateLabel(deadline)}</strong></Field><p className={styles.muted}>Created by Maya Chen</p>{!readOnly&&!concluded&&<RevampButton variant="secondary" onClick={()=>{setEditingDeadline(true);}}>Edit campaign</RevampButton>}{!participant&&<RevampButton onClick={()=>{setArea("review");setTab("Submissions");}}>Review submissions</RevampButton>}</section>{owner&&(key.startsWith("reclaim")||concluded)&&fundingPanel}</aside></div>;

 const review=<section className={styles.reviewWorkspace}>
   <div className={styles.reviewToolbar}><RevampSelect label="Review quest" value={quest} options={[{value:"0",label:"Quest 1"},{value:"1",label:"Quest 2"}]} onValueChange={value=>{setQuest(value);setSelected("");setQueueSort(undefined);}}/><RevampButton variant="secondary" aria-pressed={filter==="pending"} className={filter==="pending"?styles.active:undefined} onClick={()=>setFilter("pending")}>Pending review ({pending.length})</RevampButton><RevampButton variant="secondary" aria-pressed={filter==="approved"} className={filter==="approved"?styles.active:undefined} onClick={()=>setFilter("approved")}>Approved ({approvedNames.length})</RevampButton>{reviewComplete&&<DropdownMenu.Root open={menuOpen} onOpenChange={setMenuOpen}><DropdownMenu.Trigger asChild><RevampButton ref={conclusionButton}>Conclude campaign <span aria-hidden>▾</span></RevampButton></DropdownMenu.Trigger><DropdownMenu.Portal container={portalContainer??undefined}><DropdownMenu.Content className={styles.menu} align="end"><DropdownMenu.Item onSelect={()=>setWizard(true)}>Select winners</DropdownMenu.Item><DropdownMenu.Item onSelect={()=>setDialog("no-winners")}>Conclude without winners</DropdownMenu.Item></DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>}</div>
   <article className={styles.reviewCard}><div className={styles.reviewCardHeading}><button className={styles.disclosure} aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}><span>{expanded?"▾":"▸"}</span><span><strong>Quest {Number(quest)+1} · {previewQuestTitles[Number(quest)]}</strong><small>{pending.length} pending · {approvedNames.length} approved</small></span></button><div className={styles.actions}><DropdownMenu.Root><DropdownMenu.Trigger asChild><RevampButton variant="secondary">Export Quest {Number(quest)+1} ▾</RevampButton></DropdownMenu.Trigger><DropdownMenu.Portal container={portalContainer??undefined}><DropdownMenu.Content className={styles.menu} align="end"><DropdownMenu.Item onSelect={()=>fileDownload(`quest-${Number(quest)+1}-submissions.csv`,previewCsv([["Contributor","Status","Submitted at"],...[...approvedNames,...pending].map(name=>[name,pending.includes(name)?"Pending":"Approved",sampleSubmission(name).time+" UTC+08:00"])]),"text/csv")}>CSV</DropdownMenu.Item><DropdownMenu.Item onSelect={()=>fileDownload("submissions.md",`# Quest ${Number(quest)+1}\n\n`+[...approvedNames,...pending].map(name=>`- ${name}: ${pending.includes(name)?"Pending":"Approved"}`).join("\n"),"text/markdown")}>Markdown</DropdownMenu.Item></DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>{!readOnly&&filter==="pending"&&pending.length>0&&<RevampButton onClick={()=>approve(pending)}>Approve {pending.length} submission{pending.length===1?"":"s"}</RevampButton>}</div></div>
   {expanded&&<div className={styles.reviewSplit}>
     {visibleRows.length ? <ReviewQueueList entries={queueEntries} selectedKey={activeName} sharedOffset="UTC+08:00"
       onSelect={setSelected} sort={queueSort} onSort={field=>setQueueSort(current=>nextQueueSort(current,field))}/>
       : <div className={styles.empty}><strong>No pending submissions</strong>
         <button className={styles.link} onClick={()=>setFilter("approved")}>View approved submissions</button></div>}
     {activeName?<div className={styles.evidence}><div className={styles.evidenceIdentity}><Avatar name={activeName}/><div><strong>{activeName}</strong><p className={styles.muted}>{submission.address}</p></div><div className={styles.submissionStatus}><RevampTag pill tone={filter==="pending"?"amber":"green"}>{filter==="pending"?"Pending review":"Approved"}</RevampTag><small>Submitted {submission.date} (UTC+08:00)</small></div></div><section className={styles.response}><div className={styles.responseTitle}><div><small>Quest {Number(quest)+1}</small><h3>{previewQuestTitles[Number(quest)]}</h3></div><span className={styles.rewardChip}><FigmaIcon name="trophy" size={16}/>100 points <FigmaIcon name="ckb" size={16}/>100 CKB {multi&&"· "+units(previewApprovalCost([activeName],key).rusd)+" RUSD"}</span></div><h3>Subtask responses</h3>{[
       ["Your Telegram handle","Join the Build on CKB group and share your Telegram handle. Membership is required for prizes.","@fiber","Social"],
       ["Proof of tutorial activities","Share a public link to screenshots of the multi-hop payment and the return payment.",submission.proof,"Link"],
       ["Explain the liquidity change","Describe how liquidity changed in both channels and note any fees.",submission.answer,"Text"],
       ["Your personal reflection","Reflect on at least three of these topics: learning, challenges, applications, or improvements.","The tutorial helped me understand how multi-hop payments shift liquidity. Comparing balances after the return payment made the routing fee easier to see.","Text"],
     ].map(([title,instructions,value,type],index)=><div className={styles.responseField} key={title}><span className={styles.number}>{String(index+1).padStart(2,"0")}</span><div><div className={styles.between}><h4>{title}</h4><RevampTag>{type}</RevampTag></div><p className={styles.muted}>{instructions}</p><div className={evidence.answer} data-long={index>=2||undefined}>{value}</div></div></div>)}</section><section className={styles.nostr}><div className={styles.actions}><strong>Nostr evidence</strong><RevampTag tone="green" pill>Sample evidence</RevampTag></div><Field label="Event ID"><div className={styles.inline}><code className={evidence.answer}>{submission.event}</code><RevampButton variant="secondary" size="small" onClick={()=>setDialog("evidence")}>View evidence</RevampButton></div></Field></section>{!readOnly&&filter==="pending"&&<div className={styles.modalActions}><RevampButton variant="secondary" onClick={()=>approve([activeName])}>Approve</RevampButton></div>}</div>:<div className={styles.empty}>Select another quest or view approved submissions.</div>}
   </div>}</article>
   {key==="feedback"&&<section className={styles.panel}><h2>Approval and funding feedback</h2>{["Submission approved","Rewards topped up","Insufficient wallet balance","Approval cancelled","Unable to complete approval"].map(message=><button className={styles.feedbackButton} key={message} onClick={()=>simulation(message+".")}>{message}</button>)}</section>}
 </section>;

 const rankings=<PreviewRankings viewer={key==="contributor-results"?viewer:undefined}/>;
 const winnerList=<PreviewWinnerList awards={awards} claimedBy={claimed.includes("winner")?viewer:undefined}
   addressOf={name=>sampleSubmission(name).address} onView={(quest,name)=>setPublished({quest,name})}/>;

 const myRank=awards[0].ranked?awards[0].winners.indexOf(viewer):-1;
 const placement=["1st","2nd","3rd"][myRank];
 const crown=["gold","silver","bronze"][myRank]??"violet";
 const myAward=awardFor(0,awards[0].winners.includes(viewer)?viewer:awards[0].winners[0]??"Fiber Builder");
 const claimCelebration=contributor&&awards[0].winners.includes(viewer)&&<section className={styles.celebration} data-rank={crown}>
  <img src={`/assets/revamp/reward-${crown}.svg`} alt={placement?`${placement} place crown`:"Winner crown"}/>
  <div>
   <div className={styles.between}>
    <div className={styles.awardTitle}>
     <h2 tabIndex={-1} data-claim-focus>{placement?`You won ${placement} place!`:"You’re a quest winner!"}</h2>
     <p>Quest 1 · {previewQuestTitles[0]}</p>
    </div>
    {claimed.includes("winner")?<RevampTag pill tone="green">{myAward.asset==="ckb-mainnet"?"Points claimed":"Claimed"}</RevampTag>:
     <RevampButton onClick={()=>requestClaim(["winner"])}>{myAward.asset==="ckb-mainnet"&&myAward.token?"Claim points":"Claim winner rewards"}</RevampButton>}
   </div>
   <strong>{previewAwardText(myAward)}</strong>
   {myAward.token&&myAward.asset==="ckb-mainnet"&&<p>Mainnet CKB is paid separately by the organizer.</p>}
  </div>
 </section>;

 const results=<>
   <div className={styles.stats}>
     <div><span>Total quests</span><strong>{awards.length}</strong></div>
     <div><span>Submissions</span><strong>{approvedNames.length+pending.length}</strong></div>
     <div><span>Participants</span><strong>{approvedNames.length+pending.length}</strong></div>
   </div>
   {claimCelebration}
   <div className={owner?styles.resultColumns:undefined}>
     <div className={styles.resultBody}><div className={styles.resultSingle}>{winnerList}</div>{rankings}</div>
     {owner&&fundingPanel}
   </div>
   {contributor&&<RevampButton variant="secondary" onClick={()=>{clearNotice();setNotice("");setProfileTab("Rewards");setArea("profile");focusClaimSection();}}>Manage reward claims</RevampButton>}
 </>;

 const claimRows=[{id:"quest",title:previewQuestTitles[0],source:"Quest reward",points:"100",token:"100 CKB"},{id:"winner",title:"Build on CKB: Fiber Basics",source:placement?`Winner bonus · ${placement} place`:"Winner bonus",points:myAward?.points??"500",token:`${myAward?.amount??"200"} CKB`}];
 const mainnet=key==="profile-mainnet"||key==="profile-badge"||key==="mainnet-results";
 const badgePopover=key==="profile-badge"&&area==="profile";
 const profile=<div className={styles.profilePage}><h1>My profile</h1><div className={styles.profileColumns}><aside className={styles.profileSidebar}><PreviewProfileIdentity name={displayName} onRename={setDisplayName}
   points={(1240n+claimRows.reduce((total,row)=>added.includes(row.id)?total+BigInt(row.points||"0"):total,0n)).toLocaleString("en-US")}/><hr/><h3>Achievements</h3><div className={styles.badgeIcons}>{badges.map(index=>badgePopover?
   <RewardProfileBadgePreview key={index} index={index} name={badgeNames[index]} description={badgeDescriptions[index]} open={badgeInfo===index} onOpenChange={open=>setBadgeInfo(current=>open?index:current===index?null:current)}/>:
   <button key={index} aria-label={`View ${badgeNames[index]} badge`} onClick={()=>setBadgeInfo(index)}><img src={`/assets/revamp/${badgeAssets[index]}`} alt={badgeNames[index]}/></button>)}</div><button className={styles.link} onClick={()=>{setBadgeInfo(null);setArea("badges");setBadgeTab("Claimable");}}>View claimable badges</button></aside><div className={styles.profileContent}><Tabs label="Profile sections" counts={{Rewards:claimRows.length-claimed.length}} values={["Campaigns","Activities","Rewards"]} value={profileTab} onChange={setProfileTab}/>{profileTab==="Rewards"?<>
   <PreviewRewardPanels rows={claimRows} mainnet={mainnet} claimed={claimed} onClaim={requestClaim}
     onResults={showResults} onRecord={()=>setDialog("sample-record")}/>
 </>:<section className={styles.panel}><h2>{profileTab==="Campaigns"?"Participated campaigns":"Recent activity"}</h2><button className={styles.link} onClick={showResults}>Build on CKB: Fiber Basics</button><p className={styles.muted}>{profileTab==="Campaigns"?"2 quests · Campaign concluded":"Submitted a quest response and earned campaign Points."}</p></section>}</div></div></div>;

 const badgePage=<div className={styles.badgePage}><nav className={styles.breadcrumb}><button className={styles.link} onClick={()=>setArea("profile")}>My profile</button><span>›</span><span>Badges</span></nav><h1>Platform badges</h1><p>Claim badges for your platform milestones. Claimed badges appear on your profile.</p><div className={styles.pills}>{["Claimable","Claimed"].map(value=><button key={value} aria-pressed={badgeTab===value} onClick={()=>setBadgeTab(value)}>{value} ({value==="Claimed"?badges.length:3-badges.length})</button>)}</div>{badgeNames.map((name,index)=>(badgeTab==="Claimed"?badges.includes(index):!badges.includes(index))&&<section className={styles.badgeRow} key={name}><button className={styles.badgeArt} aria-label={`View ${name} badge`} onClick={()=>setBadgeInfo(index)}><img src={`/assets/revamp/${badgeAssets[index]}`} alt=""/></button><div><h2>{name}</h2><p className={styles.muted}>{badges.includes(index)?"Claimed · Nov 18, 2026, 09:25 (UTC+08:00)":index===2?"Awarded when you win your first quest.":index===1?"Submit your first quest response.":"Verify your Telegram account."}</p></div>{badges.includes(index)?<span className={styles.success}>☑ Claimed</span>:<RevampButton onClick={()=>{setBadges(previous=>[...previous,index]);simulation(`${name} badge claimed in this UI session.`);}}>Claim badge</RevampButton>}</section>)}{badgeTab==="Claimable"&&badges.length===3&&<div className={styles.empty}><h2>No claimable badges</h2><p>You have claimed all available platform badges.</p></div>}</div>;

 const registry=<div className={styles.registryPage}><RevampTag tone="magenta" pill>Platform Admin</RevampTag><h1>Rewards & Recognition</h1><p className={styles.muted}>View published achievements, recorded claims, and leaderboard rewards.</p><Tabs label="Admin sections" values={["Overview","Campaigns","Users","Tipping","Rewards & Recognition"]} value="Rewards & Recognition" onChange={value=>{if(value!=="Rewards & Recognition")simulation(`${value} is outside this Reward preview.`);}}/><div className={styles.registryColumns}><section className={styles.panel}><div className={styles.between}><h2>Achievement</h2><span>Claims</span></div>{[2,0,1].map(index=><button key={index} className={styles.registryRow} aria-pressed={achievement===index} onClick={()=>{setAchievement(index);setRecordPage(0);}}><strong>{badgeNames[index]}</strong><span>{index===2?50:index===0?12:0}</span></button>)}</section><section className={styles.panel}><img className={styles.registryBadge} src={`/assets/revamp/${badgeAssets[achievement]}`} alt=""/><h2>{badgeNames[achievement]}</h2><h3>Description</h3><p>{achievement===2?"Awarded when you win your first quest.":achievement===1?"Recognizes your first quest submission.":"Recognizes a verified Telegram account."}</p><h3>Recorded claims ({achievement===2?50:achievement===0?12:0})</h3><p className={styles.muted}>Eligible users claim achievements from their dashboard.</p>{achievement===1?<p className={styles.empty}>No recorded claims yet.</p>:<><div className={styles.tableScroll}><table><thead><tr><th>User</th><th>Claimed (UTC+08:00)</th><th>Claim transaction ID</th></tr></thead><tbody>{Array.from({length:4},(_,index)=>{const name=["Fiber Builder","Cell Explorer","Script Lab","Sam Rivera"][(index+recordPage)%4];return <tr key={index}><td><span className={styles.person}><Avatar name={name}/><span><strong>{name}</strong><small>ckt1…9x4k</small></span></span></td><td>Nov {18-recordPage}, 2026, 09:18</td><td><button className={styles.link} onClick={()=>setDialog("sample-record")}>0x91b3fe…a62d</button></td></tr>;})}</tbody></table></div><div className={styles.between}><span className={styles.muted}>Sample records · Page {recordPage+1}</span><div className={styles.actions}><RevampButton variant="secondary" size="small" disabled={!recordPage} onClick={()=>setRecordPage(recordPage-1)}>Previous</RevampButton><RevampButton variant="secondary" size="small" disabled={recordPage>=2} onClick={()=>setRecordPage(recordPage+1)}>Next</RevampButton></div></div></>}</section></div></div>;

 return <div className={styles.shell} data-claim-results={contributor&&area==="results"||undefined} data-claim-view={contributor||area==="results"||area==="profile"||undefined}><RewardPreviewHeader/><main id="revamp-main">{["profile","badges","registry"].includes(area)?null:campaignHero}<div className={styles.workspace}>
   {notice&&<div className={styles.toast} role="status"><span>{notice}</span><button aria-label="Dismiss message" onClick={()=>setNotice("")}>×</button></div>}
   {area==="profile"?profile:area==="badges"?badgePage:area==="registry"?registry:<><Tabs label="Campaign sections" values={concluded?(participant?["Overview","Quests","Results"]:["Overview","Quests","Submissions","Results"]):["Overview","Quests","Submissions"]} value={tab} onChange={value=>{setTab(value);setArea(value==="Overview"?"overview":value==="Quests"?"quests":value==="Results"?"results":"review");}}/>{area==="overview"?overview:area==="results"?results:area==="quests"?<div className={styles.quests}>{previewQuestTitles.map((title,index)=><section className={styles.panel} key={title}><div className={styles.between}><h2>Quest {index+1} · {title}</h2><RevampTag tone="green">Easy</RevampTag></div><p>Complete the tutorial activities and share your transaction proof.</p><span className={styles.rewardChip}>100 Points · 100 CKB ({mainnet?"Mainnet":"Testnet"})</span>{!participant&&<RevampButton variant="secondary" onClick={()=>{setQuest(String(index));setTab("Submissions");setArea("review");}}>View submissions</RevampButton>}</section>)}</div>:review}</>}
   {contributor&&added.length>0&&<button className={styles.resetPreview} onClick={()=>{reset();clearNotice();}}>Reset preview claims</button>}
 </div>{snackbar}</main><RewardPreviewFooter/>
 {wizard&&<RewardConclusionPreview returnFocusRef={conclusionButton} screen={screen} approvedNames={screen.view==="wizard"?previewCandidates:approvedNames} onClose={()=>setWizard(false)} onConclude={finishConclusion}/>}
 {dialog==="deadline"&&<Modal layout="deadline" title="Extend deadline" description="Extending the deadline reopens submissions. Approved submissions and draft awards are kept." onClose={()=>{setDialog(null);setError("");}}><div className={styles.twoColumns}><Field label="Current start time"><span>Nov 16, 2026 at 09:00 (UTC+08:00)</span></Field><Field label="Current end time"><span>{dateLabel(deadline)}</span></Field></div><Field label="New deadline"><RevampInput type="datetime-local" aria-label="New deadline" value={newDeadline} onChange={event=>{setNewDeadline(event.target.value);setError("");}}/></Field>{error&&<p role="alert" className={styles.error}>{error}</p>}<div className={styles.modalActions}><RevampButton onClick={()=>{if(!newDeadline||newDeadline<=deadline){setError("Choose a deadline after the current end time.");return;}setDeadline(newDeadline);setDialog(null);simulation("Deadline extended and submissions reopened.");}}>Extend & reopen</RevampButton></div></Modal>}
 {dialog==="fund"&&<RewardFundingPreview screen={key} pending={pending} selected={fundIds}
   pool={{ckb:fundingBalance,rusd:multi?rusdBalance:0n}} wallet={{ckb:walletBalance,rusd:walletRusd}}
   onClose={()=>{setDialog(null);setError("");}}
   onApprove={(topUp,remaining)=>{
     setFundingBalance(remaining.ckb);
     setWalletBalance(value=>value-topUp.ckb);
     if(multi){
       setRusdBalance(remaining.rusd);
       setWalletRusd(value=>value-topUp.rusd);
     }
     applyApproval(fundIds);
   }}/>}
 {dialog==="reclaim"&&<Modal layout="compact" title="Reclaim unused funds" description="Earned rewards stay reserved for contributors." onClose={()=>setDialog(null)}><section className={styles.suggested}><strong>{units(fundingBalance)} CKB (Testnet)</strong><p>Returns to the funding wallet · ckt1…9x4k</p></section><div className={styles.modalActions}><RevampButton variant="secondary" onClick={()=>setDialog(null)}>Cancel</RevampButton><RevampButton disabled={!concluded||reclaimed||fundingBalance===0n} onClick={()=>{setReclaimed(true);setFundingBalance(0n);setDialog(null);simulation("Unused funding reclaimed. Contributor rewards stay reserved.");}}>Reclaim funds</RevampButton></div></Modal>}
 {dialog==="no-winners"&&<Modal returnFocusRef={conclusionButton} layout="compact" title="Conclude without winners?" description="This will publish the campaign results with no winners. Contributors can still claim rewards they’ve already earned. Once concluded, the campaign can’t be edited." onClose={()=>setDialog(null)}><div className={styles.modalActions} data-confirm-no-winners><RevampButton variant="secondary" onClick={()=>setDialog(null)}>Cancel</RevampButton><RevampButton onClick={()=>finishConclusion(initialPreviewAwards(false))}>Conclude without winners</RevampButton></div></Modal>}
 {dialog==="claim"&&<Modal title={claimTarget.length>1?"Claim all rewards":"Claim rewards"} description="Review the rewards included in this local preview." onClose={()=>setDialog(null)}>{claimTarget.map(id=><div className={styles.claimLine} key={id}><strong>{claimRows.find(row=>row.id===id)?.title}</strong><small>{claimRows.find(row=>row.id===id)?.source}</small><p>{claimRows.find(row=>row.id===id)?.points} Points{!mainnet?` + ${claimRows.find(row=>row.id===id)?.token} (Testnet)`:""}</p></div>)}{mainnet&&<p className={styles.info}>Mainnet CKB is excluded. The organizer pays that prize separately.</p>}<div className={styles.modalActions}><RevampButton variant="secondary" onClick={()=>setDialog(null)}>Cancel</RevampButton><RevampButton onClick={()=>{confirmClaim();}}>Simulate claim</RevampButton></div></Modal>}
 {dialog==="evidence"&&<Modal title="Nostr evidence" description="Public example response for UI review. No relay is contacted." onClose={()=>setDialog(null)}><pre className={styles.code}>{JSON.stringify({kind:"quest-submission-example",contributor:activeName,quest:Number(quest)+1,event:submission.event,content:submission.answer},null,2)}</pre></Modal>}
 {published&&<Modal wide title={`${published.name} · Published submission`} description="Read-only example of the submission attached to this winner." onClose={()=>setPublished(null)}>
   <section className={styles.panel}>
     <h3>{previewQuestTitles[published.quest]}</h3>
     <p>{sampleSubmission(published.name).address}</p>
     <p>Proof: {sampleSubmission(published.name).proof}</p>
     <p>{sampleSubmission(published.name).answer}</p>
   </section>
 </Modal>}
 {dialog==="sample-record"&&<Modal title="Sample transaction record" description="This is a design example, not a live transaction or an explorer link." onClose={()=>setDialog(null)}><p>Use this record to review the history layout. No transaction was created by this preview.</p></Modal>}
 {badgeInfo!==null&&!badgePopover&&<Modal title={badgeNames[badgeInfo]} description={badgeDescriptions[badgeInfo]} onClose={()=>setBadgeInfo(null)}><img className={styles.badgeDetailArt} src={`/assets/revamp/${badgeAssets[badgeInfo]}`} alt=""/><p className={styles.muted}>{badges.includes(badgeInfo)?"Claimed · Nov 18, 2026, 09:25 (UTC+08:00)":"Eligible to claim in this sample UI."}</p><RevampButton disabled={badges.includes(badgeInfo)} onClick={()=>{setBadges(previous=>[...previous,badgeInfo]);simulation(`${badgeNames[badgeInfo]} badge claimed in this UI session.`);setBadgeInfo(null);}}>{badges.includes(badgeInfo)?"Claimed":"Claim badge"}</RevampButton></Modal>}
 </div>;
}
