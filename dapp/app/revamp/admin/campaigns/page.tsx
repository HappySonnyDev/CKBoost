import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {Suspense} from "react";
import {AdminCampaignsPage} from "@/components/revamp/admin-campaigns-page";
export default function Page(){return <Suspense fallback={<LoadingSkeleton label="Loading campaigns…" lines={3} />}><AdminCampaignsPage/></Suspense>;}
