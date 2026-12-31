"use client";

import {createContext, useContext, type ReactNode} from "react";
import {usePathname} from "next/navigation";
import {ADMIN_NAVIGATION} from "./admin-navigation";
import {AdminTabSession, useAdminTabSession} from "./admin-tab-session";
import {useAdminOverview} from "./use-admin-overview";

const Overview = createContext<ReturnType<typeof useAdminOverview> | null>(null);

// The controller stays above the route boundary. Only the current page's UI
// mounts, but later stages of an Overview read can start while it is away.
function OverviewController({children}: {children: ReactNode}) {
  const overview = useAdminOverview(usePathname() === ADMIN_NAVIGATION[0].href);
  return <Overview.Provider value={overview}>{children}</Overview.Provider>;
}

function ListContent({children}: {children: ReactNode}) {
  return useAdminTabSession() ? <OverviewController>{children}</OverviewController> : children;
}

export function AdminListSession({children}: {children: ReactNode}) {
  return <AdminTabSession><ListContent>{children}</ListContent></AdminTabSession>;
}

export function useSessionOverview() {
  const overview = useContext(Overview);
  if (!overview) throw new Error("Overview requires an Admin list session.");
  return overview;
}
