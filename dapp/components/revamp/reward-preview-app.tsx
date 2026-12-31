"use client";
import {useEffect,useState} from "react";
import {findRewardScreen,rewardScreens,rewardSectionLabels} from "@/lib/revamp/reward-preview-screens";
import {RewardCreationPreview} from "./reward-creation-preview";
import {RewardWorkflowPreview} from "./reward-workflow-preview";
import {RewardDiscoveryPreview} from "./reward-discovery-preview";
import {RewardPreviewModal} from "./reward-preview-ui";
import {RevampButton,RevampIcon,RevampInput} from "./ui";
import styles from "./reward-workflow-preview.module.css";

export function RewardPreviewApp(){
 const [screen,setScreen]=useState(()=>findRewardScreen(null)),[catalog,setCatalog]=useState(false),[query,setQuery]=useState("");
 useEffect(()=>{const load=()=>setScreen(findRewardScreen(new URLSearchParams(location.search).get("screen")));load();addEventListener("popstate",load);return()=>removeEventListener("popstate",load);},[]);
 const navigate=(key:string)=>{const next=findRewardScreen(key);setScreen(next);history.pushState(null,"",`?screen=${next.key}`);setCatalog(false);window.scrollTo(0,0);};
 const index=rewardScreens.findIndex(value=>value.key===screen.key);
 return <>{screen.view==="creation"?<RewardCreationPreview key={screen.key} screen={screen} onNavigate={navigate}/>:screen.view==="discovery"?<RewardDiscoveryPreview key={screen.key} screen={screen} onNavigate={navigate}/>:<RewardWorkflowPreview key={screen.key} screen={screen}/>}
 <span hidden data-reward-screen={screen.key}/><button className={styles.catalogButton} aria-label="Open Reward UI screen directory" onClick={()=>setCatalog(true)}>UI screens · {screen.section} · {index+1}/{rewardScreens.length}</button>
 {catalog&&<RewardPreviewModal wide title="Reward UI screen directory" description="All screens use local sample data. Financial transactions are not implemented." onClose={()=>setCatalog(false)}><div className={styles.search}><RevampIcon name="search"/><RevampInput aria-label="Search UI screens" placeholder="Search pages, dialogs, or states…" value={query} onChange={event=>setQuery(event.target.value)}/></div><div className={styles.catalog}>{Object.entries(rewardSectionLabels).map(([section,label])=>{const screens=rewardScreens.filter(value=>value.section===section&&`${value.title} ${value.key}`.toLowerCase().includes(query.toLowerCase()));return screens.length?<section className={styles.catalogGroup} key={section}><h3>{section} · {label}</h3><div className={styles.catalogItems}>{screens.map(value=><button key={value.key} aria-current={value.key===screen.key?"page":undefined} onClick={()=>navigate(value.key)}>{value.title}<small>{value.nodeId} · {value.key}</small></button>)}</div></section>:null;})}{!rewardScreens.some(value=>`${value.title} ${value.key}`.toLowerCase().includes(query.toLowerCase()))&&<p className={styles.empty}>No screens match this search.</p>}</div><div className={styles.screenFooter}><span>{rewardScreens.length} design frames · 7 main sections + creation updates and badges</span><div className={styles.actions}><RevampButton variant="secondary" size="small" disabled={index===0} onClick={()=>navigate(rewardScreens[index-1].key)}>Previous screen</RevampButton><RevampButton size="small" disabled={index===rewardScreens.length-1} onClick={()=>navigate(rewardScreens[index+1].key)}>Next screen</RevampButton></div></div></RewardPreviewModal>}
 </>;
}
