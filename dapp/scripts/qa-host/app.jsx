import "./site.css";
import {Component, Suspense, lazy, useMemo, useEffect} from "react";
import {createRoot} from "react-dom/client";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {ccc} from "@ckb-ccc/connector-react";
import {PendingTransactionProvider} from "@/lib/providers/pending-transaction-provider";
import {RevampThemeProvider} from "@/components/revamp/theme";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {AdminListSession} from "@/lib/revamp/admin-list-session";
import {ADMIN_NAVIGATION} from "@/lib/revamp/admin-navigation";
import {DiscoveryProvider} from "@/lib/revamp/discovery-provider";
import {ProtocolProvider} from "@/lib/providers/protocol-provider";
import {setLogLevel} from "ssri-ckboost/logging";
import {Link, usePathname, useSearchParams, useRouter} from "./navigation";
import {getIsolatedRuntime} from "./runtime.mjs";
import routes, {tabs} from "qa-routes";
import QaUdtFaucet from "./qaudt-faucet";

setLogLevel("error");
const profile = getIsolatedRuntime();
const client = new ccc.ClientPublicTestnet({url:profile.rpcUrl,fallbacks:[],timeout:12000});
const cache = new QueryClient({defaultOptions:{queries:{staleTime:60_000,retry:false}}});
function Unavailable() {
  return <main className="qa-missing"><h1>This page is unavailable on Testnet QA.</h1>
    <Link href="/revamp">← Back to campaigns</Link></main>;
}
function Redirect({href}) {
  const router = useRouter();
  useEffect(() => { router.replace(href); }, [router,href]);
  return null;
}
class Boundary extends Component {
  state={failed:false};
  static getDerivedStateFromError(){ return {failed:true}; }
  render(){return this.state.failed ? <Unavailable/> : this.props.children;}
}
function route(path, query) {
  for (const [pattern, load] of routes) {
    const match = pattern.exec(path);
    if (!match) continue;
    return lazy(async () => {
      const {default: Page} = await load();
      // Resolve server route wrappers with their existing QA guards. Synchronous
      // pages, including those with hooks, must remain React components.
      if (Page.constructor.name !== "AsyncFunction") return {default:Page};
      try {
        const node = await Page({params:Promise.resolve(match.groups ?? {}),
          searchParams:Promise.resolve(Object.fromEntries(query))});
        return {default:() => node};
      } catch(error) {
        return {default:error.href ? () => <Redirect href={error.href}/> : Unavailable};
      }
    });
  }
  return Unavailable;
}
function App() {
  const path = usePathname(), query = useSearchParams();
  const Page = useMemo(() => path === "/revamp/qaudt-faucet" ? QaUdtFaucet : tabs.get(path) ?? route(path,query),[path,path.includes("/funding") || path.includes("/claims") || path.includes("/badges/") ? query : null]);
  const content = <Boundary key={path}><Suspense fallback={<div className="qa-missing"><LoadingSkeleton label="Loading Testnet QA…" lines={3}/></div>}><Page/></Suspense></Boundary>;
  if (path === "/revamp") return <DiscoveryProvider>{content}</DiscoveryProvider>;
  if (path === "/revamp/leaderboard" || path === "/revamp/tipping") return content;
  return <ProtocolProvider readMode="current" reusePublicProtocol={path === "/revamp/profile"}>
    {ADMIN_NAVIGATION.some(tab => tab.href === path) ? <AdminListSession>{content}</AdminListSession> : content}
  </ProtocolProvider>;
}
const root = document.getElementById("app");
if (location.origin !== "https://ckboost-revamp-qa.netlify.app" || client.addressPrefix !== "ckt" ||
    ccc.Script.from(profile.protocol.typeScript).hash() !== profile.protocol.typeHash) {
  root.textContent = "This build can only run on the independent CKBoost Testnet QA site.";
} else {
  createRoot(root).render(<QueryClientProvider client={cache}><ccc.Provider defaultClient={client}>
    <PendingTransactionProvider><RevampThemeProvider><App/></RevampThemeProvider></PendingTransactionProvider>
  </ccc.Provider></QueryClientProvider>);
}
