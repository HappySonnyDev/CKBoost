"use client";

import { useSessionOverview } from "@/lib/revamp/admin-list-session";
import { ADMIN_OVERVIEW_NAVIGATION } from "@/lib/revamp/admin-navigation";
import { AdminOverview } from "./admin-overview";
import { RevampSiteShell } from "./site-shell";

const navigation = ADMIN_OVERVIEW_NAVIGATION.map(({id, href}) => ({id, href}));

export function AdminOverviewPage() {
  const overview = useSessionOverview();
  return <RevampSiteShell><AdminOverview {...overview} navigation={navigation} /></RevampSiteShell>;
}
