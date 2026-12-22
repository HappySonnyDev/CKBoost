import "@testing-library/jest-dom";
import {fireEvent, render,screen,within} from "@testing-library/react";
import {buildCampaignResults} from "@/lib/revamp/campaign-results";
import type {WorkflowState,WorkflowAward} from "@/lib/revamp/reward-workflow-codec";
import {CampaignResultsPanel} from "../campaign-results";

jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/revamp/admin-rewards-model",()=>({formatRewardAmount:(amount:bigint)=>String(amount/100000000n)}));
const a="0x11",b="0x22";
const names=new Map([[a,{name:"Alice",address:"ckt1abcdefgaaaa"}],[b,{name:"Bob"}]]);
const quests=[{quest_id:0,metadata:{title:"A"},points:10,accepted_submission_user_type_ids:[a,a,b]},
  {quest_id:3,metadata:{title:"B"},points:20,accepted_submission_user_type_ids:[a]}] as unknown as Parameters<typeof buildCampaignResults>[0];
const first:WorkflowAward={quest:0,user:b,lock:"0x11",rank:1,amounts:[0n,0n,10n],claimed:true,mainnetCkb:0n};
function build(awards:WorkflowAward[],concluded=true){
  const state:WorkflowState={owner:"0x11",revision:1n,quotas:[],reviewers:[],concluded,assets:["0x","0xaa","0xbb"],awards};
  return buildCampaignResults(quests,state,names,"0xbb","0xaa");
}
it("uses the publication date in the campaign time zone and keeps reward display order separate from balances",()=>{
  const results=build([{...first,amounts:[100000000n,1n,0n]}]);
  const {rerender}=render(<CampaignResultsPanel results={{...results,publishedAt:Date.UTC(2026,11,19,21)}} timeZone="Asia/Shanghai" me={b} meLock="0xabc"/>);
  expect(screen.getByText("Published Dec 20, 2026")).toHaveAttribute("dateTime","2026-12-19T21:00:00.000Z");
  expect(screen.getByText("1 Point + 1 tCKB")).toBeVisible();
  expect(results.groups[0].winners[0].awards).toEqual(["1 tCKB","1 Point"]);
  rerender(<CampaignResultsPanel results={results}/>);
  expect(screen.getByText(/1 winner · Results published/)).toBeVisible();
});

it("keeps rankings when no winners are selected, counts an approved quest once and highlights the current user",()=>{
  render(<CampaignResultsPanel results={build([])} me={a}/>);
  expect(screen.getByText(/No winners selected/)).toBeVisible();
  expect(screen.queryByRole("link")).toBeNull();
  const ranking=within(screen.getByRole("table"));
  expect(ranking.getAllByRole("row")).toHaveLength(3);
  expect(ranking.getAllByRole("row")[1]).toHaveTextContent("#1AAliceYouckt1…aaaa30");
  expect(ranking.getAllByRole("row")[2]).toHaveTextContent(/#2BBob.*10/);
});
it("follows the active user's actual quest ranking and clears the highlight when not ranked",()=>{
  const results=build([{...first,amounts:[0n,250n,0n]}]);
  const {rerender}=render(<CampaignResultsPanel results={results} me={a}/>);
  const rows=()=>within(screen.getByRole("table")).getAllByRole("row");
  expect(screen.getByText("Your standing")).toBeVisible();
  expect(screen.getByText("#1 · 30 Points")).toBeVisible();
  expect(rows()[1]).toHaveAttribute("aria-current","true");
  rerender(<CampaignResultsPanel results={results} me={b}/>);
  expect(screen.getByText("#2 · 10 Points")).toBeVisible();
  expect(rows()[1]).not.toHaveAttribute("aria-current");
  expect(rows()[2]).toHaveAttribute("aria-current","true");
  for (const me of ["0x33",null]) {
    rerender(<CampaignResultsPanel results={results} me={me}/>);
    expect(screen.queryByText("Your standing")).toBeNull();
    expect(screen.queryByText("You")).toBeNull();
    expect(rows().some(row=>row.hasAttribute("aria-current"))).toBe(false);
  }
});
it("does not imply there are rewards to claim when no submissions were approved",()=>{
  render(<CampaignResultsPanel results={{...build([]),rankings:[]}}/>);
  expect(screen.getByText("No winners selected.")).toBeVisible();
  expect(screen.getByText("No approved quests.")).toBeVisible();
  expect(screen.queryByText(/available to their recipients|already earned|claimable/i)).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
});
it("separates ranked and unranked groups, per-quest assets and authorized review links",()=>{
  const results=build([first,{...first,user:a,rank:2,claimed:false},{...first,user:a,quest:3,rank:0,amounts:[100000000n,0n,0n]}]);
  render(<CampaignResultsPanel results={results} reviewPath="/review"/>);
  expect(screen.getByText("1st place")).toBeVisible();
  expect(screen.getByText("2nd place")).toBeVisible();
  expect(screen.getAllByText("Claimed")).toHaveLength(2);
  expect(screen.getAllByText("10 QAUDT")).toHaveLength(2);
  expect(screen.getByText("Unclaimed")).toBeVisible();
  expect(screen.getAllByRole("link")[2]).toHaveAttribute("href","/review?quest=3&winner="+a);
  fireEvent.click(screen.getByText("Quest 1 · A"));
  expect(screen.getByText("1st place")).not.toBeVisible();
  expect(screen.getByText("1 tCKB")).toBeVisible();
  fireEvent.click(screen.getByText("Quest 1 · A"));
  expect(screen.getByText("1st place")).toBeVisible();
});
it("keeps all three verified asset amounts distinct and pairs each with its glyph",()=>{
  render(<CampaignResultsPanel results={build([{...first,amounts:[100000000n,15n,10n]}])}/>);
  const list=within(screen.getByRole("region",{name:"Winner list"}));
  for (const [amount,icon] of [["1 tCKB","ckb"],["15 Points","trophy"],["10 QAUDT","udt"]]) {
    const text=list.getByText(amount);
    expect(text).toBeVisible();
    expect(text.parentElement?.querySelector("image")).toHaveAttribute("href","/assets/revamp/"+icon+".png");
  }
  expect(screen.queryByRole("link")).toBeNull();
});
it("an externally paid award does not imply a successful transfer or an in-app claim",()=>{
  render(<CampaignResultsPanel results={build([{...first,mainnetCkb:100000000n,amounts:[0n,0n,0n]}])}/>);
  expect(screen.getByText(/1 CKB on Mainnet.*organizer/)).toBeVisible();
  expect(screen.getByText("Off-platform")).toBeVisible();
  expect(screen.queryByText(/Claimed|Claimable/)).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
});
it("never marks the organizer payment as claimed when only Points were claimed",()=>{
  const results=build([{...first,mainnetCkb:100000000n,amounts:[0n,1n,0n]}]);
  render(<CampaignResultsPanel results={results} me={b} meLock="0x12"/>);
  expect(screen.getAllByText("Points claimed")).toHaveLength(2);
  expect(screen.getAllByText(/Payment unverified/)).toHaveLength(2);
  expect(screen.queryByRole("link")).toBeNull();
});
it("shows a placement with no reward without inventing an off-platform payment",()=>{
  render(<CampaignResultsPanel results={build([{...first,amounts:[0n,0n,0n]}])} me={b} meLock="0x12"/>);
  expect(screen.getAllByText("Placement only")).toHaveLength(2);
  expect(screen.queryByText(/Off-platform|Claimable|Claimed/)).toBeNull();
});
it("distinguishes a points asset by its full script without inventing token payouts",()=>{
  render(<CampaignResultsPanel results={build([{...first,amounts:[0n,15n,0n]}])}/>);
  expect(screen.getByText("15 Points")).toBeVisible();
  expect(screen.queryByText(/CKB|QAUDT/)).toBeNull();
});
it("keeps an unverified personal award visible without promising it can be claimed",()=>{
  const results=build([{...first,claimed:false,amounts:[0n,15n,0n]}]);
  const props={results,me:b,meLock:"0x11"};
  const {rerender}=render(<CampaignResultsPanel {...props}/>);
  expect(screen.getAllByText("Claim unavailable")).toHaveLength(2);
  expect(screen.getByText(/couldn’t verify this claim/)).toBeVisible();
  expect(screen.queryByText("Claimable")).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
  results.groups[0].winners[0].pointsClaim={campaignId:"0x"+"cd".repeat(32),lockHash:"0x11"};
  rerender(<CampaignResultsPanel {...props}/>);
  expect(screen.queryByText("Claim unavailable")).toBeNull();
  expect(screen.getByRole("link",{name:"Claim Points"})).toBeVisible();
  rerender(<CampaignResultsPanel {...props} meLock="0x22"/>);
  expect(screen.getByText("Claim unavailable")).toBeVisible();
  expect(screen.queryByRole("link")).toBeNull();
});
it("does not advertise a missing escrow to guests or other winners, even when one target recovers",()=>{
  const award={...first,claimed:false,amounts:[0n,15n,0n]};
  const results=build([award,{...award,user:a,rank:2,lock:"0x22"}]);
  const {rerender}=render(<CampaignResultsPanel results={results} me={b} meLock="0x11"/>);
  const list=within(screen.getByRole("region",{name:"Winner list"}));
  expect(list.getByText("Claim unavailable")).toBeVisible();
  expect(list.getByText("Unclaimed")).toBeVisible();
  expect(screen.queryByText("Claimable")).toBeNull();
  rerender(<CampaignResultsPanel results={results}/>);
  expect(list.getAllByText("Unclaimed")).toHaveLength(2);
  const firstWinner=results.groups[0].winners[0];
  const target={campaignId:"0x"+"cd".repeat(32),lockHash:"0x11"};
  firstWinner.pointsClaim=target;
  rerender(<CampaignResultsPanel results={results} me={a} meLock="0x22"/>);
  expect(list.getByText("Claimable")).toBeVisible();
  expect(list.getByText("Claim unavailable")).toBeVisible();
  expect(screen.queryByRole("link")).toBeNull();
  firstWinner.payoutClaim={...target,asset:"native"};
  rerender(<CampaignResultsPanel results={results}/>);
  expect(list.getAllByText("Unclaimed")).toHaveLength(2);
  expect(screen.queryByRole("link")).toBeNull();
});
it("offers the verified Points claim only to the matching active profile and wallet",()=>{
  const campaignId="0x"+"cd".repeat(32),lockHash="0x"+"ab".repeat(32);
  const award={...first,claimed:false,amounts:[0n,15n,0n]};
  const results=build([award,{...award,user:a,rank:2}]);
  const winner=results.groups[0].winners[0];
  winner.pointsClaim={campaignId,lockHash};
  results.groups[0].winners[1].pointsClaim={campaignId,lockHash:"0x22"};
  const props={results,me:b,meLock:lockHash};
  const {rerender}=render(<CampaignResultsPanel {...props}/>);
  const link=()=>screen.queryByRole("link",{name:"Claim Points"});
  expect(link()).toHaveAttribute("href",`/revamp/rewards/qa/${campaignId}/token-claims?asset=points`);
  expect(screen.getByRole("region",{name:/Your award/})).toContainElement(link());
  expect(screen.getAllByText("Claimable")).toHaveLength(2);
  rerender(<CampaignResultsPanel {...props} reviewPath="/review"/>);
  expect(link()).toBeVisible();
  expect(screen.queryByRole("region",{name:/Your award/})).not.toBeInTheDocument();
  expect(screen.getByRole("region",{name:"Winner list"})).toContainElement(link());
  expect(screen.getAllByRole("link",{name:"View submission"})).toHaveLength(2);
  for (const active of [{me:a},{meLock:"0x11"},{meLock:null},{me:null}]) {
    rerender(<CampaignResultsPanel {...props} {...active}/>);
    expect(link()).toBeNull();
  }
  rerender(<CampaignResultsPanel {...props} results={build([award])}/>);
  expect(link()).toBeNull();
  winner.claimed=true;
  rerender(<CampaignResultsPanel {...props}/>);
  expect(link()).toBeNull();
  expect(within(screen.getByRole("region",{name:"Winner list"})).getByText("Claimed")).toBeVisible();
  expect(within(screen.getByRole("region",{name:/Your award/})).getByText("Claimed")).toBeVisible();
});
it.each([
  ["native","tCKB","claims",[100000000n,0n,0n]],
  ["qaudt","QAUDT","token-claims?asset=qaudt",[0n,0n,10n]],
] as const)("limits %s links to the verified recipient without granting submission access", (asset,label,path,amounts)=>{
  const campaignId="0x"+"cd".repeat(32),lockHash="0x"+"ab".repeat(32);
  const results=build([{...first,claimed:false,amounts:[...amounts],mainnetCkb:100000000n}]);
  const winner=results.groups[0].winners[0];
  const props={results,me:b,meLock:lockHash};
  const {rerender}=render(<CampaignResultsPanel {...props}/>);
  const link=()=>screen.queryByRole("link",{name:"Claim "+label});
  expect(link()).toBeNull();
  winner.payoutClaim={campaignId,lockHash,asset};
  rerender(<CampaignResultsPanel {...props}/>);
  expect(link()).toHaveAttribute("href",`/revamp/rewards/qa/${campaignId}/${path}`);
  expect(screen.getByRole("region",{name:/Your award/})).toContainElement(link());
  expect(screen.queryByRole("link",{name:"View submission"})).toBeNull();
  rerender(<CampaignResultsPanel {...props} reviewPath="/review"/>);
  expect(screen.getByRole("region",{name:"Winner list"})).toContainElement(link());
  expect(screen.getByRole("link",{name:"View submission"})).toHaveAttribute("href","/review?quest=0&winner="+b);
  for (const active of [{me:a},{meLock:"0x11"},{meLock:null},{me:null}]) {
    rerender(<CampaignResultsPanel {...props} {...active}/>);
    expect(screen.queryByRole("link")).toBeNull();
  }
  winner.claimed=true;
  rerender(<CampaignResultsPanel {...props}/>);
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getAllByText(label+" claimed")).toHaveLength(2);
  expect(screen.getAllByText(/Payment unverified/)).toHaveLength(2);
  expect(screen.queryByText("Claimed")).toBeNull();
});
it.each([
  [0,"violet","You’re a quest winner!"],
  [1,"gold","You won 1st place!"],
  [2,"silver","You won 2nd place!"],
  [3,"bronze","You won 3rd place!"],
] as const)("uses the published quest rank %s for the winner icon and the personal artwork", (rank,color,title)=>{
  const results=build([{...first,rank}]);
  render(<CampaignResultsPanel results={results} me={b} meLock="0x12"/>);
  const list=screen.getByRole("region",{name:"Winner list"});
  const card=screen.getByRole("region",{name:"Your award for Quest 1 · A"});
  expect(within(card).getByRole("heading",{name:title})).toBeVisible();
  expect(card.querySelector("img")).toHaveAttribute("src",`/assets/revamp/reward-${color}.svg`);
  expect(list.querySelector(`img[src="/assets/revamp/reward-crown-${color}.svg"]`)).toBeVisible();
  expect(within(card).getByText("10 QAUDT")).toBeVisible();
  expect(screen.getByRole("table").querySelector("img")).toBeNull();
  if(rank===0) {
    expect(within(list).getByRole("img",{name:"Unranked winner"})).toBeVisible();
    expect(within(list).queryByText(/place|^Rank$/)).toBeNull();
  }
});
it("keeps per-quest celebration amounts separate and clears them for a different or disconnected viewer",()=>{
  const results=build([first,{...first,user:a,rank:2,amounts:[0n,1n,0n]},
    {...first,user:a,quest:3,rank:0,claimed:false,amounts:[0n,0n,0n],mainnetCkb:100000000n}]);
  const {rerender}=render(<CampaignResultsPanel results={results} me={a} meLock="0xab"/>);
  const cards=screen.getAllByRole("region",{name:/Your award/});
  expect(cards).toHaveLength(2);
  expect(cards[0]).toHaveTextContent("You won 2nd place!");
  expect(cards[0]).toHaveTextContent("1 Point");
  expect(cards[0]).not.toHaveTextContent(/10 QAUDT|CKB/);
  expect(cards[1]).toHaveTextContent("You’re a quest winner!");
  expect(cards[1]).toHaveTextContent("1 CKB on Mainnet");
  expect(cards[1]).not.toHaveTextContent(/Claimed|Claimable|Point/);
  expect(screen.queryByRole("link")).toBeNull();
  rerender(<CampaignResultsPanel results={results} me={b} meLock="0x12"/>);
  expect(screen.getByRole("region",{name:/Your award/})).toHaveTextContent("You won 1st place!");
  rerender(<CampaignResultsPanel results={results}/>);
  expect(screen.queryByRole("region",{name:/Your award/})).toBeNull();
  rerender(<CampaignResultsPanel results={build([first])} me={a} meLock="0xab"/>);
  expect(screen.queryByRole("region",{name:/Your award/})).toBeNull();
});
it("rejects unpublished, unapproved, unrelated or ambiguous results",()=>{
  expect(()=>build([],false)).toThrow(/not published/);
  expect(()=>build([{...first,quest:3}])).toThrow(/approvals/);
  expect(()=>build([{...first,quest:2}])).toThrow(/unavailable/);
  expect(()=>build([{...first,amounts:[0n,0n,0n,1n]}])).toThrow(/Unknown/);
});

it.each([1n,0n])("links the frozen mixed recipient with %s Points to a reward claim", points => {
  const campaignId="0x"+"cd".repeat(32),lockHash="0x"+"ab".repeat(32);
  const results=build([{...first,claimed:false,amounts:[100000000n,points,0n]}]);
  results.groups[0].winners[0].pointsClaim={campaignId,lockHash,mixed:true};
  const props={results,me:b,meLock:lockHash};
  const {rerender}=render(<CampaignResultsPanel {...props}/>);
  const link=()=>screen.queryByRole("link",{name:"Claim winner rewards"});
  expect(link()).toHaveAttribute("href",`/revamp/rewards/qa/${campaignId}/token-claims?asset=points`);
  expect(screen.queryByRole("link",{name:"Claim Points"})).toBeNull();
  expect(screen.getByText(/Points from approved quests\. Winner bonuses are excluded/)).toBeVisible();
  rerender(<CampaignResultsPanel {...props} reviewPath="/review"/>);
  expect(link()).toBeVisible();
  rerender(<CampaignResultsPanel {...props} meLock="0x12"/>);
  expect(link()).toBeNull();
});
