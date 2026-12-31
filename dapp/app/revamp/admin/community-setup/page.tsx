import {CommunitySetupPage} from '@/components/revamp/community-setup-page';
import {notFound} from 'next/navigation';
import {getIsolatedRuntime} from '@/lib/ckb/isolated-runtime.mjs';
import {COMMUNITY_RELEASE} from '@/lib/ckb/community-release-pins.mjs';
export default function Page(){
 const runtime=getIsolatedRuntime();
 if(!runtime||runtime.profileHash!==COMMUNITY_RELEASE.profileHash||runtime.protocol.typeHash!==COMMUNITY_RELEASE.protocolHash)notFound();
 return <CommunitySetupPage/>;
}
