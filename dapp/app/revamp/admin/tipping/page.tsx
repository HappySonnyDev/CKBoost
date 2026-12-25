import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import {Suspense} from "react";
import {AdminTippingPage} from "@/components/revamp/admin-tipping";
export default function Page(){return <Suspense fallback={<LoadingSkeleton label="Loading Tipping…" lines={3} />}><AdminTippingPage/></Suspense>;}
