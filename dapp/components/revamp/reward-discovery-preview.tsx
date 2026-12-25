"use client";
import {useRef,useState} from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {newRewardCreationQuest, readRewardCreationDraft, rewardCreationExample, type RewardCreationDraft} from "@/lib/revamp/reward-creation";
import type {RewardScreen} from "@/lib/revamp/reward-preview-screens";
import {darkSurfaceStyle} from "./tokens";
import {ClearFiltersButton,RevampButton,RevampInput,RevampIcon,RevampSelect,RevampTag} from "./ui";
import {RewardPreviewHeader,RewardPreviewFooter,RewardPreviewModal} from "./reward-preview-ui";
import {appliedPreviewTemplateKey, buildOnCkbPreviewTemplate} from "./reward-template-preview";
import {useRevampTheme} from "./theme";
import card from "./creation-workspace.module.css";
import styles from "./reward-workflow-preview.module.css";
import picker from "./home-create-menu.module.css";import local from "./reward-discovery-preview.module.css";

// Preview fixtures only. The homepage reads the connected account's saved templates.
const examples = [
  {id: "fiber", title: "Build on CKB Campaign", draft: buildOnCkbPreviewTemplate()},
  {
    id: "hackathon", title: "Hackathon",
    draft: {
      ...rewardCreationExample(), reviewers: [],
      title: "CKB Builder Hackathon",
      summary: "Build a working project on CKB and submit a demo for review.",
      description: "Build a working project on CKB, share the source code, and explain what your team built in a short demo.",
      rules: "Submit original work.\nInclude a publicly accessible proof link.",
      quests: [
        {...newRewardCreationQuest(1), title: "Build a working project on CKB", description: "Share the source code.", points: "50"},
        {...newRewardCreationQuest(2), title: "Submit a demo for review", description: "Explain what your team built in a short demo.", points: "50"},
      ],
    },
  },
];

function templateDetails({quests, rules}: RewardCreationDraft) {
  const count = rules?.split("\n").filter(line => line.trim()).length ?? 0;
  return `${quests.length} ${quests.length === 1 ? "quest" : "quests"} · ${count} ${count === 1 ? "rule" : "rules"}`;
}

export function RewardDiscoveryPreview({screen,onNavigate}:{screen:RewardScreen;onNavigate:(key:string)=>void}){
 const {portalContainer}=useRevampTheme();
 const [query,setQuery]=useState(""),[status,setStatus]=useState("all"),[difficulty,setDifficulty]=useState("all");
 const [menu,setMenu]=useState(screen.key==="create-menu"),[templates,setTemplates]=useState(screen.key==="choose-template"),[template,setTemplate]=useState("fiber");
 const [savedTemplate]=useState<{name:string;draft:RewardCreationDraft}|null>(() => {
   try {
     const saved=JSON.parse(localStorage.getItem("ckboost:reward-ui-template:v1") ?? "null");
     if (saved && typeof saved.name === "string" && saved.name.length <= 100) {
       const checked=readRewardCreationDraft(JSON.stringify({draft:saved.draft,savedAt:new Date().toISOString()}));
       if (checked) return {name:saved.name,draft:checked.draft};
     }
   } catch { /* Optional local template. */ }
   return null;
 });
 const createButton = useRef<HTMLButtonElement>(null);
 const [applyError, setApplyError] = useState(false);
 const choices = savedTemplate ? [...examples, {id:"saved", title:savedTemplate.name, draft:savedTemplate.draft}] : examples;
 const selected = choices.find(item => item.id === template);
 function applyTemplate() {
   if (!selected) return;
   try {
     const draft = {...selected.draft, reviewers:[], start:"", end:""};
     sessionStorage.setItem(appliedPreviewTemplateKey, JSON.stringify({draft, savedAt:new Date().toISOString()}));
   } catch {
     setApplyError(true);
     return;
   }
   onNavigate("template-applied");
 }
 const campaigns=["Vellum Test Campaign","Build on CKB: Campaign #08","Build on CKB: Campaign #7","Build on CKB: Campaign #06","Build on CKB: Campaign #05","Build on CKB: Campaign #04"];
 const statuses=["Active","Upcoming","Submissions closed","Concluded","Concluded","Concluded"];
 return <div className={styles.shell}><RewardPreviewHeader/><main id="revamp-main"><div style={darkSurfaceStyle} className={local.banner}><img src="/assets/revamp/banner-logo.svg" alt=""/><div><h1>Build. Learn. Earn on CKB.</h1><p>Join campaigns, complete quests, and grow your reputation.</p></div></div><div className={styles.workspace}><div className={local.heading}><h2>Explore Campaigns</h2><span className={styles.muted}>{campaigns.length} sample campaigns</span></div><div className={local.toolbar}><div className={styles.search}><RevampIcon name="search"/><RevampInput aria-label="Search campaigns" placeholder="Search campaigns…" value={query} onChange={event=>setQuery(event.target.value)}/></div><RevampSelect label="Campaign status" displayValue={status==="all"?"Status":undefined} value={status} options={[{value:"all",label:"All statuses"},...statuses.filter((v,i,a)=>a.indexOf(v)===i).map(value=>({value,label:value}))]} onValueChange={setStatus}/><RevampSelect label="Campaign difficulty" displayValue={difficulty==="all"?"Difficulty":undefined} value={difficulty} options={[{value:"all",label:"All difficulties"},{value:"Easy",label:"Easy"},{value:"Intermediate",label:"Intermediate"}]} onValueChange={setDifficulty}/>
   {screen.key === "no-templates" ? <RevampButton onClick={() => onNavigate("blank")}>Create campaign</RevampButton> :
     <DropdownMenu.Root open={menu} onOpenChange={setMenu}>
       <DropdownMenu.Trigger asChild>
         <RevampButton ref={createButton} className={picker.menuTrigger}>Create campaign
           <img alt="" width="18" height="18" src="/assets/revamp/home-create-caret.svg" />
         </RevampButton>
       </DropdownMenu.Trigger>
       <DropdownMenu.Portal container={portalContainer ?? undefined}>
         <DropdownMenu.Content className={picker.menu} align="end" sideOffset={8} collisionPadding={8}
           onCloseAutoFocus={event => { if (templates) event.preventDefault(); }}>
           <DropdownMenu.Item onSelect={() => onNavigate("blank")}>Blank campaign</DropdownMenu.Item>
           <DropdownMenu.Item onSelect={() => {setTemplate("fiber"); setApplyError(false); setTemplates(true);}}>
             From template
           </DropdownMenu.Item>
         </DropdownMenu.Content>
       </DropdownMenu.Portal>
     </DropdownMenu.Root>}
 </div><div className={local.cards}>{campaigns.map((name,index)=>({name,index})).filter(({name,index})=>name.toLowerCase().includes(query.toLowerCase())&&(status==="all"||statuses[index]===status)&&(difficulty==="all"||(index===1?"Intermediate":"Easy")===difficulty)).map(({name,index})=><article className={card.previewCard} key={name}><div className={card.previewSurface}><div className={card.cover}>{index===0&&<span className={card.defaultCover} role="img" aria-label="Orbit campaign cover"/>}<RevampTag pill tone={index===0?"green":index===1?"cyan":index===2?"neutral":"violet"} className={card.previewStatus}>{statuses[index]}</RevampTag></div><div className={card.previewContent}><div className={card.previewIntro}><h3>{name}</h3><p className={card.previewSummary}>{index===0?"A simple campaign for testing Vellum claims.":"Explore the next Fiber challenge and share your contribution."}</p></div><div className={card.tags}><RevampTag tone={index===1?"amber":"green"}>{index===1?"Intermediate":"Easy"}</RevampTag><RevampTag tone="cyan">Fiber</RevampTag><RevampTag tone="teal">Education</RevampTag></div><FieldProgress value={index===0?42:index===1?0:100}/><div className={card.previewSchedule}><span>{index===1?"Start time":"End time"}</span><p>Nov {index===1?26:24}, 2026, 18:00 (UTC+08:00)</p></div><div className={card.previewReward}><span>Rewards</span><strong>100 Points</strong></div><RevampButton variant={index===0?"primary":"secondary"} onClick={()=>onNavigate(index>2?"ranked-results":"deadline")}>{index===0?"Join campaign":index>2?"View results":"View campaign"}</RevampButton></div></div></article>)}</div>{!campaigns.some((name,index)=>name.toLowerCase().includes(query.toLowerCase())&&(status==="all"||statuses[index]===status)&&(difficulty==="all"||(index===1?"Intermediate":"Easy")===difficulty))&&<div className={styles.empty}><h2>No campaigns match your filters</h2><ClearFiltersButton onClick={()=>{setQuery("");setStatus("all");setDifficulty("all");}}/></div>}</div></main><RewardPreviewFooter/>
 {templates && <RewardPreviewModal layout="template" title="Choose a campaign template"
   description="Start with saved campaign details, rules, and quests."
   returnFocusRef={createButton} onClose={() => setTemplates(false)}>
   <div role="radiogroup" aria-label="Saved templates" className={picker.templates}>
     <strong>Saved templates</strong>
     {choices.map(({id, title, draft}) => <label key={id}>
       <input type="radio" name="campaign-template" checked={template === id}
         onChange={() => {setTemplate(id); setApplyError(false);}} />
       <span><strong>{title}</strong><small>{templateDetails(draft)}</small></span>
     </label>)}
   </div>
   {applyError && <p role="alert" className={styles.error}>Unable to open the selected template. Check browser storage and try again.</p>}
   <div className={styles.modalActions}><RevampButton disabled={!selected} onClick={applyTemplate}>Use template</RevampButton></div>
 </RewardPreviewModal>}
 </div>;
}
function FieldProgress({value}:{value:number}){return <div className={local.progress}><span>Campaign progress <strong>{value}%</strong></span><div role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}><span style={{width:`${value}%`}}/></div></div>;}
