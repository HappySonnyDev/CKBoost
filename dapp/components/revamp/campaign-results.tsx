"use client";

import type { CampaignResults } from "@/lib/revamp/campaign-results";
import { FigmaIcon } from "./figma-icon";
import { RevampButton, RevampTag } from "./ui";
import styles from "./campaign-results.module.css";

type Person = { id:string; name:string; address?:string };
type Winner = CampaignResults["groups"][number]["winners"][number];
// The workflow uses 0 for an unranked award. The separate Points table never assigns a prize.
const recognition = [
  { color:"violet", place:null },
  { color:"gold", place:"1st place" },
  { color:"silver", place:"2nd place" },
  { color:"bronze", place:"3rd place" },
] as const;

function Crown({rank}:{rank:number}) {
  const medal = recognition[rank];
  return medal ? <img alt={medal.place ? "" : "Unranked winner"} width={24} height={24}
    src={`/assets/revamp/reward-crown-${medal.color}.svg`}/> : null;
}

// These labels come from buildCampaignResults after the asset scripts have been checked.
// The glyph only decorates the displayed amount, never the claim or its destination.
function displayAwards(awards: Winner["awards"]) {
  return [...awards].sort((a,b) => Number(/ Points?$/.test(b)) - Number(/ Points?$/.test(a)));
}

function RewardAmounts({awards}:{awards:Winner["awards"]}) {
  return <span className={styles.bonus}>
    {displayAwards(awards).map(amount=>{
      const icon = / Points?$/.test(amount) ? "trophy" : amount.endsWith(" tCKB") ? "ckb" : "udt";
      return <span key={amount}><FigmaIcon name={icon} size={18}/><span>{amount}</span></span>;
    })}
  </span>;
}

function Participant({person,me,avatar=false,unranked=false}:{person:Person;me?:string|null;avatar?:boolean;unranked?:boolean}) {
  const {name,address,id}=person;
  const initials=name.trim().split(/\s+/).slice(0,2).map(part=>Array.from(part)[0]).join("").toUpperCase();
  return <div className={styles.person}>
    {unranked && <Crown rank={0}/>}
    {avatar && <span className={styles.avatar} aria-hidden>{initials}</span>}
    <div>
      <div className={styles.nameRow}>
        <strong data-person-name title={name}>{name}</strong>
        {id===me?.toLowerCase() && <span className={styles.you}>You</span>}
      </div>
      <small title={address || id}>{address ? address.slice(0,4)+"…"+address.slice(-4) : id.slice(0,6)+"…"+id.slice(-4)}</small>
    </div>
  </div>;
}

// Results can be published even when the escrow or recipient could not be
// verified. A public claim status and this viewer's right to claim are distinct.
function verifiedClaim(winner:Winner) {
  if (winner.claimed || !winner.awards.length || (winner.pointsClaim && winner.payoutClaim)) return;
  return winner.pointsClaim ?? winner.payoutClaim;
}

function winnerClaimHref(winner:Winner, me?:string|null, meLock?:string|null) {
  const claim = verifiedClaim(winner);
  if (!claim || winner.id!==me?.toLowerCase() || claim.lockHash!==meLock?.toLowerCase()) return;
  const base=`/revamp/rewards/qa/${claim.campaignId}`;
  if (winner.pointsClaim) return base+"/token-claims?asset=points";
  if (winner.payoutClaim?.asset==="native") return base+"/claims";
  if (winner.payoutClaim?.asset==="qaudt") return base+"/token-claims?asset=qaudt";
}

function awardStatus(winner: Winner, unavailable = false) {
  if (!winner.awards.length) return winner.outside ? "Off-platform" : "Placement only";
  if (unavailable) return "Claim unavailable";
  if (!winner.claimed && !verifiedClaim(winner)) return "Unclaimed";
  if (winner.outside) {
    const asset=winner.awards.length>1 ? "Testnet rewards" : / Points?$/.test(winner.awards[0]) ? "Points"
      : winner.awards[0].endsWith(" tCKB") ? "tCKB" : "QAUDT";
    return asset+(winner.claimed ? " claimed" : " claimable");
  }
  return winner.claimed ? "Claimed" : "Claimable";
}

function claimLabel(winner: Winner) {
  if (winner.payoutClaim) return winner.payoutClaim.asset==="native" ? "Claim tCKB" : "Claim QAUDT";
  return winner.pointsClaim?.mixed ? "Claim winner rewards" : "Claim Points";
}

function OrganizerAward({amount}: {amount: string}) {
  return <small>{amount} on Mainnet · Separate organizer payment. Payment unverified.</small>;
}

function WinnerCelebration({winner,title,claimHref}:{winner:Winner;title:string;claimHref?:string}) {
  const medal = recognition[winner.rank];
  if (!medal) return null;
  const unavailable = !winner.claimed && winner.awards.length > 0 && !claimHref;
  return <section className={styles.celebration} data-color={medal.color} aria-label={`Your award for ${title}`}>
    <img alt="" width={128} height={128} src={`/assets/revamp/reward-${medal.color}.svg`}/>
    <div className={styles.celebrationBody}>
      <header>
        <div><h2>{medal.place ? `You won ${medal.place}!` : "You’re a quest winner!"}</h2><p>{title}</p></div>
        {claimHref ? <RevampButton asChild><a href={claimHref}>{claimLabel(winner)}</a></RevampButton>
          : <RevampTag pill>{awardStatus(winner, unavailable)}</RevampTag>}
      </header>
      <div className={styles.prize}>
        {winner.awards.length > 0 && <strong>{displayAwards(winner.awards).join(" + ")}</strong>}
        {winner.outside && <OrganizerAward amount={winner.outside}/>}
        {unavailable && <p>We couldn’t verify this claim for the connected wallet. Check the wallet and refresh the results.</p>}
      </div>
    </div>
  </section>;
}

const countText=(count:number)=>count+(count===1?" winner":" winners");
export function CampaignResultsPanel({results,me,meLock,reviewPath,timeZone,onRefresh}:{
  results:CampaignResults; me?:string|null; meLock?:string|null; reviewPath?:string; timeZone?:string;
  onRefresh?:()=>void;
}) {
  const groups=results.groups.filter(g=>g.winners.length);
  const count=new Set(groups.flatMap(g=>g.winners.map(w=>w.id))).size;
  const contributor = !reviewPath && me && meLock;
  const myIndex=results.rankings.findIndex(row=>row.id===me?.toLowerCase());
  const standing=results.rankings[myIndex];
  const needsRefresh=groups.some(group=>group.winners.some(w=>!w.claimed && w.awards.length>0 &&
    (!verifiedClaim(w) || (w.id===me?.toLowerCase() && !winnerClaimHref(w,me,meLock)))));
  return <div className={styles.results}>
    {contributor && groups.map(group=>{
      const winner=group.winners.find(w=>w.id===me.toLowerCase());
      const claim=winner?.pointsClaim ?? winner?.payoutClaim;
      if (!winner || (claim && claim.lockHash!==meLock.toLowerCase())) return null;
      return <WinnerCelebration key={group.id} winner={winner} title={group.title}
        claimHref={winnerClaimHref(winner, me, meLock)}/>;
    })}
    <section className={styles.panel} aria-labelledby="winner-list">
      <header className={styles.winnerHeading}>
        <h2 id="winner-list">Winner list</h2>
        {needsRefresh && onRefresh && <RevampButton variant="secondary" size="small" onClick={onRefresh}>Refresh results</RevampButton>}
      </header>
      <p>{count ? results.publishedAt ? <time dateTime={new Date(results.publishedAt).toISOString()}>
        Published {new Intl.DateTimeFormat("en-US", {month:"short",day:"numeric",year:"numeric",timeZone}).format(results.publishedAt)}
      </time> : countText(count)+" · Results published" : results.rankings.length
        ? "No winners selected. This doesn't affect rewards already earned from approved quests."
        : "No winners selected."}</p>
      {groups.map(group=>{
        const ranked=group.winners.some(w=>w.rank);
        return <details key={group.id} open className={styles.group}>
          <summary><i aria-hidden className={styles.caret}/><strong>{group.title}</strong><span>{countText(group.winners.length)}</span></summary>
          <div className={styles.winners} data-ranked={ranked} data-action={!!reviewPath}>
            <div className={styles.legend} aria-hidden>{ranked && <span>Rank</span>}<span>Winner</span><span>Rewards bonus</span><span>Status</span></div>
            {group.winners.map(w=>{
              const claimHref=winnerClaimHref(w,me,meLock);
              const unavailable = w.id === me?.toLowerCase() && !w.claimed && !claimHref;
              return <div key={w.id} className={styles.award}>
              {ranked && <span className={styles.place}>
                <Crown rank={w.rank}/>{recognition[w.rank]?.place}
              </span>}
              <Participant person={w} unranked={!ranked && w.rank===0}/>
              <div className={styles.awardAmounts}>{w.awards.length>0 && <RewardAmounts awards={w.awards}/>}
                {w.outside && <OrganizerAward amount={w.outside}/>}</div>
              {w.awards.length>0 ? <RevampTag pill tone={w.claimed?"green":"violet"}>{awardStatus(w, unavailable)}</RevampTag> : <span>{awardStatus(w)}</span>}
              {reviewPath && <div style={{display:"grid",gap:8,justifySelf:"stretch"}}>
                {claimHref && <a className={styles.view} href={claimHref}>{claimLabel(w)}</a>}
                <a className={styles.view} href={reviewPath+"?quest="+group.id+"&winner="+encodeURIComponent(w.id)}>View submission</a>
              </div>}
            </div>})}
          </div>
        </details>;
      })}
    </section>
    <section className={styles.rankings} aria-labelledby="campaign-rankings">
      <header>
        <div><h2 id="campaign-rankings">Campaign rankings</h2><p>Ranked by Points from approved quests. Winner bonuses are excluded.</p></div>
        {standing && <div className={styles.standing}>
          <small>Your standing</small>
          <strong>#{myIndex+1} · {standing.points.toString()} {standing.points===1n?"Point":"Points"}</strong>
        </div>}
      </header>
      <table aria-label="Campaign rankings">
        <thead><tr><th>Rank</th><th>Participant</th><th>Total Points</th></tr></thead>
        <tbody>{results.rankings.map((row,i)=><tr key={row.id} aria-current={i===myIndex ? "true" : undefined}>
          <td>#{i+1}</td><td><Participant person={row} avatar me={me}/></td><td>{row.points.toString()}</td>
        </tr>)}</tbody>
      </table>
      {!results.rankings.length && <p className={styles.empty}>No approved quests.</p>}
    </section>
  </div>;
}
