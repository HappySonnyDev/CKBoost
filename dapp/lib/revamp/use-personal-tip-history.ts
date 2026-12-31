"use client";

import {personalTipHistoryKey} from "./public-read-keys";
import {useQuery} from "@tanstack/react-query";
import type {ccc} from "@ckb-ccc/connector-react";
import {withProfileDeadline, type ProfileReadScope} from "./profile-model";
import {readPersonalTipHistory} from "./personal-tip-transactions";

/** Profiles and proposals read the same public wallet history. Filter by
 * proposal only after the read so navigation can reuse the same result. */
export function usePersonalTipHistory(
  scope: ProfileReadScope | null, wallet: {lockHash: string; lock: ccc.Script} | null,
) {
  return useQuery({
    queryKey: personalTipHistoryKey(scope, wallet?.lockHash),
    enabled: Boolean(scope && wallet),
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    // Consuming TanStack's observer signal cancels the last reader on tab
    // unmount. Let this public, wallet-scoped query finish within its own budget.
    queryFn: async ({client, queryKey}) => {
      const cache = client.getQueryCache(), query = cache.find({queryKey});
      const controller = new AbortController();
      const unsubscribe = cache.subscribe(event => {
        if (event.query !== query) return;
        // An explicit replacement or cache removal retires the old scan.
        if (event.type === "removed" || (event.type === "updated" && event.action.type === "fetch"))
          controller.abort();
      });
      try {
        return await withProfileDeadline(async active => {
          const read = () => readPersonalTipHistory(scope!, wallet!.lock, active);
          const invalidated = query?.state.isInvalidated;
          const events = await read();
          // A confirmed tip may invalidate the initial read before it has any
          // data. TanStack joins that pending promise, so verify again once.
          return !invalidated && query?.state.isInvalidated ? read() : events;
        }, controller.signal, 180_000, "Personal tip history timed out. Please retry.");
      } finally {
        unsubscribe();
      }
    },
  });
}
