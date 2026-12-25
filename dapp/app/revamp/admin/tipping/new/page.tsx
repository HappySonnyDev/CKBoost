import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {Suspense} from "react";
import {AdminTipNewPage} from "@/components/revamp/admin-tipping";
export default function Page(){return <Suspense fallback={<LoadingSkeleton label="Loading proposal form…" lines={3} />}><AdminTipNewPage/></Suspense>;}
