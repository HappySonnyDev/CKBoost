import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { CompletionClaims } from "@/components/revamp/completion-claims";

export const dynamic = "force-dynamic";

// The parent QA layout checks Testnet, the profile and the protocol. Netlify's
// local proxy may send the internal Next port instead of the browser port.
export default async function Page() {
  const host = (await headers()).get("host") ?? "";
  if (!/^(?:localhost|127\.0\.0\.1):900[45]$/.test(host)) notFound();
  return <CompletionClaims selfPoints />;
}
