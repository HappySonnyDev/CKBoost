import "./read-only.js";
import "./preview.css";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RevampThemeProvider } from "@/components/revamp/theme";
import { DiscoveryProvider } from "@/lib/revamp/discovery-provider";
import { ProtocolProvider } from "@/lib/providers/protocol-provider";
import { RevampHomePage } from "@/components/revamp/home-page";
import { LeaderboardPage } from "@/components/revamp/leaderboard-page";
import { PublicTippingPage } from "@/components/revamp/public-tipping";
import { PublicTipDetail } from "@/components/revamp/public-tip-detail";
import { PublicContributorPage } from "@/components/revamp/public-contributor-page";
import { ContributorCampaignPage } from "@/components/revamp/contributor-page";
import { Link, usePathname, useSearchParams, useRouter } from "./navigation";

const client = new QueryClient({defaultOptions:{queries:{staleTime:60_000,retry:false}}});
function Page() {
  const page = usePathname();
  const router = useRouter();
  const params = useSearchParams();
  if (page === "/revamp") return <DiscoveryProvider><RevampHomePage/></DiscoveryProvider>;
  const match = page.match(/^\/revamp\/(campaign|tipping|contributors)\/(0x[a-f0-9]{64})$/i);
  const id = match?.[2].toLowerCase();
  let view;
  if (page === "/revamp/leaderboard") {
    view = <LeaderboardPage selectedPeriod={params.get("period") || "all"}
      onSelectPeriod={id => router.replace(page + (id === "all" ? "" : "?period="+encodeURIComponent(id)),{scroll:false})}/>;
  } else if (page === "/revamp/tipping") view = <PublicTippingPage/>;
  else if (match?.[1] === "campaign") view = <ContributorCampaignPage key={id} campaignTypeId={id}/>;
  else if (match?.[1] === "tipping") view = <PublicTipDetail key={id} tipId={id}/>;
  else if (match?.[1] === "contributors") view = <PublicContributorPage key={id} lockHash={id}/>;
  else view = <main className="qa-missing"><h1>This page is not in the public preview.</h1><Link href="/revamp">← Back to campaigns</Link></main>;
  return <ProtocolProvider readMode="current">{view}</ProtocolProvider>;
}
createRoot(document.getElementById("app")).render(
  <QueryClientProvider client={client}><RevampThemeProvider><Page/></RevampThemeProvider></QueryClientProvider>
);
