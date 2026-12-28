"use client";

import {createContext, useContext, useEffect, useMemo, useState, type ReactNode} from "react";
import {ccc} from "@ckb-ccc/connector-react";
import {usePathname} from "next/navigation";
import {ADMIN_NAVIGATION} from "./admin-navigation";

const Session = createContext<object | null>(null);

// Only the five list views share a session. Keep listening for in-place
// account changes even while the affected tab is unmounted.
export function AdminTabSession({children}: {children: ReactNode}) {
  const path = usePathname();
  const signer = ccc.useSigner();
  const {signerInfo, client} = ccc.useCcc();
  const [revision, setRevision] = useState(0);
  useEffect(() => signer?.onReplaced?.(() => setRevision(value => value + 1)), [signer, revision]);
  const session = useMemo(() => ({signer, signerInfo, client, revision}), [signer, signerInfo, client, revision]);
  return <Session.Provider value={ADMIN_NAVIGATION.some(tab => tab.href === path) ? session : null}>
    {children}
  </Session.Provider>;
}

export function useAdminTabSession() {
  return useContext(Session);
}
