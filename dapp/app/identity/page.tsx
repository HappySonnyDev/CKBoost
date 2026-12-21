import {Suspense} from "react";
import {RevampThemeProvider} from "@/components/revamp/theme";
import {RevampSiteShell} from "@/components/revamp/site-shell";
import {IdentityPage} from "@/components/revamp/identity-page";
import {LoadingSkeleton} from "@/components/ui/loading-skeleton";

export default function VerifyIdentity() {
  return <RevampThemeProvider>
    <RevampSiteShell>
      <Suspense fallback={<LoadingSkeleton label="Loading identity" lines={5} />}>
        <IdentityPage />
      </Suspense>
    </RevampSiteShell>
  </RevampThemeProvider>;
}
