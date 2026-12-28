"use client";

import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { HomeCreateMenu } from "./home-create-menu";
import { HomeSearch } from "./home-search";
import { usePathname, useSearchParams } from "next/navigation";
import { useHomeCampaigns } from "@/lib/revamp/use-home-campaigns";
import { useHomeScopes } from "@/lib/revamp/use-organizer-access";
import { filterCampaignsForDiscovery, sortCampaignsForDiscovery, getCampaignStableId, getNextDiscoveryUpdateAt, type CampaignDiscoveryStatus } from "@/lib/revamp/campaign-discovery";
import { darkSurfaceStyle } from "./tokens";
import { ClearFiltersButton, RevampButton, RevampSelect } from "./ui";
import { RevampCampaignCard } from "./campaign-card";
import { RevampSiteHeader, RevampSiteFooter } from "./site-shell";
import styles from "./home.module.css";

const statusOptions = [
  {value: "all", label: "All statuses"},
  {value: "active", label: "Active"},
  {value: "ending-soon", label: "Ending soon"},
  {value: "upcoming", label: "Upcoming"},
  {value: "completed", label: "Completed"},
] as const;
const difficultyOptions = [
  {value: "all", label: "All difficulties"},
  {value: "easy", label: "Easy"},
  {value: "medium", label: "Intermediate"},
  {value: "hard", label: "Hard"},
] as const;

function HomeFrame({ children }: { children: ReactNode }) {
  return <div className={styles.page}>
    <a href="#campaign-discovery" className={styles.skipLink}>Skip to campaigns</a>
    <RevampSiteHeader />
    <section style={darkSurfaceStyle} className={styles.banner} aria-labelledby="home-introduction">
      <div aria-hidden="true" className={styles.starlight}><img src="/assets/revamp/starlight.svg" alt="" /></div>
      <div className={styles.bannerInner}>
        <div className={styles.bannerLogo} aria-hidden="true"><img src="/assets/revamp/banner-logo.svg" alt="" /></div>
        <div className={styles.bannerMessage}>
          <h1 id="home-introduction">Build. Learn. Earn on CKB.</h1>
          <p>Join campaigns, complete quests, and grow your reputation.</p>
        </div>
      </div>
    </section>
    {children}
    <RevampSiteFooter />
  </div>;
}

function CampaignSkeleton() {
  return <div className={styles.skeletonCard} aria-hidden="true">
    <div className={styles.skeletonCover} />
    <div className={styles.skeletonBody}>
      <span className={styles.skeletonTitle} />
      <span className={styles.skeletonDescription} />
      <span className={styles.skeletonExcerpt} />
      <div className={styles.skeletonTags}><span /><span /></div>
      <div className={styles.skeletonMeta}><span /><span /></div>
      <span className={styles.skeletonAction} />
    </div>
  </div>;
}

function CampaignSkeletons() {
  return <div className={styles.grid}>{Array.from({length: 6}, (_, index) => <CampaignSkeleton key={index} />)}</div>;
}

function CampaignToolbar({ search, status, difficulty, onFilter, children }: {
  search: ComponentProps<typeof HomeSearch>;
  status: string;
  difficulty: string;
  onFilter: (key: string, value: string) => void;
  children?: ReactNode;
}) {
  return <div className={styles.toolbar} role="search" aria-label="Find campaigns">
    <HomeSearch {...search} />
    <div className={styles.filters}>
      <RevampSelect label="Status" value={status} onValueChange={value => onFilter("status", value)} options={statusOptions}
        leadingIcon="filter" triggerClassName={styles.filterTrigger} displayValue={status === "all" ? "Status" : undefined} />
      <RevampSelect label="Difficulty" value={difficulty} onValueChange={value => onFilter("difficulty", value)} options={difficultyOptions}
        leadingIcon="filter" triggerClassName={styles.filterTrigger} displayValue={difficulty === "all" ? "Difficulty" : undefined} />
    </div>
    {children}
  </div>;
}

export function RevampHomeLoading() {
  const inputRef = useRef<HTMLInputElement>(null);
  return <HomeFrame><main className={styles.main} id="campaign-discovery" aria-busy="true">
    <div className={styles.heading}><h2>Explore Campaigns</h2><span><LoadingSkeleton label="Loading campaigns…"/></span></div>
    {/* The Suspense fallback is replaced on hydration. Only the live toolbar can accept edits. */}
    <div inert>
      <CampaignToolbar status="all" difficulty="all" onFilter={() => {}}
        search={{inputRef, scope:null, search:"", matches:[], onChange:() => {}, onClear:() => {}}} />
    </div>
    <CampaignSkeletons />
  </main></HomeFrame>;
}

export function RevampHomePage() {
  const pathname = usePathname();
  const params = useSearchParams();
  const [query, setQuery] = useState(() => new URLSearchParams(params.toString()));
  useEffect(() => {
    const sync = () => setQuery(new URLSearchParams(window.location.search));
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [params]);
  const { campaigns, isLoading, hasError, missingCount, pendingCount, retry, publication } = useHomeCampaigns();
  const { creationScope, searchScope } = useHomeScopes();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      clearTimeout(timer);
      if (document.hidden) return;
      const current = Date.now();
      setNow(current);
      timer = setTimeout(update, Math.max(1, getNextDiscoveryUpdateAt(campaigns, current) - current));
    };
    update();
    document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("focus", update);
    };
  }, [campaigns]);

  const search = query.get("q") ?? "";
  const searchRef = useRef<HTMLInputElement>(null);
  function clearSearch() {
    changeFilter("q", "");
    searchRef.current?.focus();
  }
  const rawStatus = query.get("status") ?? "all";
  const status = statusOptions.some(option => option.value === rawStatus)
    ? rawStatus as CampaignDiscoveryStatus | "all" : "all";
  const rawDifficulty = query.get("difficulty") ?? "all";
  const difficulty = difficultyOptions.some(option => option.value === rawDifficulty) ? rawDifficulty : "all";
  const hasFilters = status !== "all" || difficulty !== "all";
  const visible = sortCampaignsForDiscovery(filterCampaignsForDiscovery(campaigns, {search, status, difficulty}, now), now);

  function changeFilter(key: string, value: string) {
    const next = new URLSearchParams(window.location.search);
    if (!value || (key !== "q" && value === "all")) next.delete(key);
    else next.set(key, value);
    setQuery(next);
    const query = next.toString();
    // Next's native history integration updates useSearchParams synchronously,
    // without a new data request on every keystroke. Back retains discovery state.
    window.history.replaceState(null, "", `${pathname}${query ? `?${query}` : ""}`);
  }
  function clearFilters() {
    setQuery(new URLSearchParams());
    window.history.replaceState(null, "", pathname);
  }

  return <HomeFrame>
    <main className={styles.main} id="campaign-discovery" aria-busy={isLoading}>
      <div className={styles.heading}>
        <h2>Explore Campaigns</h2>
        <span role={isLoading ? undefined : "status"}>{isLoading ? <LoadingSkeleton label="Loading campaigns…"/> : search && !visible.length && !pendingCount && !hasError ? "0 results" : <>{visible.length} {visible.length === 1 ? "campaign" : "campaigns"}{pendingCount > 0 && <> · <LoadingSkeleton label={`Loading ${pendingCount} more…`}/></>}</>}</span>
      </div>
      <CampaignToolbar status={status} difficulty={difficulty} onFilter={changeFilter}
        search={{ inputRef:searchRef, scope:searchScope, search, matches:isLoading || hasError ? [] : visible,
          onChange:text => changeFilter("q", text), onClear:clearSearch }}>
        {hasFilters && <ClearFiltersButton onClick={clearFilters} />}
        {creationScope && <HomeCreateMenu key={creationScope} scope={creationScope} />}
      </CampaignToolbar>

      {isLoading ? <CampaignSkeletons /> : hasError ?
        <div className={styles.state} role="alert"><h3>Unable to load campaigns</h3><p>Campaigns are unavailable right now. Please try again.</p><RevampButton onClick={() => void retry()}>Try again</RevampButton></div>
        : <>
          {missingCount > 0 && <div className={styles.partial} role="status"><span>Some campaigns couldn’t be loaded.</span><RevampButton variant="secondary" size="small" onClick={() => void retry()}>Retry</RevampButton></div>}
          {visible.length ? <div className={styles.grid}>
              {visible.map(campaign => <RevampCampaignCard key={getCampaignStableId(campaign)} campaign={campaign} now={now} publication={publication} />)}
              {Array.from({length: Math.min(pendingCount, Math.max(0, 6 - visible.length))}, (_, index) => <CampaignSkeleton key={`pending-${index}`} />)}
            </div>
            : pendingCount > 0 ? <CampaignSkeletons />
            : search ? <div className={`${styles.state} ${styles.noResults}`}>
              <span aria-hidden="true" />
              <h3>No campaigns found</h3>
              <p>No campaigns match “{search}”. Try a different search.</p>
              <RevampButton variant="secondary" onClick={clearSearch}>Clear search</RevampButton>
            </div>
            : <div className={styles.state}><h3>{hasFilters ? "No matching campaigns" : "No campaigns yet"}</h3><p>{hasFilters ? "Try another search or clear the filters to explore all campaigns." : "Approved campaigns will appear here."}</p>{hasFilters && <ClearFiltersButton onClick={clearFilters} />}</div>}
        </>}
    </main>
  </HomeFrame>;
}
