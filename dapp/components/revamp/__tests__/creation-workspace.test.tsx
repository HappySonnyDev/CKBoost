import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CreationWorkspace } from "../creation-workspace";
import { creationRewardsEnabled } from "@/lib/revamp/creation-reward-funding";
import { publishCreation } from "@/lib/revamp/creation-publish";
import { creationStorageKey, readCreationStore, saveCreationDraft, saveCreationTemplate } from "@/lib/revamp/creation-store";
import { newCreationModel } from "@/lib/revamp/creation-model";

const hash=(value:string)=>`0x${value.repeat(64)}`;
const mockAdmin=hash("a"),mockProtocolHash=hash("b"),mockOutsider=hash("c");
const mockClient={},mockOpen=jest.fn(),mockPush=jest.fn();
const mockAdminSigner={getRecommendedAddressObj:async()=>({script:{hash:()=>mockAdmin}})};
const mockOutsiderSigner={getRecommendedAddressObj:async()=>({script:{hash:()=>mockOutsider}})};
let mockSigner:typeof mockAdminSigner|undefined;
let mockRewardsEnabled=false;
jest.mock("@/lib/revamp/creation-reward-funding",()=>({creationRewardsEnabled:jest.fn(()=>mockRewardsEnabled),creationRewardCatalog:async()=>[{id:"ckb",symbol:"tCKB",decimals:8,max:(1n<<64n)-1n},{id:"0xb904a80d4e2dd2f27d9a22cf151e33657e1e628ad724821a3f6b12744fe2669e",symbol:"QAUDT",decimals:0,max:(1n<<128n)-1n}]}));
const mockProtocol={protocolCell:{cellOutput:{type:{hash:()=>mockProtocolHash}}},protocolData:{protocol_config:{admin_lock_hash_vec:[mockAdmin]},campaigns_approved:[]},error:null};
const mockPending={pendingTransactions:[] as {txHash:string;status:string}[],register:jest.fn(),remove:jest.fn(),refresh:jest.fn(),explorerBaseUrl:"https://example.com/tx/"};
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{useSigner:()=>mockSigner,useCcc:()=>({client:mockClient,open:mockOpen}),hexFrom:(value:string)=>value}}));
jest.mock("@/lib/revamp/creation-access",()=>({useCreationAuthorization:()=>{
  const React=jest.requireActual<typeof import("react")>("react");
  const current=mockSigner;
  const [resolved,setResolved]=React.useState(null as null|{signer:typeof mockSigner;hash:string});
  React.useEffect(()=>{let cancelled=false;if(current){current.getRecommendedAddressObj().then(address=>{if(!cancelled)setResolved({signer:current,hash:address.script.hash()});});}return()=>{cancelled=true;};},[current]);
  const snapshot=resolved&&resolved.signer===mockSigner?{...mockProtocol,lockHash:resolved.hash,capabilities:{canCreateCampaign:mockProtocol.protocolData.protocol_config.admin_lock_hash_vec.includes(resolved.hash),canEditCampaign:false}}:undefined;
  return {snapshot,loading:Boolean(mockSigner&&!snapshot),error:undefined};
}}));
jest.mock("@/lib/revamp/creation-submission-check",()=>({useCreationSubmissionCheck:()=>({result:undefined,loading:false,error:undefined})}));
jest.mock("@/lib/providers/pending-transaction-provider",()=>({usePendingTransactions:()=>mockPending}));
jest.mock("@/hooks/use-nostr-fetch",()=>({useNostrFetch:()=>({fetchSubmission:jest.fn()})}));
jest.mock("@/hooks/use-nostr-storage",()=>({useNostrStorage:()=>({storeCampaignContent:{mutateAsync:jest.fn()}})}));
jest.mock("@/hooks/use-campaign-cover-image",()=>({useCampaignCoverImage:()=>({src:null,isLoading:false})}));
jest.mock("@/lib/revamp/campaign-rewards",()=>({buildCampaignRewards:()=>[]}));
jest.mock("@/lib/revamp/creation-publish",()=>({publishCreation:jest.fn()}));
jest.mock("@/lib/revamp/reward-qa-deadline", () => ({reviewRewardQaDeadline: jest.fn(), submitRewardQaDeadline: jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells",()=>({fetchCampaignByTypeId:jest.fn()}));
jest.mock("@/lib/ckb/deployment-manager",()=>({deploymentManager:{getCurrentNetwork:()=>"testnet"}}));
jest.mock("next/navigation",()=>({useRouter:()=>({push:mockPush})}));
jest.mock("../site-shell",()=>({RevampSiteShell:({children}:{children:React.ReactNode})=><div>{children}</div>}));
jest.mock("../theme",()=>({useRevampTheme:()=>({portalContainer:document.body,theme:"dark"})}));

describe("organizer workspace account and draft behavior",()=>{
  // Radix scrolls the focused option into view when the difficulty menu opens.
  const scrollIntoView = HTMLElement.prototype.scrollIntoView;
  beforeAll(() => { HTMLElement.prototype.scrollIntoView = jest.fn(); });
  afterAll(() => { HTMLElement.prototype.scrollIntoView = scrollIntoView; });
  beforeAll(()=>Object.defineProperty(crypto,"randomUUID",{configurable:true,value:()=>"new-draft-id"}));
  describe("homepage campaign creation", () => {
    const key = creationStorageKey({network:"testnet", protocol:mockProtocolHash, wallet:mockAdmin});
    afterEach(() => {window.history.replaceState({}, "", "/");});

    it("applies the selected local template to a new draft and keeps existing drafts, dates and staff separate", async () => {
      saveCreationDraft(key, "prior", {...newCreationModel(),title:"My saved draft"}, true);
      const template = saveCreationTemplate(key, "Build", {...newCreationModel(),title:"New campaign", rules:["No spam"]});
      const store = readCreationStore(key);
      // Legacy local templates may contain authority and schedule data.
      Object.assign(store.templates[0].model, {start:"2025-01-01",end:"2025-02-01",staff:[mockOutsider]});
      localStorage.setItem(key, JSON.stringify(store));
      window.history.replaceState({}, "", "/revamp/campaigns/new#template=" + template.id);
      mockSigner=mockAdminSigner;
      render(<CreationWorkspace/>);
      await waitFor(() => expect(screen.getByLabelText("Campaign title")).toHaveValue("New campaign"));
      expect(screen.getByText("Template applied")).toBeInTheDocument();
      expect(screen.getByText("Template applied").closest("button")).toHaveAttribute("data-tone","success");
      expect(screen.getByRole("button",{name:"Launch campaign"})).toBeDisabled();
      fireEvent.click(screen.getByRole("button",{name:"Dismiss notification · Template applied"}));
      expect(screen.queryByText("Template applied")).toBeNull();
      expect(screen.getByRole("button",{name:/required fields to complete before launch/})).toBeInTheDocument();
      expect(screen.queryByText("Campaign drafts")).not.toBeInTheDocument();
      expect(window.location.hash).toBe("");
      expect(readCreationStore(key).drafts).toEqual(store.drafts);
      fireEvent.click(screen.getByRole("button",{name:"Save draft"}));
      const [saved, prior] = readCreationStore(key).drafts;
      expect(saved.id).not.toBe("prior");
      expect(saved.saved).toMatchObject({title:"New campaign", rules:["No spam"], start:"",end:"",staff:[]});
      expect(prior).toEqual(store.drafts[0]);
      expect(publishCreation).not.toHaveBeenCalled();
    });

    it("starts blank even with an existing draft", async () => {
      saveCreationDraft(key, "prior", {...newCreationModel(), title:"Prior campaign"}, true);
      window.history.replaceState({}, "", "/revamp/campaigns/new#blank");
      mockRewardsEnabled=true;
      mockSigner=mockAdminSigner;
      render(<CreationWorkspace/>);
      await waitFor(() => expect(screen.getByLabelText("Campaign title")).toBeEnabled());
      expect(screen.getByLabelText("Campaign title")).toHaveValue("");
      expect(screen.queryByText("Campaign drafts")).not.toBeInTheDocument();
      expect(readCreationStore(key).drafts[0].title).toBe("Prior campaign");
      expect(screen.getByLabelText("Campaign difficulty")).toHaveTextContent("Easy");
      for (const field of ["Campaign title", "One-sentence summary", "Full description", "Difficulty level", "Start time", "End time"]) {
        expect(screen.getByText(field, {selector:".fieldLabel > span"})).toHaveTextContent("*");
      }
      expect(screen.getByRole("button",{name:"Draft history"})).toBeEnabled();
      expect(screen.getByRole("button",{name:"More actions"})).toBeEnabled();
      expect(screen.getByText("To be set")).toBeInTheDocument();
      expect(screen.getByRole("button",{name:"Launch campaign"})).toBeDisabled();
      fireEvent.click(screen.getByRole("button",{name:/required fields to complete before launch/}));
      expect(screen.getByRole("tab",{name:"Quests"})).toHaveAttribute("aria-selected","true");
      expect(publishCreation).not.toHaveBeenCalled();
    });

    it("keeps the save icon on every tab and hides the empty reviewers list", async () => {
      window.history.replaceState({}, "", "/revamp/campaigns/new#blank");
      mockSigner=mockAdminSigner;
      render(<CreationWorkspace/>);
      await waitFor(()=>expect(screen.getByRole("button",{name:"Save draft"})).toBeEnabled());
      for (const name of ["Overview", "Quests", "Permission"]) {
        fireEvent.click(screen.getByRole("tab", {name}));
        expect(screen.getByRole("button",{name:"Save draft"}).querySelector('[data-asset="creation-save"]')).toBeVisible();
      }
      expect(screen.queryByText("Current reviewers")).toBeNull();
      expect(screen.getByRole("button",{name:"Invite as reviewer"})).toBeVisible();
    });

    it("names untitled drafts and opens the template form from the empty list",async()=>{
      window.history.replaceState({}, "", "/revamp/campaigns/new#blank");
      mockSigner=mockAdminSigner;
      render(<CreationWorkspace/>);
      const save=screen.getByRole("button",{name:"Save draft"});
      await waitFor(()=>expect(save).toBeEnabled());
      fireEvent.click(save);
      const dialog=within(screen.getByRole("dialog",{name:"Name this draft?"}));
      fireEvent.change(dialog.getByLabelText("Draft name"),{target:{value:"My draft"}});
      fireEvent.click(dialog.getByRole("button",{name:"Save draft"}));
      expect(readCreationStore(key).drafts[0].title).toBe("My draft");
      fireEvent.keyDown(screen.getByRole("button",{name:"More actions"}),{key:"ArrowDown"});
      fireEvent.click(await screen.findByRole("menuitem",{name:"Use template"}));
      expect(await screen.findByText(/0 saved templates found/)).toBeVisible();
      fireEvent.click(screen.getByRole("button",{name:"Save as template"}));
      expect(await screen.findByLabelText("Template name")).toHaveValue("My draft");
    });

    it("only highlights inspected fields and skips confirmation on empty rows",async()=>{
      window.history.replaceState({}, "", "/revamp/campaigns/new#blank");
      mockSigner=mockAdminSigner;
      render(<CreationWorkspace/>);
      await waitFor(()=>expect(screen.getByLabelText("Campaign title")).toBeEnabled());
      fireEvent.click(screen.getByRole("button",{name:/required fields to complete before launch/}));
      const title=screen.getByLabelText("Quest 1 title");
      expect(title).toHaveAttribute("aria-invalid","true");
      fireEvent.change(title,{target:{value:"First"}});
      fireEvent.click(screen.getByRole("button",{name:"Add quest"}));
      expect(screen.getByLabelText("Quest 2 title")).toHaveAttribute("aria-invalid","false");
      const points=screen.getByLabelText("Quest 2 points") as HTMLInputElement;
      fireEvent.focus(points);
      expect([points.selectionStart,points.selectionEnd]).toEqual([0,3]);
      fireEvent.click(screen.getAllByRole("button",{name:"Add subtask"}).at(-1)!);
      const type=screen.getByLabelText("Quest 2 subtask 1 response type");
      expect(type).toHaveTextContent("Technical");
      fireEvent.keyDown(type,{key:"ArrowDown"});
      expect(screen.getAllByRole("option").map(option=>option.textContent)).toEqual(["Technical","Social","Content","Research","On-chain"]);
      fireEvent.keyDown(screen.getByRole("listbox"),{key:"Escape"});
      fireEvent.click(screen.getByRole("button",{name:"Delete subtask 1 from quest 2"}));
      fireEvent.click(screen.getAllByRole("button",{name:"Delete quest"})[1]);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByLabelText("Quest 2 title")).toBeNull();
    });

    it("adds a second rule on the first click and saves the remaining rule after removal", async () => {
      window.history.replaceState({}, "", "/revamp/campaigns/new#blank");
      mockSigner=mockAdminSigner;
      render(<CreationWorkspace/>);
      const add=screen.getByRole("button",{name:"Add rule"});
      await waitFor(() => expect(add).toBeEnabled());
      expect(screen.getByLabelText("Campaign rule 1")).toHaveValue("");
      fireEvent.click(add);
      const second=screen.getByLabelText("Campaign rule 2");
      expect(second).toHaveFocus();
      fireEvent.change(second,{target:{value:"Show your work"}});
      fireEvent.click(screen.getByRole("button",{name:"Remove rule 1"}));
      expect(screen.getByLabelText("Campaign rule 1")).toHaveFocus();
      expect(screen.getByLabelText("Campaign rule 1")).toHaveValue("Show your work");
      fireEvent.click(screen.getByRole("button",{name:"Save draft"}));
      fireEvent.click(screen.getByRole("button",{name:"Save as untitled"}));
      expect(readCreationStore(key).drafts[0].saved?.rules).toEqual(["Show your work"]);
      expect(publishCreation).not.toHaveBeenCalled();
    });

    it("explains signing and listing for a valid schedule before the first quest exists", async () => {
      window.history.replaceState({}, "", "/revamp/campaigns/new#blank");
      mockSigner=mockAdminSigner;
      render(<CreationWorkspace/>);
      const notice=/Launching requires a wallet signature\. Public listing depends on platform approval\./;
      const start=screen.getByLabelText("Start time");
      const end=screen.getByLabelText("End time");
      await waitFor(() => expect(start).toBeEnabled());
      expect(screen.queryByText(notice)).toBeNull();
      fireEvent.change(start,{target:{value:"2000-11-18T09:00"}});
      expect(start).toHaveValue("");
      fireEvent.change(start,{target:{value:"2096-11-18T09:00"}});
      expect(end).toHaveAttribute("min","2096-11-18T09:01");
      fireEvent.change(end,{target:{value:"2096-11-18T09:00"}});
      expect(end).toHaveValue("");
      fireEvent.change(end,{target:{value:"2096-11-18T08:00"}});
      expect(screen.queryByText(notice)).toBeNull();
      fireEvent.change(end,{target:{value:"2096-11-18T18:00"}});
      expect(screen.getByText(notice)).toBeInTheDocument();
      fireEvent.change(start,{target:{value:"2096-11-18T18:00"}});
      expect(end).toHaveValue("");
      expect(screen.getByRole("button",{name:"Launch campaign"})).toBeDisabled();
      expect(publishCreation).not.toHaveBeenCalled();
    });

    it("keeps long titles and custom categories intact in the preview, draft and category controls", async () => {
      window.history.replaceState({}, "", "/revamp/campaigns/new#blank");
      mockSigner=mockAdminSigner;
      render(<CreationWorkspace/>);
      const title="CKBoost"+"W".repeat(180);
      const category="Fiber"+"Y".repeat(104);
      const field=screen.getByLabelText("Campaign title");
      await waitFor(() => expect(field).toBeEnabled());
      fireEvent.change(field,{target:{value:title}});
      fireEvent.click(screen.getByRole("button",{name:"Campaign categories"}));
      const search=await screen.findByRole("combobox",{name:"Search categories"});
      fireEvent.change(search,{target:{value:category}});
      fireEvent.keyDown(search,{key:"Enter"});
      const preview=screen.getByRole("article",{name:"Live campaign preview"});
      expect(preview).toHaveTextContent(title);
      expect(preview).toHaveTextContent(category);
      fireEvent.click(screen.getByRole("button",{name:"Save draft"}));
      expect(readCreationStore(key).drafts[0].saved).toMatchObject({title,categories:[category]});
      fireEvent.click(screen.getByRole("button",{name:"Remove category "+category}));
      expect(preview).not.toHaveTextContent(category);
      expect(publishCreation).not.toHaveBeenCalled();
    });

    it("does not apply a choice from another wallet", async () => {
      const other = creationStorageKey({network:"testnet",protocol:mockProtocolHash,wallet:mockOutsider});
      const template = saveCreationTemplate(other, "Private", {...newCreationModel(),title:"Private campaign"});
      window.history.replaceState({}, "", "/revamp/campaigns/new#template=" + template.id);
      mockSigner=mockAdminSigner;
      render(<CreationWorkspace/>);
      expect(await screen.findByText(/template is unavailable/)).toBeInTheDocument();
      expect(screen.getByLabelText("Campaign title")).toHaveValue("");
      expect(readCreationStore(key).drafts).toHaveLength(0);
    });
  });
  beforeEach(()=>{localStorage.clear();jest.clearAllMocks();mockSigner=undefined;mockRewardsEnabled=false;mockPending.pendingTransactions=[];});

  it("names the quest before deletion, defaults to cancel and removes only the chosen quest", async () => {
    mockSigner=mockAdminSigner;
    render(<CreationWorkspace/>);
    await waitFor(()=>expect(screen.getByLabelText("Campaign title")).toBeEnabled());
    fireEvent.click(screen.getByRole("tab",{name:"Quests"}));
    fireEvent.change(screen.getByLabelText("Quest 1 title"),{target:{value:"Keep me"}});
    fireEvent.click(screen.getByRole("button",{name:"Add quest"}));
    fireEvent.change(screen.getByLabelText("Quest 2 title"),{target:{value:"Advanced route analysis"}});
    const request = () => fireEvent.click(screen.getAllByRole("button",{name:"Delete quest"})[1]);
    request();
    expect(screen.getByRole("dialog",{name:"Delete Quest 2?"})).toHaveAccessibleDescription(/Advanced route analysis/);
    const cancel = screen.getByRole("button",{name:"Keep quest"});
    expect(cancel).toHaveFocus();
    fireEvent.keyDown(cancel,{key:"Escape"});
    expect(screen.getByLabelText("Quest 2 title")).toHaveValue("Advanced route analysis");
    request();
    fireEvent.click(screen.getByRole("button",{name:"Delete quest"}));
    expect(screen.queryByLabelText("Quest 2 title")).toBeNull();
    expect(screen.getByLabelText("Quest 1 title")).toHaveValue("Keep me");
    expect(publishCreation).not.toHaveBeenCalled();
  });
  it("shows a read-only Figma form and connect action to visitors",()=>{
    render(<CreationWorkspace/>);
    expect(screen.getByRole("heading",{name:"Create campaign"})).toBeInTheDocument();
    expect(screen.getByRole("textbox",{name:"Campaign title"})).toBeDisabled();
    expect(screen.getByRole("button",{name:"Save draft"})).toBeDisabled();
    fireEvent.click(screen.getByRole("button",{name:"Connect wallet"}));expect(mockOpen).toHaveBeenCalledTimes(1);
  });
  it("enables an actual admin, then clears and disables the form immediately after a wallet switch",async()=>{
    mockSigner=mockAdminSigner;const view=render(<CreationWorkspace/>);
    const title=screen.getByRole("textbox",{name:"Campaign title"});await waitFor(()=>expect(title).toBeEnabled());
    fireEvent.change(title,{target:{value:"Admin draft"}});
    mockSigner=mockOutsiderSigner;view.rerender(<CreationWorkspace/>);
    expect(title).toBeDisabled();await waitFor(()=>expect(title).toHaveValue(""));
    await waitFor(()=>expect(screen.getByText("Only a currently authorized Organizer or platform admin can create campaigns.")).toBeInTheDocument());
    expect(publishCreation).not.toHaveBeenCalled();
  });
  it("updates the live preview and saves immediately without checking the deployment per keystroke",async()=>{
    mockSigner=mockAdminSigner;
    render(<CreationWorkspace/>);
    const title=screen.getByRole("textbox",{name:"Campaign title"});
    await waitFor(()=>expect(title).toBeEnabled());
    const checks=jest.mocked(creationRewardsEnabled);
    checks.mockClear();
    for(const value of ["B","Bu","Build","Build on CKB"]) {
      fireEvent.change(title,{target:{value}});
      expect(title).toHaveValue(value);
    }
    fireEvent.change(screen.getByLabelText("Campaign summary"),{target:{value:"Explore quests"}});
    const preview=within(screen.getByRole("article",{name:"Live campaign preview"}));
    expect(preview.getByText("Build on CKB")).toBeVisible();
    expect(preview.getByText("Explore quests")).toBeVisible();
    expect(checks).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button",{name:"Save draft"}));
    const key=creationStorageKey({network:"testnet",protocol:mockProtocolHash,wallet:mockAdmin});
    expect(readCreationStore(key).drafts[0].saved).toMatchObject({title:"Build on CKB",summary:"Explore quests"});
  });

  it("opens drafts only on request and resumes the selection directly",async()=>{
    const key=creationStorageKey({network:"testnet",protocol:mockProtocolHash,wallet:mockAdmin});
    const draft=newCreationModel();draft.title="Saved onboarding";saveCreationDraft(key,"saved-id",draft,true);
    mockSigner=mockAdminSigner;render(<CreationWorkspace/>);
    await waitFor(()=>expect(screen.getByLabelText("Campaign title")).toBeEnabled());
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"Draft history"}));
    await screen.findByRole("dialog",{name:"Campaign drafts"});
    expect(screen.getByRole("textbox",{name:"Campaign title",hidden:true})).toHaveValue("");
    fireEvent.click(screen.getByRole("button",{name:"Resume editing"}));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(()=>expect(screen.getByRole("textbox",{name:"Campaign title"})).toHaveValue("Saved onboarding"));
  });
  it.each([false,true])("flushes edits before switching drafts and stops on storage failure (fails=%s)",async(fails)=>{
    const key=creationStorageKey({network:"testnet",protocol:mockProtocolHash,wallet:mockAdmin});
    const other=newCreationModel();other.title="Other draft";
    saveCreationDraft(key,"other",other,true);
    mockSigner=mockAdminSigner;
    render(<CreationWorkspace/>);
    const title=screen.getByLabelText("Campaign title");
    await waitFor(()=>expect(title).toBeEnabled());
    fireEvent.change(title,{target:{value:"Latest edits"}});
    fireEvent.click(screen.getByRole("button",{name:"Draft history"}));
    fireEvent.click(screen.getByRole("radio",{name:/Other draft/}));
    const write=jest.spyOn(Storage.prototype,"setItem");
    if(fails)write.mockImplementationOnce(()=>{throw Error("Storage full");});
    try {
      fireEvent.click(screen.getByRole("button",{name:"Resume editing"}));
      expect(screen.getByLabelText("Campaign title")).toHaveValue(fails?"Latest edits":"Other draft");
      if(fails) expect(await screen.findByText(/Autosave failed: Storage full/)).toBeVisible();
      else expect(readCreationStore(key).drafts.find(d=>d.id==="new-draft-id")?.autosaved?.title).toBe("Latest edits");
    } finally {write.mockRestore();}
  });
  it("does not replace current edits with the earlier draft picker snapshot",async()=>{
    mockSigner=mockAdminSigner;render(<CreationWorkspace/>);
    const title=screen.getByLabelText("Campaign title");
    await waitFor(()=>expect(title).toBeEnabled());
    fireEvent.change(title,{target:{value:"First version"}});
    fireEvent.click(screen.getByRole("button",{name:"Save draft"}));
    fireEvent.change(title,{target:{value:"Latest version"}});
    fireEvent.click(screen.getByRole("button",{name:"Draft history"}));
    fireEvent.click(screen.getByRole("button",{name:"Resume editing"}));
    expect(screen.getByLabelText("Campaign title")).toHaveValue("Latest version");
  });
  it("autosaves only into the active account scope and supports more than one category",async()=>{
    mockSigner=mockAdminSigner;render(<CreationWorkspace/>);
    const title=screen.getByRole("textbox",{name:"Campaign title"});await waitFor(()=>expect(title).toBeEnabled());
    fireEvent.change(title,{target:{value:"My new campaign"}});
    fireEvent.click(screen.getByRole("button",{name:"Campaign categories"}));
    const categories=await screen.findByRole("combobox",{name:"Search categories"});
    fireEvent.change(categories,{target:{value:"Development,"}});expect(categories).toHaveValue("");
    fireEvent.change(categories,{target:{value:"Education"}});
    fireEvent.keyDown(categories,{key:"Enter"});
    const key=creationStorageKey({network:"testnet",protocol:mockProtocolHash,wallet:mockAdmin});
    await waitFor(()=>expect(readCreationStore(key).drafts[0]?.autosaved).toMatchObject({title:"My new campaign",categories:["Development","Education"]}),{timeout:1600});
    expect(readCreationStore(creationStorageKey({network:"testnet",protocol:mockProtocolHash,wallet:mockOutsider})).drafts).toEqual([]);
  });
  it("only offers current wallet template categories and drops a pending search when switching wallets",async()=>{
    const local=creationStorageKey({network:"testnet",protocol:mockProtocolHash,wallet:mockAdmin});
    const other=creationStorageKey({network:"testnet",protocol:mockProtocolHash,wallet:mockOutsider});
    saveCreationTemplate(local,"Mine",{...newCreationModel(),categories:["Interoperability"]});
    saveCreationTemplate(other,"Theirs",{...newCreationModel(),categories:["Other wallet"]});
    mockSigner=mockAdminSigner;
    const view=render(<CreationWorkspace/>);
    await waitFor(()=>expect(screen.getByRole("button",{name:"Campaign categories"})).toBeEnabled());
    fireEvent.click(screen.getByRole("button",{name:"Campaign categories"}));
    expect(await screen.findByRole("option",{name:"Interoperability"})).toBeVisible();
    expect(screen.queryByRole("option",{name:"Other wallet"})).toBeNull();
    fireEvent.change(screen.getByRole("combobox",{name:"Search categories"}),{target:{value:"uncommitted text"}});
    mockSigner=mockOutsiderSigner;
    view.rerender(<CreationWorkspace/>);
    expect(screen.queryByRole("combobox",{name:"Search categories"})).toBeNull();
    expect(screen.getByRole("button",{name:"Campaign categories"})).toBeDisabled();
    await screen.findByText("Only a currently authorized Organizer or platform admin can create campaigns.");
    expect(readCreationStore(local).drafts).toHaveLength(0);
    expect(readCreationStore(other).drafts).toHaveLength(0);
  });
  it("flushes an authorized draft on unmount before the autosave debounce expires",async()=>{
    mockSigner=mockAdminSigner;const view=render(<CreationWorkspace/>);
    const title=screen.getByRole("textbox",{name:"Campaign title"});await waitFor(()=>expect(title).toBeEnabled());
    fireEvent.change(title,{target:{value:"Last keystroke before Back"}});view.unmount();
    const key=creationStorageKey({network:"testnet",protocol:mockProtocolHash,wallet:mockAdmin});
    expect(readCreationStore(key).drafts[0]?.autosaved?.title).toBe("Last keystroke before Back");
  });
  it("flushes on browser traversal without rewinding or injecting history entries",async()=>{
    mockSigner=mockAdminSigner;render(<CreationWorkspace/>);
    const title=screen.getByRole("textbox",{name:"Campaign title"});await waitFor(()=>expect(title).toBeEnabled());
    fireEvent.change(title,{target:{value:"Latest browser Back draft"}});
    const back=jest.spyOn(history,"back"),go=jest.spyOn(history,"go"),push=jest.spyOn(history,"pushState");
    window.dispatchEvent(new PopStateEvent("popstate"));
    const key=creationStorageKey({network:"testnet",protocol:mockProtocolHash,wallet:mockAdmin});
    expect(readCreationStore(key).drafts[0]?.autosaved?.title).toBe("Latest browser Back draft");
    expect(back).not.toHaveBeenCalled();expect(go).not.toHaveBeenCalled();expect(push).not.toHaveBeenCalled();
    back.mockRestore();go.mockRestore();push.mockRestore();
  });
  async function launchReadyCampaign(){
    mockSigner=mockAdminSigner;render(<CreationWorkspace/>);
    const title=screen.getByRole("textbox",{name:"Campaign title"});await waitFor(()=>expect(title).toBeEnabled());
    fireEvent.keyDown(screen.getByLabelText("Campaign difficulty"), {key:"ArrowDown"});
    fireEvent.click(await screen.findByRole("option", {name:"Easy"}));
    for(const [label,value] of [["Campaign title","Ready campaign"],["Campaign summary","Summary"],["Full description","Instructions"],["Start time","2096-11-18T09:00"],["End time","2096-12-18T09:00"]])fireEvent.change(screen.getByLabelText(label),{target:{value}});
    fireEvent.click(screen.getByRole("tab",{name:"Quests"}));fireEvent.change(screen.getByRole("textbox",{name:"Quest 1 title"}),{target:{value:"First quest"}});
    fireEvent.click(screen.getByRole("button",{name:"Launch campaign"}));await waitFor(()=>expect(publishCreation).toHaveBeenCalledTimes(1));
  }
  it("only checks the signed transaction after an ambiguous broadcast timeout",async()=>{
    const key=creationStorageKey({network:"testnet",protocol:mockProtocolHash,wallet:mockAdmin});
    const txHash=hash("d") as `0x${string}`;
    jest.mocked(publishCreation).mockImplementationOnce(async options=>{
      options.onSubmissionAttempt!(txHash);
      options.onStage("broadcast","Sending transaction to CKB…");
      throw Error("RPC timeout");
    });
    await launchReadyCampaign();
    expect(JSON.parse(localStorage.getItem(key+":receipt")!)).toMatchObject({txHash});
    expect(screen.queryByRole("button",{name:"Retry"})).toBeNull();
    fireEvent.click(await screen.findByRole("button",{name:"Retry confirmation"}));
    expect(mockPending.refresh).toHaveBeenCalled();
    expect(screen.getByRole("button",{name:"Launch campaign"})).toBeDisabled();
    expect(publishCreation).toHaveBeenCalledTimes(1);
  });
  it("releases the attempt after a definite node rejection",async()=>{
    const key=creationStorageKey({network:"testnet",protocol:mockProtocolHash,wallet:mockAdmin});
    const txHash=hash("d") as `0x${string}`;
    jest.mocked(publishCreation).mockImplementationOnce(async options=>{
      options.onSubmissionAttempt!(txHash);
      options.onStage("broadcast","Sending transaction to CKB…");
      options.onSubmissionRejected!(txHash);
      throw Error("Transaction rejected");
    });
    await launchReadyCampaign();
    expect(await screen.findByRole("button",{name:"Retry"})).toBeEnabled();
    expect(mockPending.remove).toHaveBeenCalledWith(txHash);
    expect(localStorage.getItem(key+":receipt")).toBeNull();
  });
  it("keeps an explicit saved draft after wallet rejection and never shows confirmed success",async()=>{
    jest.mocked(publishCreation).mockRejectedValueOnce(new Error("Wallet rejected the signature"));
    await launchReadyCampaign();
    expect(await screen.findByRole("button",{name:"Retry"})).toBeEnabled();
    expect(await screen.findAllByText("Wallet rejected the signature")).not.toHaveLength(0);
    expect(screen.queryByText("Campaign confirmed",{exact:true})).not.toBeInTheDocument();
    const key=creationStorageKey({network:"testnet",protocol:mockProtocolHash,wallet:mockAdmin});expect(readCreationStore(key).drafts[0].saved?.title).toBe("Ready campaign");
  });
  it("adds required subtasks by default and restores deleted draft subtasks with Undo",async()=>{
    mockSigner=mockAdminSigner;render(<CreationWorkspace/>);
    await waitFor(()=>expect(screen.getByRole("textbox",{name:"Campaign title"})).toBeEnabled());
    fireEvent.click(screen.getByRole("tab",{name:"Quests"}));fireEvent.click(screen.getByRole("button",{name:"Add subtask"}));
    expect(screen.getByRole("checkbox",{name:"Required response"})).toBeChecked();
    fireEvent.change(screen.getByRole("textbox",{name:"Quest 1 subtask 1 title"}),{target:{value:"My repository"}});
    fireEvent.click(screen.getByRole("button",{name:"Delete subtask 1 from quest 1"}));
    fireEvent.click(screen.getByRole("button",{name:"Delete subtask"}));
    expect(screen.queryByRole("textbox",{name:"Quest 1 subtask 1 title"})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Undo"}));
    expect(screen.getByRole("textbox",{name:"Quest 1 subtask 1 title"})).toHaveValue("My repository");
    expect(screen.getByRole("checkbox",{name:"Required response"})).toBeChecked();
  });
  it("searches named zones and preserves the absolute instant when changing the selected zone",async()=>{
    mockSigner=mockAdminSigner;render(<CreationWorkspace/>);
    await waitFor(()=>expect(screen.getByRole("textbox",{name:"Campaign title"})).toBeEnabled());
    fireEvent.click(screen.getByRole("button",{name:"Campaign time zone"}));
    fireEvent.click(screen.getByRole("option",{name:"UTC"}));
    fireEvent.change(screen.getByLabelText("Start time"),{target:{value:"2096-11-18T09:00"}});
    fireEvent.click(screen.getByRole("button",{name:"Campaign time zone"}));
    fireEvent.change(screen.getByRole("textbox",{name:"Search named time zones"}),{target:{value:"New York"}});
    fireEvent.click(screen.getByRole("option",{name:"America/New_York"}));
    expect(screen.getByLabelText("Start time")).toHaveValue("2096-11-18T04:00");
    expect(screen.getByText(/UTC-05:00.*America\/New_York/)).toBeInTheDocument();
  });
  it("quotes the range per approval separately from totals, checks pooled capacity and removes stale rewards", async()=>{
    mockSigner=mockAdminSigner;
    mockRewardsEnabled=true;
    const key=creationStorageKey({network:"testnet",protocol:mockProtocolHash,wallet:mockAdmin});
    const asset="0xb904a80d4e2dd2f27d9a22cf151e33657e1e628ad724821a3f6b12744fe2669e";
    const model=newCreationModel();
    const first={...model.quests[0],title:"One",points:"100",rewards:[
      {id:1,asset:"ckb",amount:"100",count:"20"},{id:2,asset,amount:"5",count:"20"}
    ]};
    const second={...first,id:2,title:"Two",rewards:[{id:1,asset,amount:"10",count:"10"}]};
    const template=saveCreationTemplate(key,"Mixed",{...model,quests:[first,second],nextQuestId:3});
    window.history.replaceState({}, "", "/revamp/campaigns/new#template="+template.id);
    render(<CreationWorkspace/>);
    await screen.findByText("Template applied");
    fireEvent.click(screen.getByRole("tab",{name:"Quests"}));
    expect(screen.getByRole("button",{name:"More actions"})).toBeEnabled();
    const card=within(screen.getByRole("article",{name:"Live campaign preview"}));
    expect(await card.findByText("5–10 QAUDT")).toBeInTheDocument();
    expect(card.getByText("100 Points")).toBeInTheDocument();
    const summary=screen.getByRole("region",{name:"Upfront funding"});
    expect(summary).toHaveTextContent("2,000 tCKB");
    expect(summary).toHaveTextContent("200 QAUDT");
    fireEvent.click(screen.getByLabelText("Remove quest 2 reward 1"));
    expect(card.getByText("5 QAUDT")).toBeInTheDocument();
    expect(summary).not.toHaveTextContent("200 QAUDT");
    fireEvent.change(screen.getByLabelText("Quest 1 reward 1 amount"),{target:{value:"63"}});
    fireEvent.change(screen.getByLabelText("Quest 1 reward 1 upfront submissions"),{target:{value:"1"}});
    expect(screen.getAllByText(/Fund at least 73 tCKB/).length).toBeGreaterThan(0);
    expect(screen.getByRole("button",{name:"Fund & Launch"})).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Quest 1 reward 1 upfront submissions"),{target:{value:"2"}});
    expect(screen.queryByText(/Fund at least 73 tCKB/)).not.toBeInTheDocument();
    expect(summary).toHaveTextContent("126 tCKB");
    expect(publishCreation).not.toHaveBeenCalled();
    window.history.replaceState({}, "", "/");
  });

  it("keeps funding controls absent from the default creation flow",async()=>{
    mockSigner=mockAdminSigner;render(<CreationWorkspace/>);await waitFor(()=>expect(screen.getByRole("textbox",{name:"Campaign title"})).toBeEnabled());fireEvent.click(screen.getByRole("tab",{name:"Quests"}));expect(screen.queryByRole("button",{name:"Add token reward"})).not.toBeInTheDocument();
  });
  it("reviews exact upfront totals before passing reward settings to the existing publisher",async()=>{
    mockSigner=mockAdminSigner;mockRewardsEnabled=true;jest.mocked(publishCreation).mockResolvedValueOnce(hash("d"));render(<CreationWorkspace/>);
    await waitFor(()=>expect(screen.getByRole("textbox",{name:"Campaign title"})).toBeEnabled());
    fireEvent.keyDown(screen.getByLabelText("Campaign difficulty"), {key:"ArrowDown"});
    fireEvent.click(await screen.findByRole("option", {name:"Easy"}));
    for(const [label,value]of [["Campaign title","QA funded creation"],["Campaign summary","Summary"],["Full description","Instructions"],["Start time","2096-12-07T09:00"],["End time","2096-12-18T09:00"]])fireEvent.change(screen.getByLabelText(label),{target:{value}});
    fireEvent.click(screen.getByRole("tab",{name:"Quests"}));fireEvent.change(screen.getByLabelText("Quest 1 title"),{target:{value:"QA quest"}});fireEvent.click(screen.getByRole("button",{name:"Add token reward"}));fireEvent.change(screen.getByLabelText("Quest 1 reward 1 upfront submissions"),{target:{value:"20"}});
    expect(screen.getAllByText("2,000 tCKB").length).toBeGreaterThan(0);fireEvent.click(screen.getByRole("button",{name:"Fund & Launch"}));expect(screen.getByRole("dialog",{name:"Review campaign funding"})).toBeInTheDocument();expect(publishCreation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button",{name:"Continue to wallet"}));await waitFor(()=>expect(publishCreation).toHaveBeenCalledTimes(1));expect(jest.mocked(publishCreation).mock.calls[0][0].model.quests[0].rewards).toEqual([{id:1,asset:"ckb",amount:"100",count:"20"}]);
  });

  it("loads the editable section-one acceptance draft only inside the isolated QA feature",async()=>{
    window.history.replaceState({},"","/revamp/campaigns/new?acceptance=section1");mockSigner=mockAdminSigner;mockRewardsEnabled=true;render(<CreationWorkspace/>);await waitFor(()=>expect(screen.getByLabelText("Campaign title")).toHaveValue("CKBoost QA Rewards - Section 1"));expect(screen.getAllByText("200 tCKB").length).toBeGreaterThan(0);window.history.replaceState({},"","/");
  });
  it("creates a separate zero-funded QAUDT acceptance draft without publishing",async()=>{window.history.replaceState({},"","/revamp/campaigns/new?acceptance=section4");mockSigner=mockAdminSigner;mockRewardsEnabled=true;render(<CreationWorkspace/>);await waitFor(()=>expect(screen.getByLabelText("Campaign title")).toHaveValue("CKBoost QA Rewards - Section 4 Unfunded"));expect(publishCreation).not.toHaveBeenCalled();expect(screen.getAllByText(/0 QAUDT/).length).toBeGreaterThan(0);window.history.replaceState({},"","/");});

  it("opens the separate deadline case without inheriting an earlier acceptance publishing lock",async()=>{
    window.history.replaceState({},"","/revamp/campaigns/new?acceptance=section3");mockSigner=mockAdminSigner;mockRewardsEnabled=true;
    const key=creationStorageKey({network:"testnet",protocol:mockProtocolHash,wallet:mockAdmin})+":receipt",receipt=JSON.stringify({txHash:hash("d"),draftId:"acceptance:reward-section1"});localStorage.setItem(key,receipt);
    render(<CreationWorkspace/>);await waitFor(()=>expect(screen.getByLabelText("Campaign title")).toHaveValue("CKBoost QA Rewards - Section 3 Deadline"));expect(screen.getByRole("button",{name:"Launch campaign"})).toBeEnabled();expect(localStorage.getItem(key)).toBe(receipt);expect(mockPending.register).not.toHaveBeenCalled();expect(publishCreation).not.toHaveBeenCalled();window.history.replaceState({},"","/");
  });
  it("ignores the deadline fixture query outside the isolated reward feature",async()=>{window.history.replaceState({},"","/revamp/campaigns/new?acceptance=section3");mockSigner=mockAdminSigner;render(<CreationWorkspace/>);await waitFor(()=>expect(screen.getByRole("button",{name:"Save draft"})).toBeEnabled());expect(screen.getByLabelText("Campaign title")).toHaveValue("");expect(publishCreation).not.toHaveBeenCalled();window.history.replaceState({},"","/");});

  it("keeps an older QA section's receipt without locking a separate acceptance draft",async()=>{
    window.history.replaceState({},"","/revamp/campaigns/new?acceptance=section4");mockSigner=mockAdminSigner;mockRewardsEnabled=true;
    const key=creationStorageKey({network:"testnet",protocol:mockProtocolHash,wallet:mockAdmin})+":receipt";
    const receipt=JSON.stringify({txHash:hash("d"),draftId:"acceptance:reward-section1",title:"Previous campaign"});localStorage.setItem(key,receipt);
    render(<CreationWorkspace/>);await waitFor(()=>expect(screen.getByRole("button",{name:"Fund & Launch"})).toBeEnabled());
    expect(screen.getByRole("button",{name:"Save draft"})).toBeEnabled();expect(localStorage.getItem(key)).toBe(receipt);expect(mockPending.register).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button",{name:"Fund & Launch"}));expect(await screen.findByRole("dialog",{name:"Review campaign funding"})).toBeInTheDocument();expect(publishCreation).not.toHaveBeenCalled();window.history.replaceState({},"","/");
  });
  it("still locks the same QA draft and exposes its recovered publishing progress",async()=>{
    window.history.replaceState({},"","/revamp/campaigns/new?acceptance=section4");mockSigner=mockAdminSigner;mockRewardsEnabled=true;
    const key=creationStorageKey({network:"testnet",protocol:mockProtocolHash,wallet:mockAdmin})+":receipt";
    localStorage.setItem(key,JSON.stringify({txHash:hash("d"),draftId:"acceptance:reward-section4"}));
    render(<CreationWorkspace/>);await screen.findByRole("button",{name:"Expand publishing progress"});
    expect(screen.queryByText(/This draft has a publishing transaction/)).toBeNull();
    expect(screen.getByRole("button",{name:"Fund & Launch"})).toBeDisabled();expect(mockPending.register).toHaveBeenCalledWith(hash("d"),expect.anything());
    fireEvent.click(screen.getByRole("button",{name:"Expand publishing progress"}));expect(screen.getByRole("button",{name:"Check confirmation"})).toBeVisible();expect(publishCreation).not.toHaveBeenCalled();window.history.replaceState({},"","/");
  });
  it("does not use a QA acceptance query to bypass default-flow receipt recovery",async()=>{
    window.history.replaceState({},"","/revamp/campaigns/new?acceptance=section4");mockSigner=mockAdminSigner;
    const key=creationStorageKey({network:"testnet",protocol:mockProtocolHash,wallet:mockAdmin})+":receipt";
    localStorage.setItem(key,JSON.stringify({txHash:hash("d"),draftId:"normal-draft"}));
    render(<CreationWorkspace/>);await screen.findByText("Resumed tracking the published campaign transaction.");expect(screen.getByRole("button",{name:"Save draft"})).toBeDisabled();expect(mockPending.register).toHaveBeenCalled();expect(publishCreation).not.toHaveBeenCalled();window.history.replaceState({},"","/");
  });

});
