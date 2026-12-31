"use client";

import {createContext, useContext, useEffect, useMemo, useState, type ReactNode} from "react";
import {ccc} from "@ckb-ccc/connector-react";
import {usePathname} from "next/navigation";
import {ADMIN_NAVIGATION} from "./admin-navigation";

// Overview reads can outlive an individual tab, but never belong to the
// next wallet session. React Strict Mode reattaches effects in the same tick.
let sessionId = 0;
function createSession() {
  const reads = new AbortController();
  let active = false;
  return {
    id: ++sessionId,
    signal: reads.signal,
    attach() {
      active = true;
      return () => {
        active = false;
        queueMicrotask(() => { if (!active) reads.abort(); });
      };
    },
  };
}

const Session = createContext<ReturnType<typeof createSession> | null>(null);

// Only the five list views share a session. Keep listening for in-place
// account changes even while the affected tab is unmounted.
export function AdminTabSession({children}: {children: ReactNode}) {
  const path = usePathname();
  const signer = ccc.useSigner();
  const {signerInfo, client} = ccc.useCcc();
  const [revision, setRevision] = useState(0);
  useEffect(() => signer?.onReplaced?.(() => setRevision(value => value + 1)), [signer, revision]);
  const isList = ADMIN_NAVIGATION.some(tab => tab.href === path);
  const session = useMemo(() => isList
    ? {signer, signerInfo, client, revision, ...createSession()} : null,
    [isList, signer, signerInfo, client, revision]);
  useEffect(() => session?.attach(), [session]);
  return <Session.Provider value={session}>
    {children}
  </Session.Provider>;
}

export function useAdminTabSession() {
  return useContext(Session);
}
