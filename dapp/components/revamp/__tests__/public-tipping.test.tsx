import "@testing-library/jest-dom";
import type {ComponentProps, ReactNode} from "react";
import {act, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {useHeaderAccount} from "@/lib/revamp/use-header-account";
import {readPublicContributors, type PublicContributor} from "@/lib/revamp/public-leaderboard-model";
import {readPublicTips} from "@/lib/revamp/admin-tipping-model";
import {readProtocolAdminRegistry,type AdminRegistrySnapshot} from "@/lib/revamp/admin-registry-service";
import {resolvePublicWallet} from "@/lib/revamp/public-wallet";
import {PublicTippingPage} from "../public-tipping";

const mockOpen = jest.fn();
const mockRows = [
  ["Public builder", "other", "endorsing"],
  ["Awaiting review", "one", "pending"],
  ["Rejected draft", "one", "rejected"],
].map(([title, owner, status], i) => ({
  id: String(i), title, status, proposer:{lockHash:owner}, recipient:{lockHash:"other",name:"Builder"},
  supporters: i ? [] : ["admin"], rewards:[], requiredApprovals:2, expiresAt:null as number|null,
}));
jest.mock("@ckb-ccc/connector-react", () => ({ccc:{useCcc:()=>({open:mockOpen}),hexFrom:String}}));
jest.mock("@/lib/revamp/use-header-account", () => ({useHeaderAccount:jest.fn()}));
jest.mock("@/lib/revamp/use-public-protocol", () => ({usePublicProtocol:()=>({
  refresh:async()=>{},
  scope:{network:"testnet",protocolHash:"scope",protocolCell:{outPoint:{txHash:"tx"}},
    protocol:{protocol_config:{admin_lock_hash_vec:["admin"]}}},
})}));
jest.mock("@/lib/revamp/public-leaderboard-model", () => ({readPublicContributors:jest.fn()}));
jest.mock("@/lib/revamp/admin-tipping-model", () => ({
  readPublicTips:jest.fn(async()=>[]),legacyTipSettings:()=>({}),
  buildProtocolTipRows:(_scope:unknown,_records:unknown,_settings:unknown,_people:unknown,now:number)=>
    mockRows.map(row=>row.status==="endorsing"&&row.expiresAt!==null&&row.expiresAt<=now
      ? {...row,status:"expired"} : row),
  readProtocolTipPool:async()=>null,
}));
jest.mock("@/lib/revamp/admin-registry-service", () => ({readProtocolAdminRegistry:jest.fn(async()=>null)}));
jest.mock("@/lib/revamp/personal-tip-transactions", () => ({personalTipAssets:()=>[]}));
jest.mock("@/lib/revamp/public-wallet", () => ({resolvePublicWallet:jest.fn()}));
jest.mock("@/lib/revamp/admin-rewards-model", () => ({formatRewardAmount:String}));
jest.mock("@/lib/revamp/profile-model", () => ({
  withProfileDeadline:(read:(s:AbortSignal)=>unknown,signal:AbortSignal)=>read(signal),
}));
jest.mock("@/lib/revamp/use-tipping-description", () => ({useTippingDescription:()=>({})}));
let mockVerificationHref:string|null;
jest.mock("@/lib/revamp/qa-telegram", () => ({tippingVerificationHref:()=>mockVerificationHref}));
jest.mock("../site-shell", () => ({RevampSiteShell:({children}:{children:ReactNode})=>children}));
jest.mock("../community-shared", () => ({CommunityHero:()=>null}));
jest.mock("../personal-tip", () => ({DirectTipModal:()=> <div role="dialog">Tip review</div>}));
jest.mock("../tipping-pool-chart", () => ({TippingPoolChart:()=>null}));
jest.mock("../ui", () => ({
  RevampIcon: jest.requireActual("../ui").RevampIcon,
  RevampButton:({asChild,children,...props}:ComponentProps<"button">&{asChild?:boolean})=>
    asChild ? children : <button {...props}>{children}</button>,
  RevampInput:(props:ComponentProps<"input">)=><input {...props}/>,
  RevampTag:({children}:{children:ReactNode})=><span>{children}</span>,
  RevampSelect:({label,value,options,onValueChange}:{
    label:string;value:string;options:{label:string;value:string}[];onValueChange:(v:string)=>void;
  })=><select aria-label={label} value={value} onChange={e=>onValueChange(e.target.value)}>
    {options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}
  </select>,
}));

const people = jest.mocked(readPublicContributors);
const profiles = (...verified:string[])=>new Map(verified.map(id=>[id,{telegram:true} as PublicContributor]));
function account(id:string|null,refresh=jest.fn(),error:string|null=null) {
  jest.mocked(useHeaderAccount).mockReturnValue({
    isConnected:id!==null,lockHash:id||null,refresh,error,
  } as unknown as ReturnType<typeof useHeaderAccount>);
}
function mount() {
  const client = new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}});
  function page(){return <QueryClientProvider client={client}><PublicTippingPage/></QueryClientProvider>;}
  const app = render(page());
  return {
    change:(id:string|null)=>{account(id);app.rerender(page());},
    refresh:()=>client.invalidateQueries({queryKey:["revamp-public-tipping","testnet","scope","tx","people"]}),
  };
}
const link = (name:string)=>screen.queryByRole("link",{name});
const chooseMine = async()=>fireEvent.click(await screen.findByRole("button",{name:"My proposals"}));
beforeEach(()=>{jest.clearAllMocks();mockVerificationHref="/identity";account("one");people.mockResolvedValue(profiles("one","two"));});

test("search and sort use the displayed fallback labels without exposing expired proposals", async () => {
  const anonymous = {...mockRows[0], id:"anonymous", title:"", recipient:{lockHash:"missing",name:""}};
  mockRows.push(anonymous, {...anonymous, id:"past", title:"Private result", status:"expired"});
  try {
    mount();
    const untitled = await screen.findByRole("link",{name:"Untitled proposal"});
    expect(screen.getByText("Anonymous")).toBeVisible();
    fireEvent.click(screen.getByRole("button",{name:"Recipient"}));
    expect(screen.getAllByRole("row")[1]).toContainElement(untitled);
    const search = screen.getByRole("textbox",{name:"Search proposals"});
    expect(search.parentElement?.querySelector('[data-icon="search"]')).toBeVisible();
    for (const value of [" anonymous ", "UNTITLED"]) {
      fireEvent.change(search,{target:{value}});
      expect(untitled).toBeVisible();
      expect(link("Public builder")).toBeNull();
      expect(link("Private result")).toBeNull();
    }
  } finally { mockRows.splice(-2); }
});

test("public rows stay browsable while checking and on failure; retry checks identity only", async()=>{
  account("no-history");
  let fail!:(reason:Error)=>void;
  people.mockReturnValueOnce(new Promise((_,reject)=>{fail=reject;})).mockResolvedValueOnce(profiles());
  mount();
  expect(await screen.findByRole("link",{name:"Public builder"})).toBeVisible();
  expect(screen.getByText("Endorsing 0 / 1")).toBeVisible();
  expect(screen.getByText("Checking Telegram verification…")).toBeVisible();
  expect(link("Verify identity")).toBeNull();
  expect(link("Add proposal")).toBeNull();
  fail(new Error("unavailable"));
  const retry=await screen.findByRole("button",{name:"Retry verification"});
  expect(link("Public builder")).toBeVisible();
  expect(link("Verify identity")).toBeNull();
  fireEvent.click(retry);
  expect(await screen.findByRole("link",{name:"Verify identity"})).toHaveAttribute("href","/identity");
  expect(screen.getByRole("heading",{name:"Verify Telegram to add a proposal"})).toBeVisible();
  expect(screen.queryByRole("button",{name:"My proposals"})).toBeNull();
  expect(link("Add proposal")).toBeNull();
  expect(people).toHaveBeenCalledTimes(2);
  expect(readPublicTips).toHaveBeenCalledTimes(1);
});

test("QA verification opens only on request, and checking again reads the current profile", async()=>{
  mockVerificationHref="http://localhost:9004/revamp/qa/telegram";
  people.mockResolvedValueOnce(profiles());
  mount();
  const qa = await screen.findByRole("link",{name:/Open local QA verification/});
  expect(qa).toHaveAttribute("href",mockVerificationHref);
  expect(qa).toHaveAttribute("rel","noopener noreferrer");
  expect(qa).toHaveAttribute("referrerpolicy","no-referrer");
  expect(qa).toHaveAttribute("target","_blank");
  expect(link("Verify identity")).toBeNull();
  expect(link("Add proposal")).toBeNull();
  expect(people).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button",{name:"Check verification"}));
  expect(await screen.findByRole("link",{name:"Add proposal"})).toBeVisible();
  expect(people).toHaveBeenCalledTimes(2);
  expect(readPublicTips).toHaveBeenCalledTimes(1);
});

test("an unsupported QA wallet cannot enrol or create proposals by clicking check", async()=>{
  mockVerificationHref=null;
  account("other");
  mount();
  expect(await screen.findByText(/Switch to a Telegram-verified QA wallet/)).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Check verification"}));
  await waitFor(()=>expect(people).toHaveBeenCalledTimes(2));
  expect(await screen.findByRole("button",{name:"Check verification"})).toBeVisible();
  expect(screen.queryByRole("link",{name:/Verify identity|local QA verification|Add proposal/})).toBeNull();
});

test.each(["two","unverified",null])("a switch to %s removes private filters, including after switching back", async id=>{
  const {change}=mount();
  await chooseMine();
  const search=screen.getByRole("textbox",{name:"Search proposals"});
  fireEvent.change(search,{target:{value:"Awaiting review"}});
  const status=screen.getByRole("combobox",{name:"Proposal status"});
  fireEvent.change(status,{target:{value:"pending"}});
  expect(link("Awaiting review")).toBeVisible();
  change(id);
  expect(search).toHaveValue("");
  expect(link("Public builder")).toBeVisible();
  expect(link("Awaiting review")).toBeNull();
  expect(status).toHaveValue("all");
  expect(screen.queryByRole("option",{name:"Rejected"})).toBeNull();
  if (id===null) {
    expect(link("Verify identity")).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"Add proposal"}));
    expect(mockOpen).toHaveBeenCalledTimes(1);
  }
  change("one");
  expect(screen.getByRole("button",{name:"Public proposals"})).toHaveAttribute("aria-pressed","true");
  expect(link("Awaiting review")).toBeNull();
});

test("returning from My proposals clears private search terms without clearing a public search in place", async()=>{
  mount();
  await chooseMine();
  const search=screen.getByRole("textbox",{name:"Search proposals"});
  fireEvent.change(search,{target:{value:"Rejected draft"}});
  expect(link("Rejected draft")).toBeVisible();
  const showPublic=screen.getByRole("button",{name:"Public proposals"});
  fireEvent.click(showPublic);
  expect(search).toHaveValue("");
  expect(link("Public builder")).toBeVisible();
  fireEvent.change(search,{target:{value:"builder"}});
  fireEvent.click(showPublic);
  expect(search).toHaveValue("builder");
});

test("cached verification cannot expose creation or private filters after a read failure", async()=>{
  const {refresh}=mount();
  await chooseMine();
  fireEvent.change(screen.getByRole("combobox",{name:"Proposal status"}),{target:{value:"rejected"}});
  expect(link("Rejected draft")).toBeVisible();
  people.mockRejectedValueOnce(new Error("timeout"));
  await act(async()=>{await refresh();});
  fireEvent.click(await screen.findByRole("button",{name:"Retry verification"}));
  expect(link("Rejected draft")).toBeNull();
  expect(link("Add proposal")).toBeNull();
  await waitFor(()=>expect(link("Add proposal")).toHaveAttribute("href","/revamp/tipping/new"));
  expect(link("Public builder")).toBeVisible();
  expect(link("Rejected draft")).toBeNull();
});

test("an unresolved wallet error retries the wallet rather than prompting Telegram enrolment",async()=>{
  const refresh=jest.fn();
  account("",refresh,"Wallet unavailable");
  mount();
  fireEvent.click(await screen.findByRole("button",{name:"Retry verification"}));
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(link("Verify identity")).toBeNull();
});

test.each([true,false])("administrators can review, but creation requires Telegram verification (%s)",async verified=>{
  account("admin");
  people.mockResolvedValueOnce(profiles(...(verified?["admin"]:[])));
  mount();
  const queue=screen.getByRole("link",{name:"Open review queue"});
  expect(queue).toHaveAttribute("href","/revamp/admin/tipping");
  expect(await screen.findByText("1 pending admin review · 0 awaiting endorsement")).toBeVisible();
  expect(screen.getByRole("heading",{name:"1 proposal needs your attention"})).toBeVisible();
  expect(link("Awaiting review")).toBeNull();
  if(verified) {
    expect(link("Add proposal")).toHaveAttribute("href","/revamp/tipping/new");
    expect(queue.compareDocumentPosition(screen.getByRole("button",{name:"My proposals"})) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  } else {
    expect(link("Verify identity")).toBeVisible();
    expect(link("Add proposal")).toBeNull();
  }
});

test("an unverified author can find their expired proposal but cannot create or see another author's private records",async()=>{
  const before=mockRows.length;
  mockRows.push({...mockRows[0],id:"old",title:"Old proposal",status:"expired",proposer:{lockHash:"organizer"}});
  try {
    account("organizer");
    const {change}=mount();
    expect(await screen.findByRole("link",{name:"Verify identity"})).toBeVisible();
    await chooseMine();
    expect(link("Old proposal")).toBeVisible();
    expect(link("Awaiting review")).toBeNull();
    expect(link("Rejected draft")).toBeNull();
    expect(link("Add proposal")).toBeNull();
    const status=screen.getByRole("combobox",{name:"Proposal status"});
    fireEvent.change(status,{target:{value:"expired"}});
    expect(link("Old proposal")).toBeVisible();
    change("no-history");
    expect(screen.queryByRole("button",{name:"My proposals"})).toBeNull();
    expect(status).toHaveValue("all");
    expect(link("Old proposal")).toBeNull();
    change("organizer");
    expect(link("Old proposal")).toBeNull();
    expect(link("Add proposal")).toBeNull();
    expect(screen.getByRole("button",{name:"Public proposals"})).toHaveAttribute("aria-pressed","true");
  } finally {mockRows.splice(before);}
});

test("the banner counts other admins’ proposals awaiting my vote independently of the selected list",async()=>{
  account("admin");
  people.mockResolvedValueOnce(profiles("admin"));
  mockRows.push({...mockRows[0], id: "another", title: "Requires endorsement", supporters: ["another-admin"]});
  try {
    mount();
    expect(await screen.findByText("1 pending admin review · 1 awaiting endorsement")).toBeVisible();
    expect(screen.getByRole("heading",{name:"2 proposals need your attention"})).toBeVisible();
    fireEvent.click(await screen.findByRole("button",{name:"My proposals"}));
    expect(link("Requires endorsement")).toBeNull();
    expect(screen.getByText("1 pending admin review · 1 awaiting endorsement")).toBeVisible();
  } finally {
    mockRows.pop();
  }
});

test("expired proposals are searchable only by their author in My proposals, even with prior approvals",async()=>{
  const before=mockRows.length;
  mockRows.push(
    {...mockRows[0],id:"old",title:"Old proposal",status:"expired",proposer:{lockHash:"one"}},
    {...mockRows[1],id:"unreviewed",title:"Unreviewed proposal",status:"expired"},
    {...mockRows[0],id:"other",title:"Other proposal",status:"expired",recipient:{lockHash:"one",name:"Recipient"}},
    {...mockRows[0],id:"paid",title:"Paid proposal",status:"granted"},
  );
  try {
    const {change}=mount();
    expect(await screen.findByRole("link",{name:"Paid proposal"})).toBeVisible();
    const status=screen.getByRole("combobox",{name:"Proposal status"});
    expect(screen.queryByRole("option",{name:"Expired"})).toBeNull();
    const search=screen.getByLabelText("Search proposals");
    fireEvent.change(search,{target:{value:"Old proposal"}});
    expect(screen.getByText("No proposals match these filters.")).toBeVisible();
    await chooseMine();
    expect(link("Old proposal")).toBeVisible();
    fireEvent.change(status,{target:{value:"expired"}});
    fireEvent.change(search,{target:{value:""}});
    expect(link("Unreviewed proposal")).toBeVisible();
    expect(link("Other proposal")).toBeNull();
    expect(link("Awaiting review")).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"Public proposals"}));
    expect(status).toHaveValue("all");
    expect(link("Old proposal")).toBeNull();
    await chooseMine();
    fireEvent.change(status,{target:{value:"expired"}});
    for (const id of ["two",null,"admin","one"]) {
      change(id);
      expect(status).toHaveValue("all");
      expect(link("Public builder")).toBeVisible();
      expect(link("Paid proposal")).toBeVisible();
      expect(link("Old proposal")).toBeNull();
      expect(link("Other proposal")).toBeNull();
    }
  } finally {mockRows.splice(before);}
});

test("expiry removes an endorsed proposal and its review count at the deadline without refetching",async()=>{
  jest.useFakeTimers();
  const expiresAt=Date.now()+1500;
  account("admin");
  people.mockResolvedValueOnce(profiles("admin"));
  mockRows.push({...mockRows[0],id:"timed",title:"Ending soon",proposer:{lockHash:"admin"},supporters:["another-admin"],expiresAt});
  try {
    mount();
    expect(await screen.findByText("1 pending admin review · 1 awaiting endorsement")).toBeVisible();
    act(()=>{jest.advanceTimersByTime(expiresAt-Date.now()-1);});
    expect(link("Ending soon")).toBeVisible();
    act(()=>{jest.advanceTimersByTime(1);});
    expect(link("Ending soon")).toBeNull();
    expect(screen.getByText("1 pending admin review · 0 awaiting endorsement")).toBeVisible();
    await chooseMine();
    expect(link("Ending soon")).toBeVisible();
    expect(screen.getByText("Expired",{selector:"span"})).toBeVisible();
    expect(screen.queryByRole("button",{name:"Add tip"})).toBeNull();
    expect(readPublicTips).toHaveBeenCalledTimes(1);
  } finally {mockRows.pop();jest.useRealTimers();}
});

test("the public list waits for expiration policy and lets the visitor retry a failed read",async()=>{
  let rejectPolicy!:(error:Error)=>void;
  jest.mocked(readProtocolAdminRegistry).mockReturnValueOnce(new Promise<AdminRegistrySnapshot>((_,reject)=>{rejectPolicy=reject;}));
  mount();
  await screen.findByRole("button",{name:"My proposals"});
  expect(screen.getByText("Loading proposals…")).toBeVisible();
  expect(link("Public builder")).toBeNull();
  rejectPolicy(new Error("Policy unavailable"));
  fireEvent.click(await screen.findByRole("button",{name:"Retry proposals"}));
  expect(await screen.findByRole("link",{name:"Public builder"})).toBeVisible();
});

test.each(["account switch","expiry","recipient mismatch","duplicate click"])(
  "keeps proposal consent bound to the original action during recipient lookup: %s", async kind => {
    let finish!: (person: PublicContributor) => void;
    const pending = new Promise<PublicContributor>(resolve => {finish=resolve;});
    jest.mocked(resolvePublicWallet).mockReturnValue(pending);
    mockRows[0].expiresAt=Date.now()+60_000;
    try {
      const app=mount();
      const add=await screen.findByRole("button",{name:"Add tip"});
      fireEvent.click(add);
      if (kind==="duplicate click") fireEvent.click(add);
      if (kind==="account switch") {app.change("two");app.change("one");}
      if (kind==="expiry") jest.spyOn(Date,"now").mockReturnValue(mockRows[0].expiresAt);
      const id=kind==="recipient mismatch" ? "another" : "other";
      await act(async () => {finish({lockHash:id,lock:{hash:()=>id}} as unknown as PublicContributor);await pending;});
      expect(resolvePublicWallet).toHaveBeenCalledTimes(1);
      if (kind==="expiry") expect(link("Public builder")).toBeNull();
      if (kind==="duplicate click") expect(screen.getByRole("dialog")).toBeVisible();
      else expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    } finally {mockRows[0].expiresAt=null;jest.restoreAllMocks();}
  }
);

test("an overdue tip click removes the expired proposal before resolving a recipient or opening a wallet", async () => {
  mockRows[0].expiresAt=Date.now()+60_000;
  try {
    mount();
    const add=await screen.findByRole("button",{name:"Add tip"});
    jest.spyOn(Date,"now").mockReturnValue(mockRows[0].expiresAt);
    fireEvent.click(add);
    expect(link("Public builder")).toBeNull();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(resolvePublicWallet).not.toHaveBeenCalled();
    expect(mockOpen).not.toHaveBeenCalled();
  } finally {mockRows[0].expiresAt=null;jest.restoreAllMocks();}
});
