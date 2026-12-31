import "@testing-library/jest-dom";
import {act, fireEvent, render, screen, waitFor, within} from "@testing-library/react";
import type {ReactNode} from "react";
import {AdminUserProfile, AdminUsersWorkspace} from "../admin-users";
import {RevampThemeProvider} from "../theme";
import {adminUsersPresentationFixture} from "./admin-users.fixture";
jest.mock("next/link", () => ({__esModule: true, default: ({children, href, prefetch: _prefetch, ...props}: {children: ReactNode; href: string; prefetch?: boolean}) => <a href={href} {...props}>{children}</a>}));
const mount = (node: ReactNode) => render(<RevampThemeProvider>{node}</RevampThemeProvider>);
describe("Admin Users working presentation", () => {
  it("shows the member's saved portrait in the directory, profile and identity check, with an initials fallback", () => {
    const workspace = adminUsersPresentationFixture();
    workspace.target!.avatar = "sam";
    const portrait = 'img[src="/assets/revamp/onboarding/sam-knit-cap.svg"]';
    const directory = mount(<AdminUsersWorkspace workspace={workspace} />);
    const row = screen.getByRole("row", {name: /Fiber Builder/});
    expect(row.querySelector(portrait)).toBeVisible();
    expect(screen.getByText("CE")).toBeVisible();
    directory.unmount();
    const profile = mount(<AdminUserProfile workspace={workspace} />);
    const photo = profile.container.querySelector(portrait);
    expect(photo).toBeVisible();
    fireEvent.error(photo!);
    expect(screen.getByText("FB")).toBeVisible();
    fireEvent.click(screen.getByRole("button", {name: "Verify identity"}));
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector(portrait)).toBeVisible();
    expect(dialog).toHaveTextContent(workspace.target!.address);
  });
  it("does not fetch untrusted portraits or local photo digests on another host", () => {
    const workspace = adminUsersPresentationFixture();
    workspace.visible[0].avatar = "https://example.org/avatar.png";
    workspace.visible[1].avatar = "sha256:" + "fa".repeat(32);
    mount(<AdminUsersWorkspace workspace={workspace} />);
    expect(screen.getByText("FB")).toBeVisible();
    expect(screen.getByText("CE")).toBeVisible();
    expect(screen.getByRole("table", {name: "Users"}).querySelector('img[src*="avatar"]')).toBeNull();
  });
  it("keeps a wrapped wallet address intact in both search and access fields", async () => {
    const workspace = adminUsersPresentationFixture();
    workspace.onSearch = jest.fn();
    workspace.previewAccess = jest.fn();
    mount(<AdminUsersWorkspace workspace={workspace} />);
    const address = workspace.visible[0].address;
    const pasted = address.slice(0, 40) + "\r\n" + address.slice(40);
    fireEvent.change(screen.getByRole("textbox", {name: "Search users by name or wallet"}), {target: {value: pasted}});
    expect(workspace.onSearch).toHaveBeenCalledWith(address);
    fireEvent.click(screen.getByRole("button", {name: "Change access"}));
    const dialog = within(screen.getByRole("dialog"));
    const field = dialog.getByRole("textbox", {name: /Wallet address/});
    fireEvent.change(field, {target: {value: pasted}});
    expect(field).toHaveValue(address);
    await within(screen.getByRole("dialog")).findByRole("alert");
    expect(dialog.getByRole("button", {name: "Change access"})).toBeDisabled();
    expect(workspace.previewAccess).not.toHaveBeenCalled();
  });
  it("shows exact profile links, independent verification methods and known versus unknown dates", () => {
    const workspace = adminUsersPresentationFixture(); mount(<AdminUsersWorkspace workspace={workspace} />);
    const table = screen.getByRole("table", {name: "Users"}); expect(within(table).getAllByRole("row")).toHaveLength(5);
    expect(screen.getByRole("link", {name: "Fiber Builder"})).toHaveAttribute("href", `/revamp/admin/users/${workspace.visible[0].id}`);
    const route = within(table).getAllByRole("row")[4]; expect(within(route).getByText("Telegram")).toBeInTheDocument(); expect(within(route).getByText("Manual")).toBeInTheDocument();
    expect(screen.getByText("Unavailable")).toHaveAttribute("title", "Creation time unavailable"); expect(screen.getByRole("columnheader",{name:"Recorded points"})).toHaveAttribute("title",expect.stringContaining("spendable balance"));
  });
  it("exposes four focusable sort buttons and announces just the active column", () => {
    const workspace = adminUsersPresentationFixture(); workspace.onSort = jest.fn();
    const view = mount(<AdminUsersWorkspace workspace={workspace} />);
    const table = screen.getByRole("table", {name: "Users"});
    expect(within(table).getByRole("columnheader", {name: "Last active"})).toHaveAttribute("aria-sort", "descending");
    for (const [name, field] of [["User", "user"], ["Recorded points", "points"], ["Last active", "lastActive"], ["Time joined", "joined"]]) {
      const button = within(table).getByRole("button", {name});
      expect(button).toHaveAttribute("type", "button");
      button.focus(); expect(button).toHaveFocus();
      fireEvent.click(button); expect(workspace.onSort).toHaveBeenLastCalledWith(field);
    }
    workspace.sort = {field: "joined", direction: "ascending"};
    workspace.joined = {data: null, loading: true, error: null}; workspace.visible = [];
    view.rerender(<RevampThemeProvider><AdminUsersWorkspace workspace={workspace} /></RevampThemeProvider>);
    expect(table.querySelectorAll("th[aria-sort]")).toHaveLength(1);
    expect(within(table).getByRole("columnheader", {name: "Time joined"})).toHaveAttribute("aria-sort", "ascending");
    expect(screen.getByText("Loading verified join dates…")).toBeInTheDocument();
    expect(screen.queryByText("No users match these filters.")).not.toBeInTheDocument();
  });
  it("wires wallet search and exposes explicit, accessible filter controls", () => {
    const workspace = adminUsersPresentationFixture(); workspace.onSearch = jest.fn(); mount(<AdminUsersWorkspace workspace={workspace} />);
    fireEvent.change(screen.getByRole("textbox", {name: "Search users by name or wallet"}), {target: {value: "ckt1fullwallet"}}); expect(workspace.onSearch).toHaveBeenCalledWith("ckt1fullwallet");
    expect(screen.getByRole("combobox", {name: "Filter users by role"})).toBeInTheDocument(); expect(screen.getByRole("combobox", {name: "Filter users by verification"})).toBeInTheDocument();
  });
  it("validates the address, defaults to Member and performs one preflight and save", async () => {
    const workspace = adminUsersPresentationFixture(); workspace.previewAccess = jest.fn(workspace.previewAccess); let resolve!: () => void; workspace.changeAccess = jest.fn(() => new Promise<void>(yes => {resolve = yes;})); mount(<AdminUsersWorkspace workspace={workspace} />);
    fireEvent.click(screen.getByRole("button", {name: "Change access"})); const dialog = screen.getByRole("dialog"); const submit = within(dialog).getByRole("button", {name: "Change access"}); expect(submit).toBeDisabled();
    const field = within(dialog).getByRole("textbox", {name: /Wallet address/});
    expect(within(dialog).getByRole("radio",{name:/Member/})).toBeChecked();
    fireEvent.change(field,{target:{value:"ckt1invalid"}});
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("valid CKB Testnet address");
    expect(submit).toBeDisabled();
    const address = "ckt1qqg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zqfzyg3zyg3zyg3zyg3zyg3zyg3zyg3zygs75ef99";
    fireEvent.change(field,{target:{value:address}});
    await waitFor(()=>expect(submit).toBeEnabled());
    expect(within(dialog).getByText("Revoke Platform admin access")).toBeVisible();
    expect(within(dialog).getByText("Revoke Organizer access")).toBeVisible();
    expect(workspace.changeAccess).not.toHaveBeenCalled();
    expect(workspace.previewAccess).toHaveBeenCalledTimes(1);
    fireEvent.click(submit);
    await waitFor(()=>expect(workspace.changeAccess).toHaveBeenCalledTimes(1));
    expect(workspace.previewAccess).toHaveBeenCalledWith(address,"member");
    expect(screen.queryByText("Confirm access changes")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("progressbar", {name: "Change access steps"})).toHaveAttribute("aria-valuenow","0");
    await act(async () => resolve()); await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
  it("ignores an obsolete role preview and submits only the visible permissions", async()=>{
    const workspace=adminUsersPresentationFixture();
    const address="ckt1qqg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zqfzyg3zyg3zyg3zyg3zyg3zyg3zyg3zygs75ef99";
    const member=await workspace.previewAccess(address,"member");
    const organizer={...member,role:"organizer" as const,changes:["Grant Organizer access"]};
    let finish!: (plan:typeof member)=>void;
    workspace.previewAccess=jest.fn().mockReturnValueOnce(new Promise(resolve=>{finish=resolve;})).mockResolvedValueOnce(organizer);
    workspace.changeAccess=jest.fn();
    mount(<AdminUsersWorkspace workspace={workspace}/>);
    fireEvent.click(screen.getByRole("button",{name:"Change access"}));
    const dialog=within(screen.getByRole("dialog"));
    const submit=dialog.getByRole("button",{name:"Change access"});
    fireEvent.change(dialog.getByRole("textbox",{name:/Wallet address/}),{target:{value:address}});
    await waitFor(()=>expect(workspace.previewAccess).toHaveBeenCalledWith(address,"member"));
    expect(submit).toBeDisabled();
    fireEvent.click(dialog.getByRole("radio",{name:/Organizer/}));
    expect(await dialog.findByText("Grant Organizer access")).toBeVisible();
    await act(async()=>finish(member));
    expect(dialog.queryByText("Revoke Organizer access")).toBeNull();
    fireEvent.click(submit);
    await waitFor(()=>expect(workspace.changeAccess).toHaveBeenCalledWith(organizer));
  });
  it("allows dismissal during a slow role check and ignores its late result", async () => {
    const workspace = adminUsersPresentationFixture();
    let finish!: () => void;
    const preview = workspace.previewAccess;
    workspace.previewAccess = async (...args) => {
      await new Promise<void>(resolve => {finish = resolve;});
      return preview(...args);
    };
    workspace.changeAccess = jest.fn();
    mount(<AdminUsersWorkspace workspace={workspace} />);
    const trigger = screen.getByRole("button", {name: "Change access for Cell Explorer"});
    fireEvent.keyDown(trigger, {key:"ArrowDown"});
    fireEvent.click(screen.getByRole("menuitemradio", {name: "Organizer"}));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText(/Checking the current protocol/)).toBeVisible();
    fireEvent.click(dialog.getByRole("button", {name: "Close modal"}));
    await act(async () => finish());
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(workspace.changeAccess).not.toHaveBeenCalled();
  });
  it("shows a rejected access preview and never advances to wallet save", async () => {
    const workspace = adminUsersPresentationFixture(); workspace.previewAccess = jest.fn().mockRejectedValue(new Error("The last platform Admin cannot be removed.")); workspace.changeAccess = jest.fn(); mount(<AdminUsersWorkspace workspace={workspace} />);
    fireEvent.keyDown(screen.getByRole("button", {name: /Change access for Fiber Builder/}), {key:"ArrowDown"});
    fireEvent.click(screen.getByRole("menuitemradio", {name: "Member"}));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("last platform Admin"); expect(workspace.changeAccess).not.toHaveBeenCalled();
  });
  it.each([
    [0, "Platform admin", "Organizer", "organizer"],
    [1, "Member", "Platform admin", "platform-admin"],
    [2, "Organizer", "Member", "member"],
  ] as const)("shows each row's current role and checks the selected change for user %i before saving", async (i, current, next, selected) => {
    const workspace = adminUsersPresentationFixture();
    workspace.previewAccess = jest.fn(workspace.previewAccess);
    workspace.changeAccess = jest.fn();
    mount(<AdminUsersWorkspace workspace={workspace} />);
    const record = workspace.visible[i];
    fireEvent.keyDown(screen.getByRole("button", {name:"Change access for "+record.displayName}), {key:"ArrowDown"});
    const menu = within(screen.getByRole("menu",{name:"Change access for "+record.displayName}));
    expect(menu.getAllByRole("menuitemradio")).toHaveLength(3);
    expect(menu.getByRole("menuitemradio", {checked:true})).toHaveAccessibleName(current);
    expect(menu.getByText("Participate in campaigns and submit quests.")).toBeVisible();
    expect(menu.getByText("Create campaigns and review quest submissions.")).toBeVisible();
    expect(menu.getByText("Approve campaigns and manage platform access.")).toBeVisible();
    fireEvent.click(menu.getByRole("menuitemradio", {name:next}));
    const dialog = await screen.findByRole("dialog", {name:"Confirm access changes"});
    expect(workspace.previewAccess).toHaveBeenCalledTimes(1);
    expect(workspace.previewAccess).toHaveBeenCalledWith(record.address, selected);
    expect(dialog).toHaveTextContent(record.address);
    expect(dialog).toHaveTextContent("Selected role: "+next);
    expect(workspace.changeAccess).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", {name:"Close modal"}));
    expect(workspace.changeAccess).not.toHaveBeenCalled();
    expect(record.role).not.toEqual(selected);
  });
  it("keeps the selected role unchanged when re-selecting it from a user profile", () => {
    const workspace=adminUsersPresentationFixture();
    workspace.previewAccess=jest.fn();
    mount(<AdminUserProfile workspace={workspace} />);
    fireEvent.keyDown(screen.getByRole("button", {name:"Change this user's access"}), {key:"ArrowDown"});
    fireEvent.click(screen.getByRole("menuitemradio",{checked:true}));
    expect(workspace.previewAccess).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("keeps an unavailable manual registry explicit instead of showing a fake success", () => {
    const workspace = adminUsersPresentationFixture(); mount(<AdminUserProfile workspace={workspace} />); fireEvent.click(screen.getByRole("button", {name: "Verify identity"})); const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(workspace.target!.address)).toBeInTheDocument(); expect(within(dialog).getByText(workspace.target!.id)).toBeInTheDocument(); expect(within(dialog).getByText("Manual verification awaits the final scoped Admin registry deployment.")).toBeInTheDocument(); expect(within(dialog).getByRole("button", {name: "Verify identity"})).toBeDisabled();
  });
  describe.each([["directory", AdminUsersWorkspace], ["profile", AdminUserProfile]] as const)("%s identity verification", (view, Page) => {
    function prepare() {
      const workspace = adminUsersPresentationFixture();
      workspace.manualAvailable = true;
      let fail!: (error: Error) => void;
      workspace.verifyIdentity = jest.fn(() => new Promise<void>((_, reject) => {fail = reject;}));
      const renderPage = (state: typeof workspace) => <RevampThemeProvider><Page workspace={state} /></RevampThemeProvider>;
      const {rerender} = render(renderPage(workspace));
      if (view === "directory") {
        fireEvent.keyDown(screen.getByRole("button", {name: "Actions for Fiber Builder"}), {key: "ArrowDown"});
        fireEvent.click(screen.getByRole("menuitem", {name: "Verify identity"}));
      } else {
        fireEvent.click(screen.getByRole("button", {name: "Verify identity"}));
      }
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", {name: "Verify identity"}));
      const key = `testnet:${workspace.protocolTypeHash}:${workspace.viewerLockHash}:verify:${workspace.target!.id}`;
      const signing = {key, verification: true, phase: "signing"} as const;
      const error = "The Admin wallet or protocol changed.";
      const failure = {...signing, phase: "error", error} as const;
      const show = (props: Partial<typeof workspace>) => rerender(renderPage({...workspace, ...props}));
      show({operation: signing});
      return {workspace, show, signing, failure, reject: () => act(async () => fail(new Error(error)))};
    }
    it("restores one signing progress and reports failure after a scoped recheck removed the dialog", async () => {
      const {workspace, show, signing, failure, reject} = prepare();
      expect(screen.getByRole("progressbar", {name: "Verify identity steps"})).toHaveAttribute("aria-valuenow", "1");
      show({access: "checking", protocolTypeHash: null, viewerLockHash: null, target: null, operation: null});
      expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
      show({operation: signing});
      expect(screen.getByRole("progressbar", {name: "Verify identity steps"})).toHaveAttribute("aria-valuenow", "1");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      await reject();
      show({operation: failure});
      expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent(failure.error);
      expect(workspace.verifyIdentity).toHaveBeenCalledTimes(1);
      show({access: "denied", operation: failure});
      expect(screen.queryByText(failure.error)).not.toBeInTheDocument();
      show({viewerLockHash: workspace.visible[1].lockHash, operation: null});
      expect(screen.queryByText(failure.error)).not.toBeInTheDocument();
    });
    it("keeps a normal error inside the existing dialog without a second alert", async () => {
      const {show, failure, reject} = prepare();
      await reject();
      show({operation: failure});
      expect(within(screen.getByRole("dialog")).getByRole("alert")).toHaveTextContent(failure.error);
      expect(screen.getAllByText(failure.error)).toHaveLength(1);
    });
  });
  it("uses actual target resources for Created/Activities/Rewards and does not imply direct claim actions", () => {
    const workspace = adminUsersPresentationFixture(); workspace.onTabChange = jest.fn(); mount(<AdminUserProfile workspace={workspace} />);
    expect(screen.getByText("Spendable Points")).toBeInTheDocument(); fireEvent.click(screen.getByRole("button", {name: "Created (1)"})); expect(screen.getByRole("link", {name: "Build your first CKB script"})).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", {name: "Activities"})); expect(screen.getByText("Approved")).toBeInTheDocument(); expect(screen.getByText("Under review")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", {name: "Rewards"})); expect(workspace.onTabChange).toHaveBeenCalledWith("rewards"); expect(screen.getByText(/not complete earnings history/)).toBeInTheDocument(); expect(screen.getByText("+100 Points")).toBeInTheDocument(); expect(screen.queryByRole("button", {name: /Claim/})).not.toBeInTheDocument();
  });
  it("hides every data and mutation control when the actual wallet loses Admin access", () => {
    const workspace = adminUsersPresentationFixture(); workspace.access = "denied"; mount(<AdminUsersWorkspace workspace={workspace} />); expect(screen.getByText("Admin access required")).toBeInTheDocument(); expect(screen.queryByRole("table")).not.toBeInTheDocument(); expect(screen.queryByRole("button", {name: "Change access"})).not.toBeInTheDocument();
  });
  it("opens only confirmed badges, keeps the two dates independent, and resets the dialog for another target", () => {
    const workspace = adminUsersPresentationFixture();
    const [telegram, first] = workspace.badges.data!.badges;
    const view = (state: typeof workspace) => <RevampThemeProvider><AdminUserProfile workspace={state} /></RevampThemeProvider>;
    const {rerender} = render(view(workspace));
    const trigger = screen.getByRole("button", {name:"View First Submission badge"});
    fireEvent.click(trigger);
    const panel = within(screen.getByRole("dialog", {name:"First Submission"}));
    expect(panel.getByText("Recognizes the first quest response submitted on CKBoost.")).toBeInTheDocument();
    expect(panel.getByText("Claimed")).toBeInTheDocument();
    expect(panel.getByText("Earned")).toBeInTheDocument();
    expect(panel.getByText("Unavailable")).toBeInTheDocument();
    expect(panel.getAllByText(/2026.*\(UTC[+-]\d\d:\d\d\)/)).toHaveLength(1);
    expect(panel.queryByRole("button")).not.toBeInTheDocument();
    fireEvent.keyDown(document, {key:"Escape"});
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", {name:"View Telegram Verification badge"}));
    expect(screen.getByRole("dialog", {name:"Telegram Verification"})).toHaveTextContent("Recognizes a verified Telegram account");
    rerender(view({...workspace, target:workspace.visible[1], badges:{...workspace.badges, data:{...workspace.badges.data!,
      badges:[{...telegram, claimed:false}, {...first, classification:"other", title:"Custom badge"}]}}}));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", {name:/View .* badge/})).not.toBeInTheDocument();
    expect(screen.getByText("Custom badge")).toBeInTheDocument();
  });
  it("shows claimed milestones in the same order as the profile without changing the registry", () => {
    const workspace = adminUsersPresentationFixture();
    const registry = workspace.badges.data!;
    const [telegram, first] = registry.badges;
    registry.badges = [
      first,
      {...first, id:"special", title:"Special Contributor", classification:"other"},
      {...first, id:"win", title:"First Quest Win", classification:"first-quest-win"},
      {...telegram, id:"pending", claimed:false},
      telegram,
    ];
    mount(<AdminUserProfile workspace={workspace} />);
    const badges = within(screen.getByRole("region", {name:"Achievements"}));
    expect(badges.getAllByRole("button").map(button => button.getAttribute("aria-label"))).toEqual([
      "View Telegram Verification badge", "View First Submission badge", "View First Quest Win badge",
    ]);
    expect(badges.getByText("Special Contributor")).toBeVisible();
    expect(registry.badges.map(badge => badge.id)).toEqual(["first","special","win","pending","tg"]);
  });
  it("shows a verified First Quest Win with its independent publication and claim dates", () => {
    const workspace = adminUsersPresentationFixture();
    const first = workspace.badges.data!.badges[1];
    workspace.badges.data!.badges = [first, {...first,id:"registry:2",title:"First Quest Win",
      classification:"first-quest-win", claimedAt:Date.UTC(2026,11,16), earnedAt:Date.UTC(2026,10,19)}];
    mount(<AdminUserProfile workspace={workspace} />);
    const trigger = screen.getByRole("button",{name:"View First Quest Win badge"});
    expect(trigger.querySelector("img")).toHaveAttribute("src","/assets/revamp/reward-profile-first-win.svg");
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog",{name:"First Quest Win"});
    expect(dialog.querySelector("img")).toHaveAttribute("src","/assets/revamp/reward-profile-first-win.svg");
    expect(dialog).toHaveTextContent("Awarded when you win your first quest.");
    expect(within(dialog).getByText("Earned").nextElementSibling).toHaveTextContent(/Nov.*2026/);
    expect(within(dialog).getByText("Claimed").nextElementSibling).toHaveTextContent(/Dec.*2026/);
  });
  it("orders observed events by time, keeping unverified times and current review status distinct", () => {
    const workspace = adminUsersPresentationFixture();
    workspace.target = workspace.visible[3];
    const [telegram, first] = workspace.badges.data!.badges;
    const accepted = workspace.campaigns.data!.activities[0];
    workspace.badges.data!.badges = [{...telegram, claimed:false}, {...first, claimedAt:accepted.submittedAt! + 1_000}];
    mount(<AdminUserProfile workspace={workspace} />);
    fireEvent.keyDown(screen.getByRole("tab", {name:"Campaigns"}), {key:"ArrowRight"});
    expect(screen.getByRole("tab", {name:"Activities"})).toHaveFocus();
    const panel = within(screen.getByRole("tabpanel", {name:"Activities"}));
    const events = panel.getAllByRole("listitem");
    expect(events.map(event => event.querySelector("strong")?.textContent)).toEqual([
      "Badge claimed", "Quest submitted", "Quest submitted", "Joined CKBoost", "Campaign created", "Telegram verified",
    ]);
    expect(events[0]).toHaveTextContent("First Submission");
    expect(events[0].querySelector("time")).toHaveAttribute("datetime", new Date(accepted.submittedAt! + 1_000).toISOString());
    expect(events[1]).toHaveTextContent("Approved");
    expect(within(events[1]).getByRole("link")).toHaveAttribute("href", `/revamp/campaign/${accepted.campaignId}?tab=quests`);
    expect(events[4]).toHaveTextContent("Time unavailable");
    expect(events[5]).toHaveTextContent("Time unavailable");
    expect(panel.queryByText(/Telegram Verification|Quest approved|First quest submitted|Points earned|Tip received/)).not.toBeInTheDocument();
  });
  it("shows a verified first submission separately from edited quests and the badge claim", () => {
    const workspace = adminUsersPresentationFixture();
    workspace.target = workspace.visible[3];
    const first = workspace.badges.data!.badges[1];
    first.earnedAt = first.claimedAt! - 5_000;
    mount(<AdminUserProfile workspace={workspace} />);
    fireEvent.click(screen.getByRole("tab", {name: "Activities"}));
    const milestone = screen.getByText("First quest submitted").closest("li")!;
    expect(milestone.querySelector("time")).toHaveAttribute("datetime", new Date(first.earnedAt).toISOString());
    expect(milestone.querySelector("a")).toBeNull();
    expect(screen.getAllByText("Quest submitted")).toHaveLength(2);
    expect(screen.getAllByText("Badge claimed")).toHaveLength(2);
  });
  it.each([{historyPending:true}, {claimed:false}, {claimedAt:1}])("omits a first submission without reliable badge proof %j", patch => {
    const workspace = adminUsersPresentationFixture();
    workspace.target = workspace.visible[3];
    Object.assign(workspace.badges.data!.badges[1], {earnedAt: 1735000000000}, patch);
    mount(<AdminUserProfile workspace={workspace} />);
    fireEvent.click(screen.getByRole("tab", {name: "Activities"}));
    expect(screen.queryByText("First quest submitted")).toBeNull();
  });
  it("orders the organizer's creation, verification and registration events and links to the correct campaign", () => {
    const workspace = adminUsersPresentationFixture();
    workspace.target = workspace.visible[2];
    workspace.badges.data!.badges = [];
    workspace.campaigns.data!.activities = [];
    const joined = workspace.joined.data![workspace.target.id].at!;
    workspace.telegramVerifiedAt = joined + 10_000;
    const created = workspace.campaigns.data!.created[0];
    workspace.campaigns.data!.created = [{...created,id:"earlier",title:"Earlier",createdAt:joined+20_000},{...created,createdAt:joined+40_000}];
    mount(<AdminUserProfile workspace={workspace} />);
    fireEvent.click(screen.getByRole("tab",{name:"Activities"}));
    const rows = within(screen.getByRole("tabpanel", {name:"Activities"})).getAllByRole("listitem");
    expect(rows.map(event => event.querySelector("strong")?.textContent)).toEqual([
      "Campaign created", "Campaign created", "Telegram verified", "Joined CKBoost",
    ]);
    expect(within(rows[0]).getByRole("link",{name:created.title})).toHaveAttribute("href","/revamp/campaign/"+created.id);
    expect(rows[2].querySelector("time")).toHaveAttribute("datetime", new Date(joined+10_000).toISOString());
  });
  it("uses mouse hover only for previews and lets a click pin the badge until dismissed", async () => {
    mount(<AdminUserProfile workspace={adminUsersPresentationFixture()} />);
    const trigger = screen.getByRole("button", {name:"View First Submission badge"});
    const tab = screen.getByRole("tab", {name:"Campaigns"});
    const enter = (type: string) => {
      const event = new MouseEvent("pointerover", {bubbles:true});
      Object.defineProperty(event, "pointerType", {value:type});
      fireEvent(trigger, event);
    };
    tab.focus();
    enter("touch");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    enter("mouse");
    expect(screen.getByRole("dialog", {name:"First Submission"})).toBeInTheDocument();
    expect(tab).toHaveFocus();
    fireEvent.pointerOut(trigger);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    enter("mouse");
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog", {name:"First Submission"})).toBeInTheDocument();
    fireEvent.keyDown(document, {key:"Escape"});
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("hides stale or invalid claim times and clears the popover when access or the data changes", () => {
    const workspace = adminUsersPresentationFixture();
    workspace.badges.data!.badges = [{...workspace.badges.data!.badges[1], claimedAt:NaN}];
    const view = () => <RevampThemeProvider><AdminUserProfile workspace={workspace} /></RevampThemeProvider>;
    const {rerender} = render(view());
    fireEvent.click(screen.getByRole("tab", {name:"Activities"}));
    expect(screen.getByText("Badge claimed").closest("li")).toHaveTextContent("Time unavailable");
    fireEvent.click(screen.getByRole("button", {name:"View First Submission badge"}));
    expect(within(screen.getByRole("dialog")).getAllByText("Unavailable")).toHaveLength(2);
    workspace.badges.loading = true;
    rerender(view());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText("Badge claimed")).not.toBeInTheDocument();
    workspace.badges.loading = false;
    workspace.badges.error = "Indexer unavailable";
    workspace.onRetryBadges = jest.fn();
    rerender(view());
    const region = within(screen.getByRole("region", {name:"Achievements"}));
    fireEvent.click(region.getByRole("button", {name:"Retry"}));
    expect(workspace.onRetryBadges).toHaveBeenCalledTimes(1);
    expect(region.queryByText("No claimed platform badges.")).not.toBeInTheDocument();
    workspace.badges.error = null;
    rerender(view());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", {name:"View First Submission badge"}));
    expect(screen.getByRole("dialog", {name:"First Submission"})).toBeInTheDocument();
    workspace.access = "denied";
    rerender(view());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText("Badge claimed")).not.toBeInTheDocument();
  });
});
