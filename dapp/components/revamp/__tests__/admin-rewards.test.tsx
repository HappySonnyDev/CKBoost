import "@testing-library/jest-dom";
import {act,fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import type {ReactNode} from "react";
import {AdminRewards,type AdminRewardsProps} from "../admin-rewards";
import {AdminRewardPeriodForm,type AdminRewardPeriodFormProps} from "../admin-rewards-period-form";
import {rewardsFixture} from "@/test/fixtures/admin-rewards";
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("next/link",()=>({__esModule:true,default:({children,href,prefetch,...props}:{children:ReactNode;href:string;prefetch?:boolean})=>{void prefetch;return <a href={href} {...props}>{children}</a>;}}));
const mockPush=jest.fn();jest.mock("next/navigation",()=>({useRouter:()=>({push:mockPush})}));
jest.mock("../theme",()=>({useRevampTheme:()=>({portalContainer:undefined})}));
const res=<T,>(data:T|null)=>({data,loading:false,error:null});
function props():AdminRewardsProps{const f=rewardsFixture();return{scopeKey:"qa-admin",access:"allowed",accessError:null,tab:"achievements",achievement:f.achievement,period:null,achievements:res([f.achievement]),periods:res(null),registryAvailable:false,registryUnavailableReason:"Registry final deployment pending",metadata:res("A real published description."),provenance:res({proofs:new Map(),unavailableReason:"Claim transaction not proven"}),users:res(new Map()),currentLockHash:f.scope.lockHash,network:"testnet",bonusDays:"7",bonusPoints:"5",bonusOperation:{phase:"idle",transactionHash:null,error:null},onSaveBonus:jest.fn().mockResolvedValue(undefined),onConnect:jest.fn(),onRetryAccess:jest.fn(),onRetryAchievements:jest.fn(),onRetryPeriods:jest.fn(),onRetryMetadata:jest.fn(),onRetryProvenance:jest.fn()};}
function formProps():AdminRewardPeriodFormProps{return{scopeKey:"qa-admin",access:"allowed",accessError:null,assets:res([{id:"ckb",kind:"ckb",symbol:"CKB",decimals:8}]),registryAvailable:true,registryUnavailableReason:null,registryLoading:false,registryError:null,operation:{phase:"idle",transactionHash:null,error:null},onSave:jest.fn().mockResolvedValue({transactionHash:"0xconfirmed"}),onRetry:jest.fn(),onRetryConfiguration:jest.fn(),onConnect:jest.fn()};}
beforeEach(()=>jest.clearAllMocks());

describe("Leaderboard prize pool drafts",()=>{
  it("keeps the form's two-digit hours in the registered period details",()=>{
    const period:NonNullable<AdminRewardsProps["period"]>={
      id:"qa",name:"QA December",timeZone:"Asia/Shanghai",
      startAtMs:new Date(2026,11,18,8).getTime(),endAtMs:new Date(2026,11,18,17).getTime(),
      totalAmount:"20",asset:{id:"points",symbol:"Points",kind:"points",decimals:0},tiers:[],
      eligibility:{minimumPoints:"1",minimumApprovedQuests:0,verification:"none"}
    };
    render(<AdminRewards {...props()} tab="leaderboard" registryAvailable period={period} periods={res([period])}/>);
    const details=within(screen.getByRole("region",{name:"Reward period details"}));
    expect(details.getByText(/^Schedule \(UTC[+-]\d\d:\d\d\)$/)).toBeVisible();
    expect(details.getByText("Dec 18, 2026, 08:00 - Dec 18, 2026, 17:00")).toBeVisible();
  });
  const scroll=Object.getOwnPropertyDescriptor(HTMLElement.prototype,"scrollIntoView");
  beforeAll(()=>{HTMLElement.prototype.scrollIntoView=jest.fn();});
  afterAll(()=>{
    if(scroll)Object.defineProperty(HTMLElement.prototype,"scrollIntoView",scroll);
    else Reflect.deleteProperty(HTMLElement.prototype,"scrollIntoView");
  });
  const points={id:"0x"+"1".repeat(64),kind:"points" as const,symbol:"Points",decimals:0};
  const udt={id:"0x"+"2".repeat(64),kind:"udt" as const,symbol:"QAUDT",decimals:0};
  const amount=()=>screen.getByLabelText(/Total prize pool/);
  const fill=(value:string)=>fireEvent.change(amount(),{target:{value}});
  const choose=async(name:string|RegExp)=>{
    fireEvent.keyDown(screen.getByRole("combobox",{name:"Reward asset"}),{key:"ArrowDown"});
    fireEvent.click(await screen.findByRole("option",{name}));
  };
  const submit=()=>fireEvent.click(screen.getByRole("button",{name:"Add reward period"}));
  const fractional=/fractional base-unit reward/;

  it("adds, edits and removes independent assets under one schedule and validates every tier before saving",async()=>{
    const p=formProps();
    p.assets.data!.push(points,udt);
    render(<AdminRewardPeriodForm {...p}/>);
    fireEvent.change(screen.getByLabelText(/Period name/),{target:{value:"Three rewards"}});
    fireEvent.change(screen.getByLabelText("Start time",{selector:"input"}),{target:{value:"2026-12-01T10:00"}});
    fireEvent.change(screen.getByLabelText("End time",{selector:"input"}),{target:{value:"2026-12-02T10:00"}});
    fill("1");
    const add=()=>fireEvent.click(screen.getByRole("button",{name:"Add asset"}));
    add();
    const edit=(label:RegExp,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
    edit(/Total prize pool · Points/,"1");
    add();
    expect(screen.queryByRole("button",{name:"Add asset"})).toBeNull();
    edit(/Total prize pool · QAUDT/,"200");
    fireEvent.click(screen.getByRole("button",{name:"Remove Points"}));
    expect(screen.getByLabelText(/Total prize pool · QAUDT/)).toHaveValue("200");
    add();
    edit(/Total prize pool · Points/,"1");
    submit();
    expect(await screen.findAllByText(fractional)).toHaveLength(4);
    expect(p.onSave).not.toHaveBeenCalled();
    edit(/Total prize pool · Points/,"100");
    edit(/Points 1st place share/,"30");
    edit(/Points 2nd place share/,"35");
    await act(async()=>submit());
    expect(screen.queryAllByRole("alert").map(a=>a.textContent)).toEqual([]);
    await waitFor(()=>expect(p.onSave).toHaveBeenCalledTimes(1));
    expect(p.onSave).toHaveBeenCalledWith(expect.objectContaining({
      totalAmount:"100000000",additionalPools:[
        expect.objectContaining({asset:udt,totalAmount:"200"}),
        expect.objectContaining({asset:points,totalAmount:"100",tiers:expect.arrayContaining([expect.objectContaining({fromRank:1,shareBps:3000})])}),
      ],
    }));
  });

  it("focuses each invalid date input and associates the corresponding error",async()=>{
    const p=formProps();
    render(<AdminRewardPeriodForm {...p}/>);
    fireEvent.change(screen.getByLabelText(/Period name/),{target:{value:"Invalid dates"}});
    fill("500");
    const start=screen.getByLabelText("Start time",{selector:"input"});
    const end=screen.getByLabelText("End time",{selector:"input"});
    submit();
    await waitFor(()=>expect(start).toHaveFocus());
    expect(start).toHaveAttribute("aria-invalid","true");
    expect(start).toHaveAccessibleDescription(/unambiguous start time/);
    fireEvent.change(start,{target:{value:"2026-11-02T00:00"}});
    expect(start).not.toHaveAttribute("aria-invalid");
    expect(start).not.toHaveAttribute("aria-describedby");
    fireEvent.change(end,{target:{value:"2026-11-01T00:00"}});
    submit();
    await waitFor(()=>expect(end).toHaveFocus());
    expect(end).toHaveAttribute("aria-invalid","true");
    expect(end).toHaveAccessibleDescription("End time must be after start time.");
    fireEvent.change(end,{target:{value:"2026-11-03T00:00"}});
    expect(end).not.toHaveAttribute("aria-invalid");
    expect(end).not.toHaveAttribute("aria-describedby");
    expect(p.onSave).not.toHaveBeenCalled();
  });

  it("uses two-digit reward period hours without dropping the UTC offset",()=>{
    const p=formProps();
    render(<AdminRewardPeriodForm {...p}/>);
    for (const [label,hour] of [["Start time","00"],["End time","09"]]) {
      const field=screen.getByLabelText(label,{selector:"input"});
      fireEvent.change(field,{target:{value:`2026-11-02T${hour}:00`}});
      expect(field.title).toMatch(new RegExp(`, ${hour}:00 \\(UTC[+-]\\d{2}:\\d{2}\\)$`));
    }
  });

  it("keeps the pool amount per asset and submits only the selected denomination",async()=>{
    const p=formProps();
    p.assets.data!.push(points,udt);
    render(<AdminRewardPeriodForm {...p}/>);
    fireEvent.change(screen.getByLabelText(/Period name/),{target:{value:"Three choices"}});
    fireEvent.change(screen.getByLabelText("Start time",{selector:"input"}),{target:{value:"2026-12-01T10:00"}});
    fireEvent.change(screen.getByLabelText("End time",{selector:"input"}),{target:{value:"2026-12-02T10:00"}});
    fill("1");
    await choose("Points");
    expect(amount()).toHaveValue("");
    fill("1");submit();
    expect(await screen.findAllByText(fractional)).toHaveLength(4);
    expect(p.onSave).not.toHaveBeenCalled();
    fill("100");
    expect(screen.queryByText(fractional)).toBeNull();
    expect(screen.getByText("40 Points")).toBeVisible();
    await choose("QAUDT");
    expect(amount()).toHaveValue("");
    fill("200");
    await choose("Points");
    expect(amount()).toHaveValue("100");
    await choose("CKB");
    expect(amount()).toHaveValue("1");
    expect(screen.getByText("0.4 CKB")).toBeVisible();
    await choose("QAUDT");
    expect(amount()).toHaveValue("200");
    submit();
    await waitFor(()=>expect(p.onSave).toHaveBeenCalledTimes(1));
    expect(p.onSave).toHaveBeenCalledWith(expect.objectContaining({asset:udt,totalAmount:"200"}));
  });

  it("clears only stale precision errors, retaining invalid percentages and unrelated errors",async()=>{
    const p=formProps();
    p.assets.data!.push(points);
    render(<AdminRewardPeriodForm {...p}/>);
    await choose("Points");
    fill("1");
    fireEvent.change(screen.getByLabelText(/1st place share/),{target:{value:"101"}});
    submit();
    expect(await screen.findAllByText(fractional)).toHaveLength(3);
    await choose("CKB");
    expect(screen.queryByText(fractional)).toBeNull();
    expect(screen.getByText(/positive share/)).toBeVisible();
    expect(screen.getByText(/period name of/)).toBeVisible();
    await choose("Points");
    fill("0.5");submit();
    expect(await screen.findByText(/at most 0 decimal/)).toBeVisible();
    await choose("CKB");
    expect(screen.queryByText(/at most 0 decimal/)).toBeNull();
    expect(amount()).toHaveAttribute("aria-invalid","false");
    expect(p.onSave).not.toHaveBeenCalled();
  });

  it("distinguishes same-symbol scripts and drops all amounts on wallet change",async()=>{
    const p=formProps();
    p.assets.data!.push(udt,{...udt,id:"0x"+"3".repeat(64)});
    const {rerender}=render(<AdminRewardPeriodForm {...p}/>);
    await choose(/QAUDT.*222222/);fill("500");
    await choose(/QAUDT.*333333/);
    expect(amount()).toHaveValue("");
    fill("250");
    await choose(/QAUDT.*222222/);
    expect(amount()).toHaveValue("500");
    rerender(<AdminRewardPeriodForm {...p} scopeKey="other-admin"/>);
    await choose(/QAUDT.*222222/);
    expect(amount()).toHaveValue("");
    expect(p.onSave).not.toHaveBeenCalled();
  });
});

describe("Rewards truthful UI and explicit actions",()=>{
 it("uses the built-in description only for known achievements without metadata",()=>{
  const p=props(), base={...p.achievement!,metadataNeventId:""};
  const win={...base,title:"First Quest Win",classification:"first-quest-win" as const};
  const display=(achievement:typeof base,metadata:AdminRewardsProps["metadata"]={data:null,loading:false,error:null})=>
    <AdminRewards {...p} achievement={achievement} achievements={res([achievement])} metadata={metadata}/>;
  const {rerender}=render(display(win));
  const fallback="Awarded when you win your first quest.";
  expect(screen.getByText(fallback)).toBeInTheDocument();
  rerender(display(win,res("A published win description.")));
  expect(screen.queryByText(fallback)).toBeNull();
  expect(screen.getByText("A published win description.")).toBeInTheDocument();
  rerender(display(win,{data:null,loading:false,error:"Unable to read metadata"}));
  expect(screen.getByRole("alert")).toHaveTextContent("Unable to read metadata");
  expect(screen.queryByText(fallback)).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Retry"}));
  expect(p.onRetryMetadata).toHaveBeenCalledTimes(1);
  rerender(display(base));
  expect(screen.getByText("Recognizes the first quest response submitted on CKBoost.")).toBeInTheDocument();
  rerender(display({...base,classification:"other",title:"Custom badge"}));
  expect(screen.getByText("Description unavailable.")).toBeInTheDocument();
 });
 it("retains one set of sort and transaction controls when claims reflow",()=>{
  const p=props(),first={...p.achievement!.claims[0],name:"Zoe"};
  const second={...first,id:"second",name:"Ada",grantedAt:first.grantedAt!-1000};
  const hash=`0x${"ab".repeat(32)}` as const;
  const achievement={...p.achievement!,claims:[first,second]};
  p.provenance=res({proofs:new Map([[first.id,{transactionHash:hash,confirmedAt:1795600000000,blockNumber:"10"}]]),unavailableReason:null});
  render(<AdminRewards {...p} achievement={achievement} achievements={res([achievement])}/>);
  const details=within(screen.getByRole("region",{name:"Published achievement details"}));
  const rows=()=>details.getAllByRole("row").slice(1);
  expect(rows()).toHaveLength(2);
  expect(rows()[0]).toHaveTextContent("Zoe");
  fireEvent.click(details.getByRole("button",{name:"User"}));
  expect(rows()[0]).toHaveTextContent("Ada");
  expect(within(rows()[0]).queryByRole("link")).toBeNull();
  expect(within(rows()[1]).getByRole("link",{name:/View claim transaction for Zoe/}))
    .toHaveAttribute("href",`https://testnet.explorer.nervos.org/transaction/${hash}`);
  expect(details.getAllByRole("button",{name:/Copy claim/})).toHaveLength(1);
  const dateSort=details.getByRole("button",{name:/^Claimed \(UTC[+-]\d\d:\d\d\)$/});
  const dateCell=within(rows()[0]).getAllByRole("cell")[1];
  expect(dateCell.title).toMatch(/\(UTC[+-]\d\d:\d\d\)$/);
  expect(dateCell.lastChild?.textContent).toBe(dateCell.title.split(" (UTC")[0]);
  expect(dateSort.closest("th")).not.toHaveAttribute("aria-sort");
  fireEvent.click(dateSort);
  expect(dateSort.closest("th")).toHaveAttribute("aria-sort","ascending");
  fireEvent.click(dateSort);
  expect(dateSort.closest("th")).toHaveAttribute("aria-sort","descending");
  expect(rows()[0]).toHaveTextContent("Zoe");
  expect(within(rows()[0]).getAllByRole("cell")).toHaveLength(3);
 });
 it("returns keyboard focus to the settings gear after Escape without saving",async()=>{
  const p=props();
  render(<AdminRewards {...p}/>);
  const gear=screen.getByRole("button",{name:"Activity bonus settings"});
  gear.focus();
  fireEvent.click(gear);
  fireEvent.keyDown(screen.getByRole("dialog"),{key:"Escape"});
  await waitFor(()=>expect(gear).toHaveFocus());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(p.onSaveBonus).not.toHaveBeenCalled();
 });
 it("scopes copy results to the latest claim and selected badge, preserving the full hash",async()=>{
  const p=props(),first={...p.achievement!.claims[0],name:"Zoe",address:"ckt1qtestaddress9x4k"};
  const second={...first,id:"second",name:"Ada"};
  const hashes=[`0x${"ab".repeat(32)}`,`0x${"cd".repeat(32)}`] as const;
  const achievement={...p.achievement!,claims:[first,second]};
  p.provenance=res({proofs:new Map(achievement.claims.map((claim,i)=>[claim.id,
    {transactionHash:hashes[i],confirmedAt:1795600000000,blockNumber:"10"}])),unavailableReason:null});
  let release!:()=>void;
  const writeText=jest.fn().mockReturnValueOnce(new Promise<void>(resolve=>{release=resolve;}))
    .mockRejectedValueOnce(new Error("denied")).mockResolvedValue(undefined);
  const old=Object.getOwnPropertyDescriptor(navigator,"clipboard");
  Object.defineProperty(navigator,"clipboard",{value:{writeText},configurable:true});
  jest.useFakeTimers();
  try {
    const {rerender}=render(<AdminRewards {...p} achievement={achievement}/>);
    const copy=(name:string)=>screen.getByRole("button",{name:"Copy claim transaction ID for "+name});
    const zoe=copy("Zoe"),ada=copy("Ada");
    fireEvent.click(zoe);
    await act(async()=>{fireEvent.click(ada);});
    expect(writeText).toHaveBeenLastCalledWith(hashes[1]);
    await act(async()=>{release();});
    expect(within(ada.closest("td")!).getByRole("alert")).toBeVisible();
    expect(zoe).not.toHaveAttribute("data-copied","true");
    await act(async()=>{fireEvent.click(zoe);});
    expect(writeText).toHaveBeenLastCalledWith(hashes[0]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(zoe).toHaveAttribute("data-copied","true");
    expect(screen.getByTitle(hashes[0])).toHaveTextContent("0xababab…abab");
    expect(screen.getAllByTitle(first.address)[0]).toHaveTextContent("ckt1…9x4k");
    act(()=>{jest.advanceTimersByTime(1500);});
    expect(screen.queryByText("Transaction ID copied.")).toBeNull();
    await act(async()=>{fireEvent.click(ada);});
    expect(screen.getByText("Transaction ID copied.")).toBeInTheDocument();
    rerender(<AdminRewards {...p} achievement={{...achievement,id:"different"}}/>);
    expect(screen.queryByText("Transaction ID copied.")).toBeNull();
  } finally {
    jest.useRealTimers();
    if(old)Object.defineProperty(navigator,"clipboard",old);
    else Reflect.deleteProperty(navigator,"clipboard");
  }
 });
 it("selects the win illustration for the published First Quest Win registry entry",()=>{
  const p=props(),achievement={...p.achievement!,title:"First Quest Win",classification:"first-quest-win" as const};
  render(<AdminRewards {...p} achievement={achievement} achievements={res([achievement])}/>);
  expect(screen.getByRole("heading",{name:achievement.title}).parentElement?.querySelector("img"))
    .toHaveAttribute("src","/assets/revamp/reward-first-win.svg");
 });
 it("distinguishes checking storage from unavailable storage and preserves entries when the read completes",()=>{
  const p=formProps();p.registryAvailable=null;p.registryLoading=true;
  const view=render(<AdminRewardPeriodForm {...p}/>);
  fireEvent.change(screen.getByLabelText(/Period name/),{target:{value:"Keep while checking"}});
  expect(screen.getByText("Checking reward period storage…")).toBeInTheDocument();
  expect(screen.getByRole("button",{name:"Add reward period"})).toBeDisabled();
  fireEvent.click(screen.getByRole("button",{name:"Add reward period"}));expect(p.onSave).not.toHaveBeenCalled();
  view.rerender(<AdminRewardPeriodForm {...p} registryAvailable registryLoading={false}/>);
  expect(screen.getByLabelText(/Period name/)).toHaveValue("Keep while checking");
  expect(screen.getByRole("button",{name:"Add reward period"})).toBeEnabled();expect(p.onSave).not.toHaveBeenCalled();
 });
 it("shows the actual storage read failure and retries configuration without resetting or submitting the form",()=>{
  const p=formProps();p.registryAvailable=null;p.registryError="Registry request timed out. Retry the read.";
  const view=render(<AdminRewardPeriodForm {...p}/>);
  fireEvent.change(screen.getByLabelText(/Period name/),{target:{value:"Keep after a timeout"}});
  expect(screen.getByText(p.registryError)).toBeInTheDocument();
  expect(screen.getByRole("button",{name:"Add reward period"})).toBeDisabled();
  fireEvent.click(screen.getByRole("button",{name:"Retry configuration"}));
  expect(p.onRetryConfiguration).toHaveBeenCalledTimes(1);expect(p.onRetry).not.toHaveBeenCalled();
  view.rerender(<AdminRewardPeriodForm {...p} registryAvailable registryError={null}/>);
  expect(screen.getByLabelText(/Period name/)).toHaveValue("Keep after a timeout");
  expect(screen.getByRole("button",{name:"Add reward period"})).toBeEnabled();expect(p.onSave).not.toHaveBeenCalled();
 });
 it("displays actual recorded claims but gives unverified transaction IDs no copy or explorer action",()=>{render(<AdminRewards {...props()}/>);expect(screen.getByRole("heading",{name:"Recorded claims (1)"})).toBeInTheDocument();expect(screen.getByText("Claim transaction not proven")).toBeInTheDocument();expect(screen.queryByRole("button",{name:/Copy claim/})).not.toBeInTheDocument();expect(screen.queryByRole("link",{name:/View claim/})).not.toBeInTheDocument();});
 it("exposes a full proven transaction only, and scopes the explorer network correctly",()=>{const p=props(),claim=p.achievement!.claims[0],hash=`0x${"ab".repeat(32)}`;p.provenance=res({proofs:new Map([[claim.id,{transactionHash:hash as `0x${string}`,confirmedAt:1795600000000,blockNumber:"10"}]]),unavailableReason:null});render(<AdminRewards {...p}/>);expect(screen.getByRole("link",{name:/View claim/})).toHaveAttribute("href",`https://testnet.explorer.nervos.org/transaction/${hash}`);expect(screen.getByRole("button",{name:/Copy claim/})).toBeInTheDocument();});
 it("leaves undeployed periods unknown and retains a concrete retry/new-period entry",()=>{render(<AdminRewards {...props()} tab="leaderboard"/>);expect(screen.getByText("Registry final deployment pending")).toBeInTheDocument();expect(screen.getByRole("link",{name:"Leaderboard (—)"})).toBeInTheDocument();expect(screen.queryByText("No reward periods yet")).not.toBeInTheDocument();expect(screen.getByRole("link",{name:"New reward period"})).toHaveAttribute("href","/revamp/admin/rewards/new");});
 it("does not sign on mount or opening settings; Save alone submits the current form",async()=>{const p=props();render(<AdminRewards {...p}/>);fireEvent.click(screen.getByRole("button",{name:"Activity bonus settings"}));expect(p.onSaveBonus).not.toHaveBeenCalled();fireEvent.change(screen.getByLabelText(/Bonus points/),{target:{value:"12"}});fireEvent.click(screen.getByRole("button",{name:"Save"}));await waitFor(()=>expect(p.onSaveBonus).toHaveBeenCalledWith("7","12"));});
 it.each([["0","1"],["1","0"]])("can explicitly change activity bonuses from %s/%s without submitting unchanged settings",async(from,to)=>{
  const p={...props(),bonusDays:from,bonusPoints:from};render(<AdminRewards {...p}/>);fireEvent.click(screen.getByRole("button",{name:"Activity bonus settings"}));
  expect(screen.getByText(/Set both values to 0 to turn bonuses off/)).toBeInTheDocument();expect(screen.getByRole("button",{name:"Save"})).toBeDisabled();fireEvent.click(screen.getByRole("button",{name:"Save"}));expect(p.onSaveBonus).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/Days between bonuses/),{target:{value:to}});fireEvent.change(screen.getByLabelText(/Bonus points/),{target:{value:to}});fireEvent.click(screen.getByRole("button",{name:"Save"}));await waitFor(()=>expect(p.onSaveBonus).toHaveBeenCalledWith(to,to));
 });
 it("keeps confirmation retry enabled for an unchanged saved pending operation",async()=>{
  const p={...props(),bonusOperation:{phase:"error" as const,transactionHash:"0xpending",error:"Awaiting confirmation"}};render(<AdminRewards {...p}/>);fireEvent.click(screen.getByRole("button",{name:"Activity bonus settings"}));
  expect(screen.getByLabelText(/Days between bonuses/)).toBeDisabled();
  expect(screen.getByLabelText(/Bonus points/)).toBeDisabled();
  expect(screen.getByRole("button",{name:"Check transaction"})).toBeEnabled();expect(p.onSaveBonus).not.toHaveBeenCalled();fireEvent.click(screen.getByRole("button",{name:"Check transaction"}));await waitFor(()=>expect(p.onSaveBonus).toHaveBeenCalledWith("7","5"));
 });
 it("validates all required reward fields before requesting a transaction and retains the form after a failure",async()=>{const p=formProps();p.onSave=jest.fn().mockRejectedValue(new Error("Wallet rejected"));render(<AdminRewardPeriodForm {...p}/>);fireEvent.click(screen.getByRole("button",{name:"Add reward period"}));await waitFor(()=>expect(screen.getByText(/period name of 1–120/)).toBeInTheDocument());expect(p.onSave).not.toHaveBeenCalled();fireEvent.change(screen.getByLabelText(/Period name/),{target:{value:"Real QA period"}});fireEvent.change(screen.getByLabelText("Start time",{selector:"input"}),{target:{value:"2026-11-25T12:00"}});fireEvent.change(screen.getByLabelText("End time",{selector:"input"}),{target:{value:"2026-11-26T12:00"}});fireEvent.change(screen.getByLabelText(/Total prize pool/),{target:{value:"100"}});fireEvent.click(screen.getByRole("button",{name:"Add reward period"}));await waitFor(()=>expect(screen.getByText("Wallet rejected")).toBeInTheDocument());expect(screen.getByLabelText(/Period name/)).toHaveValue("Real QA period");expect(mockPush).not.toHaveBeenCalled();});
 it("blocks a valid form on unavailable persistence rather than fabricate a saved period",async()=>{const p=formProps();p.registryAvailable=false;p.registryUnavailableReason="Final batch deployment required";render(<AdminRewardPeriodForm {...p}/>);for(const[label,value]of [["Period name","QA"],["Total prize pool","100"]])fireEvent.change(screen.getByLabelText(new RegExp(label)),{target:{value}});fireEvent.change(screen.getByLabelText("Start time",{selector:"input"}),{target:{value:"2026-11-25T12:00"}});fireEvent.change(screen.getByLabelText("End time",{selector:"input"}),{target:{value:"2026-11-26T12:00"}});fireEvent.click(screen.getByRole("button",{name:"Add reward period"}));await act(async()=>{});expect(p.onSave).not.toHaveBeenCalled();expect(mockPush).not.toHaveBeenCalled();expect(screen.getAllByText("Final batch deployment required").length).toBeGreaterThan(0);});
 it("keeps the period and its identity after resolving an earlier update and requires another explicit submit",async()=>{
  const p=formProps(),notice="The previous registry update is confirmed. This new change has not been submitted. Review it, then submit again.";
  p.onSave=jest.fn().mockRejectedValueOnce(new Error(notice)).mockResolvedValueOnce({transactionHash:"0xnew-period"});
  render(<AdminRewardPeriodForm {...p}/>);
  fireEvent.change(screen.getByLabelText(/Period name/),{target:{value:"Keep this QA period"}});
  fireEvent.change(screen.getByLabelText("Start time",{selector:"input"}),{target:{value:"2026-11-29T00:00"}});
  fireEvent.change(screen.getByLabelText("End time",{selector:"input"}),{target:{value:"2026-11-30T00:00"}});
  fireEvent.change(screen.getByLabelText(/Total prize pool/),{target:{value:"100"}});
  fireEvent.click(screen.getByRole("button",{name:"Add reward period"}));
  await waitFor(()=>expect(screen.getByText(notice)).toBeInTheDocument());
  const original=jest.mocked(p.onSave).mock.calls[0][0];
  expect(screen.getByLabelText(/Period name/)).toHaveValue("Keep this QA period");
  expect(screen.getByLabelText(/Total prize pool/)).toHaveValue("100");
  expect(p.onSave).toHaveBeenCalledTimes(1);expect(mockPush).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Add reward period"}));
  await waitFor(()=>expect(mockPush).toHaveBeenCalledWith(`/revamp/admin/rewards?${new URLSearchParams({tab:"leaderboard",period:original.id})}`));
  expect(p.onSave).toHaveBeenCalledTimes(2);expect(jest.mocked(p.onSave).mock.calls[1][0]).toEqual(original);
 });
});

it("never resubmits while waiting or after confirmation, and only checks the saved hash on timeout",async()=>{
  const p=formProps(),hash="0x"+"7".repeat(64);
  const check=jest.fn().mockResolvedValue({periodId:"original-period",transactionHash:hash});
  p.onCheckConfirmation=check;
  const display=(phase:"confirming"|"error"|"confirmed")=><AdminRewardPeriodForm {...p} operation={{phase,transactionHash:hash,error:phase==="error"?"Timed out":null}}/>;
  const {rerender}=render(display("confirming"));
  const form=screen.getByLabelText(/Period name/).closest("form")!;
  expect(screen.getByText(hash)).toBeVisible();
  expect(screen.getByText(/Waiting for six confirmations/)).toBeVisible();
  expect(screen.getByText(/Waiting for six confirmations/)).not.toHaveTextContent(/in your wallet/);
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow","3");
  fireEvent.submit(form);
  rerender(display("error"));
  fireEvent.submit(form);
  expect(check).not.toHaveBeenCalled();
  expect(screen.getByLabelText(/Period name/)).toBeDisabled();
  const button=screen.getByRole("button",{name:"Check confirmation"});
  fireEvent.click(button);fireEvent.click(button);
  await waitFor(()=>expect(mockPush).toHaveBeenCalledWith("/revamp/admin/rewards?tab=leaderboard&period=original-period"));
  rerender(display("confirmed"));
  fireEvent.submit(form);
  expect(check).toHaveBeenCalledTimes(1);
  expect(p.onSave).not.toHaveBeenCalled();
});

it("restores only the matching wallet's pending period, with its original zone, amounts and shares",()=>{
  const p=formProps();
  const saved={...p,periodInput:{
    id:"pending",name:"Dual allocation",asset:p.assets.data![0],timeZone:"Asia/Shanghai",
    startAtMs:1797343200000,endAtMs:1797408000000,totalAmount:"100000000",
    tiers:[4000,2500,1525,1975].map((shareBps,i)=>({fromRank:i+1,toRank:i===3?10:i+1,shareBps})),
    eligibility:{minimumPoints:"1",minimumApprovedQuests:0,verification:"none" as const}
  },operation:{phase:"error" as const,transactionHash:"0x"+"7".repeat(64),error:"Timed out"}};
  const {rerender}=render(<AdminRewardPeriodForm {...saved}/>);
  rerender(<AdminRewardPeriodForm {...p} scopeKey="other-admin"/>);
  expect(screen.getByLabelText(/Period name/)).toHaveValue("");
  expect(screen.queryByText("Check confirmation")).toBeNull();
  rerender(<AdminRewardPeriodForm {...saved}/>);
  expect(screen.getByLabelText(/Period name/)).toHaveValue("Dual allocation");
  expect(screen.getByLabelText("End time",{selector:"input"})).toHaveValue("2026-12-16T16:00");
  expect(screen.getByLabelText(/Total prize pool/)).toHaveValue("1");
  expect(screen.getByLabelText(/3rd place share/)).toHaveValue("15.25");
  expect(screen.getByLabelText(/3rd place share/)).toBeDisabled();
  expect(p.onSave).not.toHaveBeenCalled();
});
