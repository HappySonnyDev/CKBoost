"use client";
import {useQuery} from "@tanstack/react-query";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {useNostr, DEFAULT_NOSTR_RELAYS} from "@/lib/providers/nostr-provider";
import {fetchNeventWithCache} from "@/lib/nostr/browser-fetch";
import {decodeTippingContent} from "./tipping-content";

function isolated() {
  try {
    return Boolean(getIsolatedRuntime());
  } catch {
    // Invalid QA configuration must not fall through to public relays.
    return true;
  }
}

export function useTippingDescription(reference: string | undefined) {
  const {nostr} = useNostr();
  const local = isolated();
  const query = useQuery({
    queryKey: ["tipping-contribution-content", local ? "isolated" : "public", reference],
    enabled: reference !== undefined,
    retry: false,
    staleTime: 300_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      let text = reference ?? "";
      for (let i = 0; i < 3; i++) {
        if (!text.startsWith("nevent1")) return decodeTippingContent(text);
        if (local) {
          const {readProposalDescription} = await import("./qa-proposal-description");
          return readProposalDescription(text);
        }
        text = (await fetchNeventWithCache({nostr, neventId: text, configuredRelays: DEFAULT_NOSTR_RELAYS})).event.content;
      }
      throw new Error("The contribution description has too many nested references.");
    },
  });
  return {...query, local};
}
