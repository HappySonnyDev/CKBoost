"use client";

import type {ReactNode} from "react";
import {RevampSiteShell} from "./site-shell";
import {AdminFrame, type AdminNavigationItem} from "./admin-tabs";

export function AdminSectionShell({activeTab, children}: {activeTab: AdminNavigationItem["id"]; children: ReactNode}) {
  return <RevampSiteShell><AdminFrame active={activeTab}>{children}</AdminFrame></RevampSiteShell>;
}
