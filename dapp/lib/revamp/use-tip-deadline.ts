"use client";

import {useEffect} from "react";
import type {AdminTipRow} from "./admin-tipping-model";

// Update the list and any open review at the next deadline, without changing
// the wallet session, invalidating the history cache or submitting a transaction.
export function useTipDeadline(rows: readonly AdminTipRow[] | null, setNow: (time: number) => void) {
  const next = rows?.reduce((at,row) => {
    if (row.expiresAt == null || (row.status !== "pending" && row.status !== "endorsing")) return at;
    return Math.min(at, row.expiresAt);
  }, Infinity);
  useEffect(() => {
    if (next === undefined || !Number.isFinite(next)) return;
    const deadline = next;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function schedule() {
      // A one-month proposal can exceed the browser's signed 32-bit timer limit.
      const delay = Math.min(2_147_483_647, Math.max(0, deadline - Date.now()));
      timer = setTimeout(checkDeadline, delay);
    }
    function checkDeadline() {
      if (timer === undefined) return;
      clearTimeout(timer);
      timer = undefined;
      const now = Date.now();
      if (now < deadline) schedule();
      else setNow(now);
    }
    // Frozen tabs and pages restored from the back/forward cache may have overdue timers.
    function onVisibilityChange() {
      if (document.visibilityState === "visible") checkDeadline();
    }
    schedule();
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pageshow", checkDeadline);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pageshow", checkDeadline);
    };
  }, [next, setNow]);
}
