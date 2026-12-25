"use client";
import {Suspense} from "react";
import {useSearchParams} from "next/navigation";
import {LeaderboardPage} from "@/components/revamp/leaderboard-page";

function LeaderboardRoute() {
  const period = useSearchParams().get("period");
  function selectPeriod(id: string) {
    const url = new URL(window.location.href);
    if (id === "all") url.searchParams.delete("period");
    else url.searchParams.set("period", id);
    window.history.replaceState(null, "", url);
  }

  return <LeaderboardPage selectedPeriod={period || "all"} onSelectPeriod={selectPeriod}/>;
}

export default function Page() {
  return <Suspense fallback={<p role="status">Loading leaderboard…</p>}><LeaderboardRoute/></Suspense>;
}
