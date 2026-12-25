import {Suspense} from "react";
import {redirect} from "next/navigation";
import {RevampThemeProvider} from "@/components/revamp/theme";
import {RevampSiteShell} from "@/components/revamp/site-shell";
import {IdentityPage} from "@/components/revamp/identity-page";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";

export default function VerifyIdentity() {
  if (process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA === "1") redirect("/revamp/profile/identity");
  return <RevampThemeProvider>
    <RevampSiteShell>
      <Suspense fallback={<LoadingSkeleton label="Loading identity" lines={5} />}>
        <IdentityPage />
      </Suspense>
    </RevampSiteShell>
  </RevampThemeProvider>;
}
