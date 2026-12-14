import {notFound} from "next/navigation";
import {PublicContributorPage} from "@/components/revamp/public-contributor-page";
export default async function Page({params}:{params:Promise<{hash:string}>}){const{hash}=await params;if(!/^0x[0-9a-f]{64}$/i.test(hash))notFound();return <PublicContributorPage lockHash={hash.toLowerCase()}/>;}
