import {fireEvent,render,screen,waitFor}from'@testing-library/react';
import {ccc}from'@ckb-ccc/connector-react';
import {CampaignReviewersWorkspace}from'../campaign-reviewers-workspace';
import {readCreationAuthorization}from'@/lib/revamp/creation-authorization';
import {prepareCampaignReviewers,campaignReviewerAction}from'@/lib/revamp/campaign-reviewer-actions';
import {encodeCampaignReviewers}from'@/lib/revamp/reviewer-access';
const id='0x'+'aa'.repeat(32),actor='0x'+'bb'.repeat(32);let mockSigner:unknown,mockSaved:unknown,mockSnapshot:any;
jest.mock('@ckb-ccc/connector-react',()=>({ccc:{...jest.requireActual('@ckb-ccc/core'),useSigner:()=>mockSigner,useCcc:()=>({open:jest.fn()})}}));
jest.mock('../site-shell',()=>({RevampSiteShell:({children}:{children:React.ReactNode})=><>{children}</>}));
jest.mock('../theme',()=>({useRevampTheme:()=>({theme:'dark',portalContainer:null})}));
jest.mock('../ui',()=>({...jest.requireActual('../ui'),RevampSelect:({label,value,options,onValueChange,disabled}:any)=><select aria-label={label} value={value} disabled={disabled} onChange={e=>onValueChange(e.target.value)}>{options.map((o:any)=><option key={o.value} value={o.value}>{o.label}</option>)}</select>}));
jest.mock('@/lib/revamp/creation-authorization',()=>({readCreationAuthorization:jest.fn(async()=>mockSnapshot)}));
jest.mock('@/lib/revamp/reward-qa-scope',()=>({assertRewardQaScope:jest.fn()}));
jest.mock('@/lib/revamp/reviewer-access-code',()=>({reviewerPermissionsEnabled:()=>true}));
jest.mock('@/lib/revamp/campaign-reviewer-actions',()=>({prepareCampaignReviewers:jest.fn(),campaignReviewerAction:{read:()=>mockSaved,sign:jest.fn(),broadcast:jest.fn(),confirmation:jest.fn(),archiveConfirmed:jest.fn()}}));
beforeEach(()=>{jest.clearAllMocks();mockSaved=null;mockSigner={client:{}};mockSnapshot={signer:mockSigner,campaignTypeId:id,client:{},lockHash:actor,campaignCell:{outPoint:{txHash:id}},campaignData:{metadata:{title:'Reviewer campaign'},staff_lock_hash_vec:[]},capabilities:{canManageStaff:true,canViewSubmissions:true,canEditCampaign:true}};jest.mocked(readCreationAuthorization).mockImplementation(async()=>mockSnapshot);});
function mount(){return render(<CampaignReviewersWorkspace campaignTypeId={id}/>);}
function reviewer(permission:'view'|'edit',accepted:boolean){mockSnapshot.capabilities={canManageStaff:false,canViewSubmissions:accepted,canEditCampaign:accepted&&permission==='edit'};mockSnapshot.campaignData.staff_lock_hash_vec=encodeCampaignReviewers([{lock:actor,permission,accepted}]);}
test('loads without signing; editing/removing/undoing only changes the pending draft',async()=>{reviewer('view',true);mockSnapshot.capabilities.canManageStaff=true;mount();await screen.findByText('Accepted');fireEvent.click(screen.getByRole('button',{name:'Remove reviewer 1'}));expect(screen.getByText('No reviewers yet.')).toBeInTheDocument();fireEvent.click(screen.getByRole('button',{name:'Undo'}));expect(screen.getByText('Accepted')).toBeInTheDocument();expect(prepareCampaignReviewers).not.toHaveBeenCalled();expect(campaignReviewerAction.sign).not.toHaveBeenCalled();});
test('pending invitee sees acceptance only, and review never signs automatically',async()=>{reviewer('view',false);jest.mocked(prepareCampaignReviewers).mockResolvedValue({actorLockHash:actor,operation:'accept',addedStorageShannons:'0',feeShannons:'100000'}as never);mount();fireEvent.click(await screen.findByRole('button',{name:'Review acceptance'}));await screen.findByRole('button',{name:'Confirm & sign'});expect(screen.queryByRole('button',{name:'Remove reviewer 1'})).not.toBeInTheDocument();expect(screen.queryByText('View submissions and export →')).not.toBeInTheDocument();expect(campaignReviewerAction.sign).not.toHaveBeenCalled();});
test.each(['view','edit']as const)('accepted %s exposes actual permitted business links only',async permission=>{reviewer(permission,true);mount();await screen.findByText(`Your ${permission==='edit'?'Edit':'View'} permission is accepted.`);expect(screen.getByText('View submissions and export →')).toBeInTheDocument();expect(Boolean(screen.queryByText('Edit campaign →'))).toBe(permission==='edit');expect(screen.queryByRole('button',{name:'Review acceptance'})).not.toBeInTheDocument();expect(screen.getByLabelText('Permission for reviewer 1')).toBeDisabled();});
test('restored broadcast attempts offer confirmation without a second signature',async()=>{reviewer('view',false);mockSaved={actorLockHash:actor,phase:'broadcast-attempted',transactionHash:id};mount();await screen.findByRole('button',{name:'Check confirmation'});expect(screen.queryByRole('button',{name:'Confirm & sign'})).not.toBeInTheDocument();expect(screen.queryByRole('button',{name:'Submit saved signature'})).not.toBeInTheDocument();expect(campaignReviewerAction.sign).not.toHaveBeenCalled();});
test('changing wallets hides old transaction actions while the new permission read is pending',async()=>{mockSaved={actorLockHash:actor,phase:'signed',transactionHash:id};const view=mount();await screen.findByRole('button',{name:'Submit saved signature'});jest.mocked(readCreationAuthorization).mockReturnValue(new Promise(()=>{}));mockSigner={client:{}};view.rerender(<CampaignReviewersWorkspace campaignTypeId={id}/>);await waitFor(()=>expect(screen.queryByRole('button',{name:'Submit saved signature'})).not.toBeInTheDocument());expect(campaignReviewerAction.sign).not.toHaveBeenCalled();});

test('pasting a lock hash in the default address field adds the actual pending reviewer without a signature',async()=>{
 mount();const identifier=await screen.findByLabelText('Reviewer address or lock hash');
 expect(screen.getByLabelText('Reviewer input method')).toHaveValue('address');
 fireEvent.change(identifier,{target:{value:'  '+actor.toUpperCase()+'  '}});
 expect(screen.getByLabelText('Reviewer input method')).toHaveValue('hash');
 fireEvent.click(screen.getByRole('button',{name:'Add reviewer'}));
 expect(await screen.findByText('Pending acceptance')).toBeInTheDocument();
 expect(screen.getByText('Reviewer added to pending changes. Review and sign to send the invitation.')).toBeInTheDocument();
 expect(identifier).toHaveValue('');expect(screen.getByRole('button',{name:'Review permission changes'})).toBeEnabled();
 expect(prepareCampaignReviewers).not.toHaveBeenCalled();expect(campaignReviewerAction.sign).not.toHaveBeenCalled();expect(campaignReviewerAction.broadcast).not.toHaveBeenCalled();
});
test.each(['0x1234','0x'+'0'.repeat(64)])('invalid hash %s is explained at the input and refocused, without staging a reviewer',async value=>{
 mount();const identifier=await screen.findByLabelText('Reviewer address or lock hash');fireEvent.change(identifier,{target:{value}});fireEvent.click(screen.getByRole('button',{name:'Add reviewer'}));
 const error=await screen.findByRole('alert');expect(error).toHaveTextContent('complete, nonzero 32-byte lock hash');expect(identifier).toHaveAttribute('aria-invalid','true');expect(identifier).toHaveAttribute('aria-describedby',error.id);expect(identifier.parentElement).toContainElement(error);expect(identifier).toHaveFocus();expect(screen.getByText('No reviewers yet.')).toBeInTheDocument();
 fireEvent.change(identifier,{target:{value:actor}});expect(screen.queryByRole('alert')).not.toBeInTheDocument();expect(identifier).toHaveAttribute('aria-invalid','false');expect(campaignReviewerAction.sign).not.toHaveBeenCalled();
});
test('changing the input method preserves pasted text and a full hash is recognized at submit too',async()=>{
 mount();const identifier=await screen.findByLabelText('Reviewer address or lock hash');fireEvent.change(identifier,{target:{value:actor}});fireEvent.change(screen.getByLabelText('Reviewer input method'),{target:{value:'address'}});expect(identifier).toHaveValue(actor);
 fireEvent.click(screen.getByRole('button',{name:'Add reviewer'}));expect(await screen.findByText('Pending acceptance')).toBeInTheDocument();expect(screen.getByLabelText('Reviewer input method')).toHaveValue('hash');
});
test('duplicate reviewer gives an adjacent error and does not add a second row',async()=>{
 reviewer('view',true);mockSnapshot.capabilities.canManageStaff=true;mount();await screen.findByText('Accepted');fireEvent.change(screen.getByLabelText('Reviewer address or lock hash'),{target:{value:actor}});fireEvent.click(screen.getByRole('button',{name:'Add reviewer'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('already a reviewer');expect(screen.getAllByRole('group',{name:/Reviewer \d/})).toHaveLength(1);expect(campaignReviewerAction.sign).not.toHaveBeenCalled();
});
