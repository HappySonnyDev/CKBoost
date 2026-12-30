import { fireEvent,render,screen } from "@testing-library/react";
import { RevampThemeProvider } from "../theme";
import { contributorDraftKey } from "@/lib/revamp/contributor-model";
import { ContributorQuest } from "../contributor-quest";
const mockRecord={submission_timestamp:Date.parse("2026-11-03T10:00:00Z"),submission_content:""};
let mockAccepted=false,mockPending=false,mockOpen=true;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{useCcc:()=>({open:jest.fn()}),numFrom:(value:number)=>BigInt(value)}}));
jest.mock("@/lib/revamp/contributor-data",()=>({contributorQuestState:()=>({accepted:mockAccepted,submission:mockPending?mockRecord:null}),contributorCapabilities:()=>({submissionsOpen:mockOpen,canSubmitQuest:mockOpen&&!mockPending&&!mockAccepted,canDeleteSubmission:mockOpen&&mockPending&&!mockAccepted,canEditSubmission:mockOpen&&mockPending&&!mockAccepted})}));
jest.mock("../contributor-rich-text",()=>({ContributorRichText:({content}:{content:string})=><p>{content}</p>}));
jest.mock("../submission-evidence",()=>({SafeEvidenceValue:({value}:{value:string})=><p>{value || "-"}</p>}));
const hash=(letter:string)=>`0x${letter.repeat(64)}`;
const quest={quest_id:1,points:5,metadata:{title:"Do this",short_description:"Steps"},sub_tasks:[{title:"Required proof",type:"Text",required_response:true}]};
function props(){return{quest,index:0,expanded:true,onToggle:jest.fn(),data:{campaign:{typeId:hash("c")},protocol:{},signer:{},identity:{lockHash:hash("a"),protocolHash:hash("b"),userTypeId:hash("d")},eligible:true,evidence:{1:JSON.stringify({format:"json",version:"1.0",timestamp:1,subtasks:[{title:"Required proof",response:"Original saved response"}]})},evidenceErrors:{},contentErrors:{},reload:jest.fn()},submission:{busy:false,submit:jest.fn()}} as unknown as Parameters<typeof ContributorQuest>[0];}
beforeEach(()=>{mockAccepted=false;mockPending=false;mockOpen=true;mockRecord.submission_content="";localStorage.clear();});
it.each([[0n,"0 points"],[1n,"1 point"],[2n,"2 points"],[9007199254740993n,"9007199254740993 points"]] as const)(
  "shows the exact amount and unit for %s quest points", (points, label) => {
    const setup = props();
    render(<ContributorQuest {...setup} quest={{...setup.quest, points}}/>);
    expect(screen.getByText(label)).toBeInTheDocument();
  }
);
describe("early publication takes priority over an open schedule", () => {
  it.each(["checking","failed","published"] as const)("closes all write paths while %s and keeps the original response readable", guard => {
    const setup=props();
    const remove=jest.fn();
    const questCard=(resultGuard?:typeof guard)=><RevampThemeProvider>
      <ContributorQuest {...setup} resultGuard={resultGuard}
        submission={{...setup.submission,deleteEnabled:true,deleteSubmission:remove}}/>
    </RevampThemeProvider>;
    const {rerender}=render(questCard());
    const verifyReadOnly=()=>{
      expect(screen.queryByRole("button",{name:/^Start quest$|^Submit quest$|^Delete submission$|^Edit submission$|^Save changes$|^Continue to wallet$/})).toBeNull();
      expect(screen.getByText(/read-only/)).toBeVisible();
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
    };
    fireEvent.click(screen.getByRole("button",{name:"Start quest"}));
    fireEvent.change(screen.getByRole("textbox"), {target:{value:"Local response"}});
    rerender(questCard(guard));
    verifyReadOnly();
    fireEvent.submit(screen.getByText(/read-only/).closest("form")!);
    expect(setup.submission.submit).not.toHaveBeenCalled();
    mockPending=true;
    rerender(questCard());
    fireEvent.click(screen.getByRole("button",{name:"Edit submission"}));
    fireEvent.change(screen.getByRole("textbox"), {target:{value:"Unsaved change"}});
    rerender(questCard(guard));
    verifyReadOnly();
    expect(screen.getByText("Original saved response")).toBeVisible();
    rerender(questCard());
    fireEvent.click(screen.getByRole("button",{name:"Delete submission"}));
    expect(screen.getByRole("dialog")).toBeVisible();
    rerender(questCard(guard));
    verifyReadOnly();
    expect(screen.getByText("Original saved response")).toBeVisible();
    expect(remove).not.toHaveBeenCalled();
  });
});

describe("quest response editing",()=>{
  it("restores rich drafts for a new answer and submits the original HTML without a preview step",()=>{
    const setup=props();
    const view=render(<ContributorQuest {...setup}/>);
    fireEvent.click(screen.getByRole("button",{name:"Start quest"}));
    const answer='<p>Demo <strong>proof</strong></p><ol><li>Install</li><li>Test</li></ol>';
    fireEvent.change(screen.getByRole("textbox"),{target:{value:answer}});
    fireEvent.click(screen.getByRole("button",{name:"Save progress"}));
    view.unmount();
    render(<ContributorQuest {...setup}/>);
    expect(screen.getByText("Saved progress restored for this wallet.")).toBeVisible();
    fireEvent.click(screen.getByRole("button",{name:"Start quest"}));
    expect(screen.getByRole("textbox")).toHaveValue(answer);
    expect(screen.queryByText("Preview")).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"Submit quest"}));
    expect(setup.submission.submit).toHaveBeenCalledWith(expect.objectContaining({responses:{0:answer},editing:false}));
  });
  it.each(["Link","Social","File"])("edits a legacy %s answer as rich text even when the editor is cleared",type=>{
    mockPending=true;
    const setup=props();
    const answer='<p><a href="https://example.com/1">One</a> and <a href="https://example.com/2">Two</a></p>';
    const updated=answer+"<p>New caption</p>";
    setup.data.evidence[1]=JSON.stringify({format:"json",version:"1.0",timestamp:1,subtasks:[{title:"Required proof",type,response:answer}]});
    const task={...setup.quest.sub_tasks[0],type};
    render(<ContributorQuest {...setup} quest={{...setup.quest,sub_tasks:[task]}}/>);
    fireEvent.click(screen.getByRole("button",{name:"Edit submission"}));
    const editor=screen.getByRole("textbox",{name:/Required proof/});
    expect(editor.tagName).toBe("TEXTAREA");
    expect(editor).toHaveValue(answer);
    expect(screen.queryByLabelText(/Attach file/)).toBeNull();
    fireEvent.change(editor,{target:{value:""}});
    expect(screen.getByRole("textbox")).toBe(editor);
    fireEvent.click(screen.getByRole("button",{name:"Save changes"}));
    expect(setup.submission.submit).not.toHaveBeenCalled();
    fireEvent.change(editor,{target:{value:updated}});
    fireEvent.click(screen.getByRole("button",{name:"Save changes"}));
    expect(setup.submission.submit).toHaveBeenCalledWith(expect.objectContaining({responses:{0:updated},editing:true,richFields:new Set([0])}));
  });
  it("keeps typed URL, handle and file inputs intact for new structured answers",()=>{
    const setup=props();
    const tasks=["Link","Social","File"].map((type,id)=>({...setup.quest.sub_tasks[0],title:type,type,id}));
    render(<ContributorQuest {...setup} quest={{...setup.quest,sub_tasks:tasks}}/>);
    fireEvent.click(screen.getByRole("button",{name:"Start quest"}));
    const link=screen.getByRole("textbox",{name:/Link/});
    expect(link).toHaveAttribute("type","url");
    expect(link).toHaveFocus();
    expect(screen.getByLabelText("Attach file for File")).toHaveAttribute("type","file");
    fireEvent.change(link,{target:{value:"<p>not a URL</p>"}});
    fireEvent.change(screen.getByPlaceholderText("@your_handle"),{target:{value:"@ckb"}});
    fireEvent.change(screen.getByRole("textbox",{name:/File/}),{target:{value:"https://example.org/proof.pdf"}});
    fireEvent.click(screen.getByRole("button",{name:"Submit quest"}));
    expect(screen.getByText("Enter a public HTTP or HTTPS link.")).toBeVisible();
    expect(setup.submission.submit).not.toHaveBeenCalled();
    fireEvent.change(link,{target:{value:"https://example.org"}});
    fireEvent.click(screen.getByRole("button",{name:"Submit quest"}));
    expect(setup.submission.submit).toHaveBeenCalledWith(expect.objectContaining({responses:{0:"https://example.org",1:"@ckb",2:"https://example.org/proof.pdf"}}));
  });
  it("focuses the quest when a blank active editor expires and clears its transient state",()=>{
    const setup=props();
    const view=render(<ContributorQuest {...setup}/>);
    fireEvent.click(screen.getByRole("button",{name:"Start quest"}));
    fireEvent.click(screen.getByRole("button",{name:"Submit quest"}));
    expect(screen.getByText("In progress")).toBeVisible();
    mockOpen=false;
    view.rerender(<ContributorQuest {...setup}/>);
    expect(screen.queryByText(/This campaign is read-only/)).not.toBeInTheDocument();
    expect(screen.getByRole("button",{name:/Do this/})).toHaveFocus();
    expect(screen.getByText("Not started")).toBeVisible();
    expect(screen.getByText("Answer")).toBeVisible();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button",{name:/Start quest|Submit quest/})).not.toBeInTheDocument();
    expect(screen.queryByText("This field is required.")).not.toBeInTheDocument();
    expect(setup.submission.submit).not.toHaveBeenCalled();
  });
  it("keeps a closed response visible instead of showing an empty preview over it",()=>{
    mockOpen=false;
    mockPending=true;
    render(<ContributorQuest {...props()}/>);
    expect(screen.getByText("Original saved response")).toBeVisible();
    expect(screen.queryByText("Answer")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
  it("uses the pending evidence layout only outside this quest's confirmation, edit and approved states",()=>{
    mockPending=true;
    const setup=props();
    const card=(questId?:number)=><ContributorQuest {...setup} submission={{...setup.submission,
      transaction:questId ? {stage:"confirmed",questId,minimized:false,walletStarted:true} : null}}/>;
    const {rerender}=render(card());
    const form=()=>screen.getByRole("heading",{name:"Subtask responses"}).closest("form");
    expect(form()).not.toHaveAttribute("data-pending-evidence");
    mockRecord.submission_content="nevent1example";
    rerender(card(1));
    expect(screen.getByLabelText("Nostr evidence")).toBeVisible();
    expect(form()).not.toHaveAttribute("data-pending-evidence");
    rerender(card(2));
    expect(form()).toHaveAttribute("data-pending-evidence","true");
    rerender(card());
    fireEvent.click(screen.getByRole("button",{name:"Edit submission"}));
    expect(form()).not.toHaveAttribute("data-pending-evidence");
    fireEvent.click(screen.getByRole("button",{name:"Cancel"}));
    expect(form()).toHaveAttribute("data-pending-evidence","true");
    mockAccepted=true;
    rerender(card());
    expect(form()).not.toHaveAttribute("data-pending-evidence");
  });
  it("shows a single response section for default, submitted and approved responses",()=>{
    const setup=props();
    const renderQuest=()=> <ContributorQuest {...setup} quest={{...setup.quest,sub_tasks:[]}}/>;
    const {rerender}=render(renderQuest());
    const heading=()=>screen.queryByRole("heading",{name:"Subtask responses"});
    expect(heading()).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Start quest"}));
    expect(heading()).toBeVisible();
    expect(screen.getByRole("textbox",{name:"Your response"})).toHaveFocus();
    expect(screen.getByRole("textbox",{name:"Your response"})).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Submit quest"}));
    expect(screen.getByText("Provide at least one response for this quest.")).toBeVisible();
    expect(setup.submission.submit).not.toHaveBeenCalled();
    mockPending=true;
    rerender(renderQuest());
    expect(heading()).toBeVisible();
    expect(screen.getByRole("button",{name:"Edit submission"})).toBeVisible();
    mockAccepted=true;
    rerender(renderQuest());
    expect(heading()).toBeVisible();
    expect(screen.queryByRole("button",{name:"Edit submission"})).not.toBeInTheDocument();
  });
  it("keeps an incomplete submit focusable, prevents publication and clears its required error as evidence is entered",()=>{
    const setup=props();render(<ContributorQuest {...setup}/>);
    fireEvent.click(screen.getByRole("button",{name:"Start quest"}));
    expect(screen.getByPlaceholderText("Write your response…")).toHaveFocus();
    const submit=screen.getByRole("button",{name:"Submit quest"});
    expect(submit).not.toBeDisabled();expect(submit).toHaveAttribute("aria-disabled","true");
    submit.focus();expect(submit).toHaveFocus();
    expect(submit).toHaveAccessibleDescription("Complete all required fields.");
    fireEvent.keyDown(submit,{key:"Escape"});
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(submit).toHaveFocus();
    fireEvent.click(submit);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Complete all required fields.");
    expect(screen.getByPlaceholderText("Write your response…")).toHaveAccessibleDescription("This field is required.");
    expect(setup.submission.submit).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("textbox",{name:/Required proof/}),{target:{value:"My evidence"}});
    expect(screen.queryByText("This field is required.")).not.toBeInTheDocument();expect(submit).not.toHaveAttribute("aria-disabled");
  });
  it("keeps the answer and blocks a second submission until the saved receipt is checked",()=>{
    const setup=props();
    const view=render(<ContributorQuest {...setup}/>);
    fireEvent.click(screen.getByRole("button",{name:"Start quest"}));
    const field=screen.getByPlaceholderText("Write your response…");
    fireEvent.change(field,{target:{value:"Answer"}});
    const error={stage:"error" as const,questId:1,minimized:false,walletStarted:true};
    view.rerender(<ContributorQuest {...setup} submission={{...setup.submission,transaction:{...error,txHash:"0xabc"}}}/>);
    expect(field).toHaveValue("Answer");
    expect(field).toBeDisabled();
    expect(screen.queryByRole("button",{name:"Submit quest"})).not.toBeInTheDocument();
    fireEvent.submit(field.closest("form")!);
    expect(setup.submission.submit).not.toHaveBeenCalled();
    view.rerender(<ContributorQuest {...setup} submission={{...setup.submission,transaction:error}}/>);
    expect(screen.getByRole("button",{name:"Submit quest"})).toBeEnabled();
  });
  it.each([undefined,"delete"] as const)("pauses edits and deletions across a pending campaign receipt (%s)",operation=>{
    mockPending=true;
    const setup=props();
    render(<ContributorQuest {...setup} submission={{...setup.submission,deleteEnabled:true,
      transaction:{stage:"error",operation,txHash:"0xabc",questId:2,minimized:true,walletStarted:true}}}/>);
    expect(screen.queryByRole("button",{name:/Edit submission|Delete submission/})).not.toBeInTheDocument();
    expect(screen.getByText(/Check the transaction for Quest #2/)).toBeVisible();
    expect(screen.getByText("Original saved response")).toBeVisible();
  });
  it("only shows the pending submit action and ignores repeat form submissions while signing",()=>{
    const setup=props();
    const view=render(<ContributorQuest {...setup}/>);
    fireEvent.click(screen.getByRole("button",{name:"Start quest"}));
    const field=screen.getByPlaceholderText("Write your response…");
    fireEvent.change(field,{target:{value:"Answer"}});
    view.rerender(<ContributorQuest {...setup} submission={{...setup.submission,busy:true,
      transaction:{stage:"signing",questId:1,minimized:false,walletStarted:true}}}/>);
    expect(field).toBeDisabled();
    expect(screen.queryByRole("button",{name:"Save progress"})).not.toBeInTheDocument();
    expect(screen.getByRole("button",{name:"Submitting…"})).toBeDisabled();
    fireEvent.submit(field.closest("form")!);
    expect(setup.submission.submit).not.toHaveBeenCalled();
  });
  it("prefills a pending response, cancels changes, and never presents unsaved edits as an approved response",()=>{
    mockPending=true;const setup=props();const {rerender}=render(<ContributorQuest {...setup}/>);
    expect(screen.getByText(/Last submitted.*2026.*UTC/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Edit submission"}));
    const field=screen.getByRole("textbox",{name:/Required proof/});expect(field).toHaveValue("Original saved response");
    fireEvent.change(field,{target:{value:"Unsaved draft"}});
    fireEvent.click(screen.getByRole("button",{name:"Cancel"}));
    const edit=screen.getByRole("button",{name:"Edit submission"});
    expect(edit).toHaveFocus();
    expect(screen.getByText("Original saved response")).toBeVisible();
    expect(setup.submission.submit).not.toHaveBeenCalled();
    fireEvent.click(edit);
    fireEvent.change(screen.getByRole("textbox",{name:/Required proof/}),{target:{value:"Unsaved draft"}});
    mockAccepted=true;rerender(<ContributorQuest {...setup}/>);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();expect(screen.getByText("Original saved response")).toBeInTheDocument();expect(screen.queryByText("Unsaved draft")).not.toBeInTheDocument();expect(screen.queryByRole("button",{name:"Save changes"})).not.toBeInTheDocument();
  });
});

describe("review a pending submission deletion on isolated QA", () => {
  function prepare() {
    mockPending=true;
    const setup=props();
    const remove=jest.fn().mockResolvedValue(undefined);
    const renderQuest=(enabled=true)=><RevampThemeProvider><ContributorQuest {...setup}
      submission={{...setup.submission,deleteEnabled:enabled,deleteSubmission:remove}}/>
    </RevampThemeProvider>;
    const {rerender}=render(renderQuest());
    return {remove,setup,refresh:(enabled=true)=>rerender(renderQuest(enabled))};
  }
  it.each([
    ["submission","Original saved response",false],
    ["submission","A later edit",true],
    ["manual","Original saved response",true],
  ] as const)("keeps only unsent or manual drafts after withdrawing %s / %s", (source,response,keep)=>{
    const key=contributorDraftKey(hash("b"),hash("a"),hash("c"),1);
    localStorage.setItem(key,JSON.stringify({version:1,source,responses:{0:response}}));
    const {refresh}=prepare();
    mockPending=false;
    refresh();
    expect(Boolean(localStorage.getItem(key))).toBe(keep);
    expect(screen.getByText(keep?"In progress":"Not started")).toBeVisible();
  });
  it("only requests deletion after confirmation and preserves the pending entry on cancel",()=>{
    const {remove,setup}=prepare();
    const open=()=>fireEvent.click(screen.getByRole("button",{name:"Delete submission"}));
    open();
    expect(screen.getByRole("dialog")).toHaveTextContent("remain public");
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button",{name:"Cancel"}));
    expect(remove).not.toHaveBeenCalled();
    expect(screen.getByText("Original saved response")).toBeVisible();
    open();
    fireEvent.click(screen.getByRole("button",{name:"Continue to wallet"}));
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith({campaign:setup.data.campaign,identity:setup.data.identity,quest:setup.quest});
    expect(setup.submission.submit).not.toHaveBeenCalled();
  });
  it("returns focus to the quest header if the deadline closes the withdrawal dialog",()=>{
    const {remove,refresh}=prepare();
    fireEvent.click(screen.getByRole("button",{name:"Delete submission"}));
    mockOpen=false;
    refresh();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText(/This campaign is read-only/)).not.toBeInTheDocument();
    expect(screen.getByRole("button",{name:/Do this/})).toHaveFocus();
    expect(remove).not.toHaveBeenCalled();
  });
  it("closes a stale review and hides deletion outside QA or once approved",()=>{
    const {remove,setup,refresh}=prepare();
    const action=()=>screen.queryByRole("button",{name:"Delete submission"});
    fireEvent.click(action()!);
    setup.data.identity={...setup.data.identity!,lockHash:hash("7") as `0x${string}`};
    refresh();
    expect(screen.queryByRole("dialog")).toBeNull();
    setup.quest={...setup.quest,completion_deadline:1};
    refresh();
    expect(action()).toBeNull();
    setup.quest={...setup.quest,completion_deadline:0};
    refresh(false);
    expect(action()).toBeNull();
    refresh();
    fireEvent.click(action()!);
    mockAccepted=true;
    refresh();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(action()).toBeNull();
    expect(remove).not.toHaveBeenCalled();
  });
});

it("requires a name for a new profile and clears the name when changing accounts",()=>{
  const setup=props();
  setup.data.identity={...setup.data.identity!,userTypeId:null};
  const {rerender}=render(<ContributorQuest {...setup}/>);
  const start=()=>fireEvent.click(screen.getByRole("button",{name:"Start quest"}));
  const field=()=>screen.getByRole("textbox",{name:/Display name/});
  start();
  fireEvent.change(screen.getByRole("textbox",{name:/Required proof/}),{target:{value:"A response"}});
  const submit=screen.getByRole("button",{name:"Submit quest"});
  expect(submit).toHaveAttribute("aria-disabled","true");
  fireEvent.click(submit);
  expect(field()).toHaveAttribute("aria-invalid","true");
  expect(setup.submission.submit).not.toHaveBeenCalled();
  fireEvent.change(field(),{target:{value:"QA Contributor"}});
  expect(submit).not.toHaveAttribute("aria-disabled");
  expect(screen.queryByText("Enter a display name to create your profile.")).toBeNull();
  setup.data.identity={...setup.data.identity,lockHash:hash("8") as `0x${string}`};
  rerender(<ContributorQuest {...setup}/>);
  start();
  expect(field()).toHaveValue("");
});

it("keeps the approved response and timestamps without repeating the published campaign notice",()=>{
  mockPending=true;
  mockAccepted=true;
  mockOpen=false;
  const setup=props();
  render(<ContributorQuest {...setup} resultGuard="published"
    data={{...setup.data,approvalTimes:{1:Date.parse("2026-11-06T09:30:00Z")}}}
    submission={{...setup.submission,deleteEnabled:true}}/>);

  expect(screen.getByText("Approved")).toBeVisible();
  expect(screen.getByText("Original saved response")).toBeVisible();
  expect(screen.getByText(/^Last submitted on /)).toBeVisible();
  expect(screen.getByText(/^Approved on Nov /)).toBeVisible();
  expect(screen.queryByText(/Results are published|read-only/i)).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button",{name:/Edit submission|Delete submission|Submit quest/})).toBeNull();
});

it("shows only the accepted quest's proven time, separately from its submission",()=>{
  mockPending=true;
  const setup=props();
  const view=(approvalTimes?:Record<number,number>)=><ContributorQuest {...setup} data={{...setup.data,approvalTimes}}/>;
  const proof={1:Date.parse("2026-11-06T09:30:00Z")};
  const {rerender}=render(view(proof));
  expect(screen.queryByText(/^Approved on /)).not.toBeInTheDocument();
  mockAccepted=true;
  rerender(view({2:proof[1]}));
  expect(screen.getByText("Approved on chain")).toBeVisible();
  rerender(view(proof));
  expect(screen.getByText(/^Last submitted on Nov \d+, 2026, \d+:\d\d (am|pm) UTC[+-]\d\d:\d\d$/)).toBeVisible();
  const approval=screen.getByText(/^Approved on Nov \d+, 2026, \d+:\d\d (am|pm) UTC[+-]\d\d:\d\d$/);
  expect(approval).toBeVisible();
  expect(approval.textContent).not.toContain("Nov 3,");
  rerender(view());
  expect(screen.getByText("Approved on chain")).toBeVisible();
});
