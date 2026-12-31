"use client";

import {useEffect, useMemo, useState} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {readListPublication} from "./use-campaign-results";
import type {ccc} from "@ckb-ccc/connector-react";
import type {CampaignSchedule} from "./campaign-discovery";

export type PublicationCandidate = {id:string; cell:ccc.Cell; endAt:number};
type State = CampaignSchedule["earlyPublication"];

// Verify early publication before filtering so a direct visit to Completed can
// find results too. A missing proof must never promote a row to Completed.
export function useEarlyPublications(candidates:PublicationCandidate[], client?:ccc.Client, protocol?:ccc.Cell) {
  const cache = useQueryClient();
  const request = useMemo(() => {
    if (process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA !== "1" || client?.addressPrefix !== "ckt" || !protocol) return null;
    const now = Date.now();
    const pending = candidates.filter(item => item.endAt > now);
    return pending.length ? {client, protocol, pending} : null;
  }, [candidates, client, protocol]);
  const [snapshot, setSnapshot] = useState<{request: NonNullable<typeof request>; states: Map<string, State>}>();
  const initial = useMemo(() => new Map<string, State>(request?.pending.map(item=>[item.id, "checking"])), [request]);
  useEffect(() => {
    if (!request) return;
    let active = true;
    const queue = request.pending.values();
    async function check() {
      for (const item of queue) {
        if (!active || !request) return;
        let state: State;
        try {
          const published = await readListPublication(cache, request.client, request.protocol, item.cell, item.id, false);
          state = published ? "confirmed" : undefined;
        } catch {
          state = "unavailable";
        }
        if (!active) return;
        setSnapshot(previous => ({
          request, states: new Map(previous?.request === request ? previous.states : initial).set(item.id, state),
        }));
      }
    }
    // Keep at most two additional pool reads in flight for the whole list.
    void check();
    void check();
    return () => {active = false;};
  }, [cache, initial, request]);
  return snapshot?.request === request ? snapshot.states : initial;
}
