"use client";

import {usePathname} from "next/navigation";
import type { ReactNode } from "react";
import { NostrProvider } from "@/lib/providers/nostr-provider";
import { ProtocolProvider } from "@/lib/providers/protocol-provider";

export default function RevampBusinessProviders({ children }: { children: ReactNode }) {
  const path = usePathname();
  return <NostrProvider><ProtocolProvider readMode="current" reusePublicProtocol={path === "/revamp/profile"}>{children}</ProtocolProvider></NostrProvider>;
}
