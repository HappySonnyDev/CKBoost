import {act,fireEvent,render,screen,waitFor,within}from'@testing-library/react';
import {CampaignReviewersWorkspace}from'../campaign-reviewers-workspace';
import {readCreationAuthorization}from'@/lib/revamp/creation-authorization';
import {prepareCampaignReviewers,campaignReviewerAction}from'@/lib/revamp/campaign-reviewer-actions';
import {encodeCampaignReviewers}from'@/lib/revamp/reviewer-access';
let mockMutationBlock="";
jest.mock("@/lib/revamp/use-campaign-mutation",()=>({useCampaignMutationBlock:()=>mockMutationBlock}));

test("the published campaign keeps reviewer receipts accessible without offering a new signature",async()=>{
  mockMutationBlock="Campaign concluded.";
  try{
    reviewer("view",true);
    mockSnapshot.capabilities.canManageStaff=true;
    mockSaved={actorLockHash:actor,phase:"signed",transactionHash:id};
    mount();
    expect(await screen.findByRole("button",{name:"Check confirmation"})).toBeEnabled();
    expect(screen.getByRole("button",{name:"Save transaction receipt"})).toBeEnabled();
    expect(screen.getByRole("button",{name:"Submit saved signature"})).toBeDisabled();
    expect(screen.queryByText("Review permission changes")).not.toBeInTheDocument();
  }finally{mockMutationBlock="";}
});
const id='0x'+'aa'.repeat(32),actor='0x'+'bb'.repeat(32);let mockSigner:unknown,mockSaved:unknown,mockSnapshot:ReturnType<typeof makeSnapshot>;
function makeSnapshot(signer:unknown){return {signer,campaignTypeId:id,client:{},lockHash:actor,campaignCell:{outPoint:{txHash:id,index:0n}},campaignData:{metadata:{title:'Reviewer campaign'},staff_lock_hash_vec:[] as string[]},capabilities:{canManageStaff:true,canViewSubmissions:true,canEditCampaign:true}};}
jest.mock('@ckb-ccc/connector-react',()=>({ccc:{...jest.requireActual('@ckb-ccc/core'),useSigner:()=>mockSigner,useCcc:()=>({open:jest.fn()})}}));
jest.mock('../site-shell',()=>({RevampSiteShell:({children}:{children:React.ReactNode})=><>{children}</>}));
jest.mock('../theme',()=>({useRevampTheme:()=>({theme:'dark',portalContainer:null})}));
jest.mock('../ui',()=>({...jest.requireActual('../ui'),RevampSelect:({label,value,options,onValueChange,disabled}:{label:string;value:string;options:{label:string;value:string}[];onValueChange:(v:string)=>void;disabled?:boolean})=><select aria-label={label} value={value} disabled={disabled} onChange={e=>onValueChange(e.target.value)}>{options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select>}));
jest.mock('@/lib/revamp/creation-authorization',()=>({readCreationAuthorization:jest.fn(async()=>mockSnapshot)}));
jest.mock('@/lib/revamp/reward-qa-scope',()=>({assertRewardQaScope:jest.fn()}));
jest.mock('@/lib/revamp/reviewer-access-code',()=>({reviewerPermissionsEnabled:()=>true}));
jest.mock('@/lib/revamp/campaign-reviewer-actions',()=>({prepareCampaignReviewers:jest.fn(),campaignReviewerAction:{read:()=>mockSaved,sign:jest.fn(),broadcast:jest.fn(),confirmation:jest.fn(),archiveConfirmed:jest.fn()}}));
beforeEach(()=>{jest.clearAllMocks();mockSaved=null;mockSigner={client:{}};mockSnapshot=makeSnapshot(mockSigner);jest.mocked(readCreationAuthorization).mockImplementation(async()=>mockSnapshot as unknown as Awaited<ReturnType<typeof readCreationAuthorization>>);});
function mount(){return render(<CampaignReviewersWorkspace campaignTypeId={id}/>);}
test.each(['view','edit'] as const)('pending %s explains when access begins and returns focus after preview',async permission=>{
  reviewer(permission,false);
  jest.mocked(prepareCampaignReviewers).mockResolvedValueOnce({actorLockHash:actor,campaign:{outPoint:{txHash:id,index:'0'}},operation:'accept',addedStorageShannons:'0',feeShannons:'100000'} as never);
  mount();
  expect(await screen.findByRole('heading',{level:1,name:'Reviewer invitation'})).toBeVisible();
  expect(screen.getByText(/After confirmation,/)).toHaveTextContent(permission==='view'?'You cannot edit or approve.':'Only the owner and platform admins can manage reviewers.');
  fireEvent.click(screen.getByRole('button',{name:'Review acceptance'}));
  const panel=await screen.findByRole('region',{name:'Reviewer transaction review'});
  expect(panel).toHaveFocus();
  expect(panel).toHaveTextContent('Accept '+(permission==='edit'?'Edit':'View')+' permission for '+actor);
  expect(panel).toHaveTextContent('Network fee: 0.001 tCKB');
  fireEvent.click(screen.getByRole('button',{name:'Back'}));
  expect(screen.getByRole('button',{name:'Review acceptance'})).toHaveFocus();
  expect(screen.queryByRole('button',{name:'Confirm & sign'})).toBeNull();
  expect(campaignReviewerAction.sign).not.toHaveBeenCalled();
  expect(campaignReviewerAction.broadcast).not.toHaveBeenCalled();
});
function reviewer(permission:'view'|'edit',accepted:boolean){mockSnapshot.capabilities={canManageStaff:false,canViewSubmissions:accepted,canEditCampaign:accepted&&permission==='edit'};mockSnapshot.campaignData.staff_lock_hash_vec=encodeCampaignReviewers([{lock:actor,permission,accepted}]);}
test('loads without signing; editing/removing/undoing only changes the pending draft',async()=>{reviewer('view',true);mockSnapshot.capabilities.canManageStaff=true;mount();await screen.findByText('Accepted');fireEvent.click(screen.getByRole('button',{name:'Remove reviewer 1'}));expect(screen.queryByText('Current reviewers')).toBeNull();fireEvent.click(screen.getByRole('button',{name:'Undo'}));expect(screen.getByText('Accepted')).toBeInTheDocument();expect(prepareCampaignReviewers).not.toHaveBeenCalled();expect(campaignReviewerAction.sign).not.toHaveBeenCalled();});
test('pending invitee sees acceptance only, and review never signs automatically',async()=>{reviewer('view',false);jest.mocked(prepareCampaignReviewers).mockResolvedValue({actorLockHash:actor,campaign:{outPoint:{txHash:id,index:'0'}},operation:'accept',addedStorageShannons:'0',feeShannons:'100000'}as never);mount();expect(await screen.findByText('Pending acceptance')).toBeVisible();fireEvent.click(await screen.findByRole('button',{name:'Review acceptance'}));await screen.findByRole('button',{name:'Confirm & sign'});expect(screen.queryByRole('button',{name:'Remove reviewer 1'})).not.toBeInTheDocument();expect(screen.queryByText('View submissions and export →')).not.toBeInTheDocument();expect(campaignReviewerAction.sign).not.toHaveBeenCalled();});
test.each(['view','edit']as const)('accepted %s exposes actual permitted business links only',async permission=>{reviewer(permission,true);mount();await screen.findByText(`Your ${permission==='edit'?'Edit':'View'} permission is accepted.`);expect(screen.getByText('View submissions and export →')).toBeInTheDocument();expect(Boolean(screen.queryByText('Edit campaign →'))).toBe(permission==='edit');expect(screen.queryByRole('button',{name:'Review acceptance'})).not.toBeInTheDocument();expect(screen.getByLabelText('Permission for reviewer 1')).toBeDisabled();});
test('restored broadcast attempts offer confirmation without a second signature',async()=>{reviewer('view',false);mockSaved={actorLockHash:actor,phase:'broadcast-attempted',transactionHash:id};mount();await screen.findByRole('button',{name:'Check confirmation'});expect(screen.queryByRole('button',{name:'Confirm & sign'})).not.toBeInTheDocument();expect(screen.queryByRole('button',{name:'Submit saved signature'})).not.toBeInTheDocument();expect(campaignReviewerAction.sign).not.toHaveBeenCalled();});
test('changing wallets hides old transaction actions while the new permission read is pending',async()=>{mockSaved={actorLockHash:actor,phase:'signed',transactionHash:id};const view=mount();await screen.findByRole('button',{name:'Submit saved signature'});jest.mocked(readCreationAuthorization).mockReturnValue(new Promise(()=>{}));mockSigner={client:{}};view.rerender(<CampaignReviewersWorkspace campaignTypeId={id}/>);await waitFor(()=>expect(screen.queryByRole('button',{name:'Submit saved signature'})).not.toBeInTheDocument());expect(campaignReviewerAction.sign).not.toHaveBeenCalled();});

test('pasting a lock hash in the default address field adds the actual pending reviewer without a signature',async()=>{
 mount();const identifier=await screen.findByLabelText('Reviewer address or lock hash');
 expect(screen.getByLabelText('Reviewer input method')).toHaveValue('address');
 fireEvent.change(identifier,{target:{value:'  '+actor.toUpperCase()+'  '}});
 expect(screen.getByLabelText('Reviewer input method')).toHaveValue('hash');
 fireEvent.click(screen.getByRole('button',{name:'Invite reviewer'}));
 expect(await screen.findByText('Draft')).toBeInTheDocument();
 expect(screen.getByText('Reviewer added to pending changes. Review and sign to send the invitation.')).toBeInTheDocument();
 expect(identifier).toHaveFocus();
 expect(identifier).toHaveValue('');expect(screen.getByRole('button',{name:'Review permission changes'})).toBeEnabled();
 expect(prepareCampaignReviewers).not.toHaveBeenCalled();expect(campaignReviewerAction.sign).not.toHaveBeenCalled();expect(campaignReviewerAction.broadcast).not.toHaveBeenCalled();
});
test.each(['0x1234','0x'+'0'.repeat(64)])('invalid hash %s is explained at the input and refocused, without staging a reviewer',async value=>{
 mount();const identifier=await screen.findByLabelText('Reviewer address or lock hash');fireEvent.change(identifier,{target:{value}});fireEvent.click(screen.getByRole('button',{name:'Invite reviewer'}));
 const error=await screen.findByRole('alert');expect(error).toHaveTextContent('complete, nonzero 32-byte lock hash');expect(identifier).toHaveAttribute('aria-invalid','true');expect(identifier).toHaveAttribute('aria-describedby',error.id);expect(identifier.parentElement).toContainElement(error);expect(identifier).toHaveFocus();expect(screen.queryByText('Current reviewers')).toBeNull();
 fireEvent.change(identifier,{target:{value:actor}});expect(screen.queryByRole('alert')).not.toBeInTheDocument();expect(identifier).toHaveAttribute('aria-invalid','false');expect(campaignReviewerAction.sign).not.toHaveBeenCalled();
});
test('changing the input method preserves pasted text and a full hash is recognized at submit too',async()=>{
 mount();const identifier=await screen.findByLabelText('Reviewer address or lock hash');fireEvent.change(identifier,{target:{value:actor}});fireEvent.change(screen.getByLabelText('Reviewer input method'),{target:{value:'address'}});expect(identifier).toHaveValue(actor);
 fireEvent.click(screen.getByRole('button',{name:'Invite reviewer'}));expect(await screen.findByText('Draft')).toBeInTheDocument();expect(screen.getByLabelText('Reviewer input method')).toHaveValue('hash');
});
test('duplicate reviewer gives an adjacent error and does not add a second row',async()=>{
 reviewer('view',true);mockSnapshot.capabilities.canManageStaff=true;mount();await screen.findByText('Accepted');fireEvent.change(screen.getByLabelText('Reviewer address or lock hash'),{target:{value:actor}});fireEvent.click(screen.getByRole('button',{name:'Invite reviewer'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('already a reviewer');expect(screen.getAllByRole('group',{name:/Reviewer \d/})).toHaveLength(1);expect(campaignReviewerAction.sign).not.toHaveBeenCalled();
});
test("removing the sole draft invite returns to an unchanged list and undo restores it",async()=>{
  mount();
  const field=await screen.findByLabelText('Reviewer address or lock hash');
  fireEvent.change(field,{target:{value:id}});
  fireEvent.click(screen.getByRole('button',{name:'Invite reviewer'}));
  await screen.findByText('Draft');
  fireEvent.click(screen.getByRole('button',{name:'Remove reviewer 1'}));
  expect(screen.getByRole('button',{name:'Review permission changes'})).toBeDisabled();
  expect(screen.getByRole('button',{name:'Undo'})).toHaveFocus();
  fireEvent.click(screen.getByRole('button',{name:'Undo'}));
  expect(screen.getByLabelText('Permission for reviewer 1')).toHaveFocus();
  expect(screen.getByText('Draft')).toBeVisible();
  expect(screen.getByRole('button',{name:'Review permission changes'})).toBeEnabled();
  expect(prepareCampaignReviewers).not.toHaveBeenCalled();
});
test("undo returns focus to the restored reviewer even when another reviewer remains",async()=>{
  mockSnapshot.campaignData.staff_lock_hash_vec=encodeCampaignReviewers([
    {lock:id,permission:"view",accepted:true},
    {lock:actor,permission:"edit",accepted:true},
  ]);
  mount();
  fireEvent.click(await screen.findByRole("button",{name:"Remove reviewer 2"}));
  const undo=screen.getByRole("button",{name:"Undo"});
  expect(undo).toHaveFocus();
  fireEvent.click(undo);
  expect(screen.getByLabelText("Permission for reviewer 2")).toHaveFocus();
  expect(screen.getAllByText("Accepted")).toHaveLength(2);
  expect(screen.getByRole("button",{name:"Review permission changes"})).toBeDisabled();
  expect(prepareCampaignReviewers).not.toHaveBeenCalled();
});
test("permission review shows the full lock and the exact choice and can be cancelled",async()=>{
  const nextWords=encodeCampaignReviewers([{lock:id,permission:"view",accepted:false}]);
  jest.mocked(prepareCampaignReviewers).mockResolvedValue({actorLockHash:actor,campaign:{outPoint:{txHash:id,index:'0'}},operation:'manage',nextWords,addedStorageShannons:'9600000000',feeShannons:'100000'} as never);
  mount();
  const field=await screen.findByLabelText('Reviewer address or lock hash');
  fireEvent.change(field,{target:{value:id}});
  fireEvent.click(screen.getByRole('button',{name:'Invite reviewer'}));
  await screen.findByText('Draft');
  fireEvent.click(screen.getByRole('button',{name:'Review permission changes'}));
  expect(screen.getByText(/Preparing the Testnet transaction/)).toBeVisible();
  expect(screen.queryByText('Pending acceptance')).not.toBeInTheDocument();
  const review=await screen.findByRole('list',{name:'Permission changes'});
  expect(screen.getByRole('region',{name:'Reviewer transaction review'})).toHaveFocus();
  expect(screen.queryByText(/Preparing the Testnet transaction/)).not.toBeInTheDocument();
  expect(review).toHaveTextContent(id);
  expect(review).toHaveTextContent('View');
  expect(screen.getByText(/Additional storage/)).toHaveTextContent("96 tCKB");
  expect(screen.getByLabelText("Permission for reviewer 1")).toBeDisabled();
  fireEvent.click(screen.getByRole("button",{name:"Back"}));
  expect(screen.queryByText("Confirm & sign")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Permission for reviewer 1")).toBeEnabled();
  expect(campaignReviewerAction.sign).not.toHaveBeenCalled();
});

test('shows progress by the saved receipt and archives only after confirmation',async()=>{
  mockSaved={actorLockHash:actor,operation:'manage',phase:'broadcast-attempted',transactionHash:id};
  jest.mocked(campaignReviewerAction.confirmation)
    .mockResolvedValueOnce({status:'pending', confirmations:4})
    .mockResolvedValueOnce({status:'confirmed', confirmations:6});
  jest.mocked(campaignReviewerAction.archiveConfirmed).mockImplementationOnce(async()=>{
    mockSaved=null;
    mockSnapshot.campaignData.staff_lock_hash_vec=encodeCampaignReviewers([{lock:id,permission:'view',accepted:false}]);
  });
  mount();
  const receipt=await screen.findByRole('region',{name:'Reviewer transaction receipt'});
  expect(screen.getByRole('link',{name:'View transaction'})).toHaveAttribute('href','https://pudge.explorer.nervos.org/transaction/'+id);
  fireEvent.click(screen.getByRole('button',{name:'Check confirmation'}));
  expect(await screen.findByText(/4\/6/)).toBeVisible();
  expect(receipt).toContainElement(screen.getByText(/4\/6/));
  expect(campaignReviewerAction.archiveConfirmed).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Check confirmation'}));
  expect(await screen.findByText('Pending acceptance')).toBeVisible();
  expect(screen.getByText('Reviewer permissions confirmed.')).toBeVisible();
  expect(campaignReviewerAction.archiveConfirmed).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button',{name:'Check confirmation'})).toBeNull();
  expect(screen.getByRole('button',{name:'Review permission changes'})).toBeDisabled();
  expect(campaignReviewerAction.sign).not.toHaveBeenCalled();
  expect(campaignReviewerAction.broadcast).not.toHaveBeenCalled();
});

test("changed permission preview shows the old access, new access and acceptance gap",async()=>{
  mockSnapshot.campaignData.staff_lock_hash_vec=encodeCampaignReviewers([{lock:id,permission:"view",accepted:true}]);
  const nextWords=encodeCampaignReviewers([{lock:id,permission:"edit",accepted:false}]);
  jest.mocked(prepareCampaignReviewers).mockResolvedValueOnce({actorLockHash:actor,campaign:{outPoint:{txHash:id,index:"0"}},operation:"manage",nextWords,addedStorageShannons:"0",feeShannons:"100000"} as never);
  mount();
  await screen.findByText("Accepted");
  const select=screen.getByLabelText("Permission for reviewer 1");
  // Radix scrolls the keyboard selection into view. jsdom has no layout implementation.
  const scroll=Object.getOwnPropertyDescriptor(HTMLElement.prototype,"scrollIntoView");
  Object.defineProperty(HTMLElement.prototype,"scrollIntoView",{configurable:true,value:jest.fn()});
  try {
    fireEvent.keyDown(select,{key:"Enter"});
    fireEvent.click(await screen.findByRole("option",{name:"Edit"}));
  } finally {
    if(scroll)Object.defineProperty(HTMLElement.prototype,"scrollIntoView",scroll);
    else Reflect.deleteProperty(HTMLElement.prototype,"scrollIntoView");
  }
  fireEvent.click(screen.getByRole("button",{name:"Review permission changes"}));
  const review=await screen.findByRole("list",{name:"Permission changes"});
  expect(review).toHaveTextContent("View → Edit");
  expect(review).toHaveTextContent(/until they accept the new permission/);
  expect(review).toHaveTextContent(id);
  expect(campaignReviewerAction.sign).not.toHaveBeenCalled();
});

test.each([{txHash:actor,index:"0"},{txHash:id,index:"1"}])("rejects a preview from a changed campaign input %j",async outPoint=>{
  jest.mocked(prepareCampaignReviewers).mockResolvedValueOnce({actorLockHash:actor,campaign:{outPoint},operation:"manage"} as never);
  mount();
  fireEvent.change(await screen.findByLabelText("Reviewer address or lock hash"),{target:{value:id}});
  fireEvent.click(screen.getByRole("button",{name:"Invite reviewer"}));
  await screen.findByText("Draft");
  fireEvent.click(screen.getByRole("button",{name:"Review permission changes"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("Refresh permissions");
  expect(screen.queryByRole("button",{name:"Confirm & sign"})).toBeNull();
  expect(campaignReviewerAction.sign).not.toHaveBeenCalled();
});

test('a saved signature before submission has no Explorer link and never resubmits automatically',async()=>{
  mockSaved={actorLockHash:actor,operation:'accept',phase:'signed',transactionHash:id};
  mount();
  expect(await screen.findByRole('button',{name:'Submit saved signature'})).toBeEnabled();
  expect(screen.queryByRole('link',{name:'View transaction'})).toBeNull();
  expect(campaignReviewerAction.broadcast).not.toHaveBeenCalled();
});

const signedReceipt={actorLockHash:actor,operation:"accept",phase:"signed",transactionHash:id,transactionHex:"0xab"} as const;
async function openAcceptancePreview(){
  reviewer("edit",false);
  jest.mocked(prepareCampaignReviewers).mockResolvedValueOnce({
    actorLockHash:actor,campaign:{outPoint:{txHash:id,index:"0"}},operation:"accept",
    addedStorageShannons:"0",feeShannons:"100000",
  } as never);
  mount();
  fireEvent.click(await screen.findByRole("button",{name:"Review acceptance"}));
  return screen.findByRole("button",{name:"Confirm & sign"});
}

test("keeps the signature, submission and status check distinct, even after a lost response",async()=>{
  let releaseSignature!:()=>void, loseResponse!:()=>void;
  jest.mocked(campaignReviewerAction.sign).mockImplementationOnce(async(_signer,_value,_guard,_storage,onWalletRequest)=>{
    onWalletRequest?.();
    await new Promise<void>(resolve=>{releaseSignature=resolve;});
    mockSaved=signedReceipt;
    return signedReceipt as never;
  });
  jest.mocked(campaignReviewerAction.broadcast).mockImplementationOnce(async()=>{
    await new Promise<void>(resolve=>{loseResponse=resolve;});
    mockSaved={...signedReceipt,phase:"broadcast-attempted"};
    throw Error("Node response lost");
  });
  const sign=await openAcceptancePreview();
  fireEvent.click(sign);
  expect(screen.getByRole("progressbar",{name:"Invitation acceptance steps"})).toHaveAttribute("aria-valuenow","1");
  expect(sign).toBeDisabled();
  await act(async()=>releaseSignature());
  const panel=within(screen.getByRole("region",{name:"Reviewer transaction receipt"}));
  expect(panel.getByRole("status")).toHaveTextContent("Submitting to CKB Testnet");
  expect(screen.getByRole("progressbar",{name:"Invitation acceptance steps"})).toHaveAttribute("aria-valuenow","2");
  expect(panel.getByRole("button",{name:"Submit saved signature"})).toBeDisabled();
  expect(panel.queryByText(/No submission is recorded/)).toBeNull();
  await act(async()=>loseResponse());
  expect(panel.getByRole("alert")).toHaveTextContent("Node response lost");
  expect(panel.queryByRole("button",{name:"Submit saved signature"})).toBeNull();
  expect(panel.getByRole("link",{name:"View transaction"})).toHaveAttribute("href","https://pudge.explorer.nervos.org/transaction/"+id);
  jest.mocked(campaignReviewerAction.confirmation).mockResolvedValueOnce({status:"unknown",confirmations:0});
  fireEvent.click(panel.getByRole("button",{name:"Check confirmation"}));
  expect(panel.getByRole("status")).toHaveTextContent("Checking this transaction");
  expect(await panel.findByText(/could not be verified yet/)).toBeVisible();
  expect(campaignReviewerAction.sign).toHaveBeenCalledTimes(1);
  expect(campaignReviewerAction.broadcast).toHaveBeenCalledTimes(1);
});

test("a signature saved by another tab cannot be sent by confirming a different preview",async()=>{
  const sign=await openAcceptancePreview();
  mockSaved=signedReceipt;
  fireEvent.click(sign);
  const panel=within(await screen.findByRole("region",{name:"Reviewer transaction receipt"}));
  expect(panel.getByRole("alert")).toHaveTextContent("saved transaction changed");
  expect(panel.getByRole("button",{name:"Submit saved signature"})).toBeEnabled();
  expect(campaignReviewerAction.sign).not.toHaveBeenCalled();
  expect(campaignReviewerAction.broadcast).not.toHaveBeenCalled();
});

test("checking an unsubmitted signature does not send it and a failed preflight keeps recovery visible",async()=>{
  mockSaved=signedReceipt;
  jest.mocked(campaignReviewerAction.confirmation).mockResolvedValueOnce({status:"unknown",confirmations:0});
  jest.mocked(campaignReviewerAction.broadcast).mockRejectedValueOnce(Error("Preflight timed out"));
  mount();
  const panel=within(await screen.findByRole("region",{name:"Reviewer transaction receipt"}));
  fireEvent.click(panel.getByRole("button",{name:"Check confirmation"}));
  expect(await panel.findByText(/submit the saved signature without signing again/)).toBeVisible();
  expect(campaignReviewerAction.broadcast).not.toHaveBeenCalled();
  fireEvent.click(panel.getByRole("button",{name:"Submit saved signature"}));
  expect(await panel.findByRole("alert")).toHaveTextContent("Preflight timed out");
  expect(panel.getByRole("button",{name:"Submit saved signature"})).toBeEnabled();
  expect(campaignReviewerAction.sign).not.toHaveBeenCalled();
  expect(campaignReviewerAction.broadcast).toHaveBeenCalledTimes(1);
});

test("pre-signing errors appear beside the wallet action",async()=>{
  jest.mocked(campaignReviewerAction.sign).mockRejectedValueOnce(Error("Wallet rejected the request"));
  fireEvent.click(await openAcceptancePreview());
  const panel=within(screen.getByRole("region",{name:"Reviewer transaction review"}));
  expect(await panel.findByRole("alert")).toHaveTextContent("Wallet rejected the request");
  expect(panel.queryByText(/requesting your wallet signature/)).toBeNull();
  expect(campaignReviewerAction.broadcast).not.toHaveBeenCalled();
});
