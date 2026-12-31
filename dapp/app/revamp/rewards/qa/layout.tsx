import {notFound} from "next/navigation";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";

export const dynamic="force-dynamic";

/** No route is served by a shared/mainnet deployment, including production builds. */
export default function RewardQaLayout({children}:{children:React.ReactNode}) {
 let allowed=false;
 try{const runtime=getIsolatedRuntime();allowed=runtime?.network==="testnet"&&runtime.profileHash==="0x4faf44b759bbcd6218fdb86acb3a27b28c1d41a867c21a60d0b169745563ee06"&&runtime.protocol.typeHash==="0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034";}catch{/* Invalid configuration never falls back to the shared protocol. */}
 if(!allowed)notFound();
 return children;
}
