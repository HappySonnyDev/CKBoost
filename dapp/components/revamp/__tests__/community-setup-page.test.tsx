import {act,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {CommunitySetupPage} from '../community-setup-page';
import * as upgrade from '@/lib/revamp/community-upgrade';
import {COMMUNITY_RELEASE} from '@/lib/ckb/community-release-pins.mjs';
const owner={hash:()=> 'owner',eq:(v:unknown)=>v===owner};
let mockSigner: {getRecommendedAddressObj:jest.Mock}|undefined;
const mockOpen=jest.fn();
jest.mock('@ckb-ccc/connector-react',()=>({ccc:{...jest.requireActual('@ckb-ccc/core'),useSigner:()=>mockSigner,useCcc:()=>({open:mockOpen})}}));
jest.mock('@/lib/ckb/isolated-runtime.mjs',()=>({getIsolatedRuntime:()=>{const {COMMUNITY_RELEASE:r}=jest.requireActual('@/lib/ckb/community-release-pins.mjs');return {schema:'ckboost-isolated-testnet-runtime/v5',profileHash:r.profileHash,protocol:{typeHash:r.protocolHash}};}}));
jest.mock('@/lib/revamp/reward-workflow-code',()=>({workflowOperatorLock:()=>owner}));
jest.mock('@/lib/revamp/community-upgrade',()=>({prepareCommunityUpgrade:jest.fn(),checkCommunityUpgrade:jest.fn(),loadCommunityUpgradeStorage:jest.fn(async()=>localStorage),communityUpgradeAction:{read:jest.fn(()=>null),sign:jest.fn(),broadcast:jest.fn()}}));
jest.mock('../site-shell',()=>({RevampSiteShell:({children}:{children:React.ReactNode})=><>{children}</>}));
jest.mock('../ui',()=>({RevampButton:({loading,variant,...p}:React.ButtonHTMLAttributes<HTMLButtonElement>&{loading?:boolean;variant?:string})=><button {...p} disabled={p.disabled||loading}/> }));
function signer(){return {getRecommendedAddressObj:jest.fn().mockResolvedValue({script:owner})};}
const prepared={growthShannons:'6944000000000',feeShannons:'1000000',transactionHex:'0x'} as unknown as upgrade.CommunityUpgradePrepared;
beforeEach(()=>{jest.clearAllMocks();mockSigner=signer();global.fetch=jest.fn(async url=>{const p=[...Object.values(COMMUNITY_RELEASE.codes),COMMUNITY_RELEASE.claimCode].find(p=>p.path===url)!;return {ok:true,arrayBuffer:async()=>new Uint8Array(p.byteLength).buffer} as Response;});});
// The binary hash check is separately covered in the closed release-body tests.
async function review(){await waitFor(()=>expect(screen.getByRole('button',{name:'Review QA release'})).toBeEnabled());fireEvent.click(screen.getByRole('button',{name:'Review QA release'}));}
test('an equivalent restored signer does not discard an in-flight preview or ask for a signature',async()=>{
 let resolve!:(p:upgrade.CommunityUpgradePrepared)=>void;
 jest.mocked(upgrade.prepareCommunityUpgrade).mockImplementation(()=>new Promise(r=>{resolve=r;}));
 // Return the pinned digest while the page checks fetched test executables.
 const ccc=require('@ckb-ccc/connector-react').ccc;
 const hash=jest.spyOn(ccc,'hashCkb').mockImplementation((v:unknown)=>[...Object.values(COMMUNITY_RELEASE.codes),COMMUNITY_RELEASE.claimCode].find(p=>p.byteLength===(v as Uint8Array).length)!.dataHash);
 const fromBytes=jest.spyOn(ccc.Transaction,'fromBytes').mockReturnValue({toBytes:()=>new Uint8Array(558750)} as never);
 try{const view=render(<CommunitySetupPage/>);await review();await waitFor(()=>expect(upgrade.prepareCommunityUpgrade).toHaveBeenCalledTimes(1));mockSigner=signer();view.rerender(<CommunitySetupPage/>);await waitFor(()=>expect(mockSigner!.getRecommendedAddressObj).toHaveBeenCalled());await act(async()=>{resolve(prepared);});await screen.findByRole('button',{name:'Continue to wallet'});expect(screen.getByText('69440 tCKB')).toBeInTheDocument();expect(upgrade.communityUpgradeAction.sign).not.toHaveBeenCalled();expect(upgrade.communityUpgradeAction.broadcast).not.toHaveBeenCalled();}finally{hash.mockRestore();fromBytes.mockRestore();}
});
test('another wallet cannot review or retain a previous body',async()=>{mockSigner={getRecommendedAddressObj:jest.fn().mockResolvedValue({script:{eq:()=>false}})};render(<CommunitySetupPage/>);await screen.findByRole('alert');expect(screen.getByRole('button',{name:'Review QA release'})).toBeDisabled();expect(upgrade.prepareCommunityUpgrade).not.toHaveBeenCalled();expect(upgrade.communityUpgradeAction.sign).not.toHaveBeenCalled();});
