import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import { Suspense } from "react";
import { AdminRewardsPage } from "@/components/revamp/admin-rewards-page";
export default function Page(){return <Suspense fallback={<LoadingSkeleton label="Loading Rewards & Recognition…" lines={3} />}><AdminRewardsPage/></Suspense>;}
