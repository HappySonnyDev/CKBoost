import "@testing-library/jest-dom";
import {act, fireEvent, render, screen, within} from "@testing-library/react";
import type {ReactNode} from "react";
import {RevampThemeProvider} from "../theme";
import Link from "next/link";
import {ProfileWorkspace, profileClaimedBadges, type ProfileResource, type ProfileWorkspaceProps} from "../profile-workspace";

jest.mock("next/link", () => ({__esModule: true, default: ({children, href}: {children: ReactNode; href: string}) => <a href={href}>{children}</a>}));

const resource = <T,>(data: T | null): ProfileResource<T> => ({data, loading: false, error: null});
const id = `0x${"12".repeat(32)}`;
function fixture(): ProfileWorkspaceProps {
  return {
    status: "ready", identity: {address: "ckt1q-full-test-wallet-address", lockHash: `0x${"ab".repeat(32)}`, userTypeId: id, displayName: "Fiber Builder", lastActiveAt: Date.parse("2026-11-18T01:18:00Z"), verifiedTelegram: true}, roleLabel: "Member",
    points: resource(1n), campaigns: resource({participated: [{id: "0xaa", title: "Zeta campaign", questsSubmitted: 2, pointsEarned: 9007199254740993n}, {id: "0xbb", title: "Alpha campaign", questsSubmitted: 1, pointsEarned: 9007199254740992n}], created: []}),
    activities: resource([{id: "response-one", campaignId: "0xaa", campaignTitle: "Zeta campaign", questId: 1, submittedAt: Date.parse("2026-11-18T01:18:00Z"), status: "pending"}, {id: "response-two", campaignId: "0xbb", campaignTitle: "Alpha campaign", questId: 0, submittedAt: Date.parse("2026-11-17T08:10:00Z"), status: "approved"}]),
    rewards: {data: null, loading: false, error: null}, achievements: resource([]), onTabChange: jest.fn(), onRetryPoints: jest.fn(), onRetryCampaigns: jest.fn(), onRetryActivities: jest.fn(), onRetryRewards: jest.fn(), onRetryAchievements: jest.fn(), onSaveName: jest.fn().mockResolvedValue(undefined),
  };
}
function deferred() {let resolve!: () => void, reject!: (value: unknown) => void; const promise = new Promise<void>((yes, no) => {resolve = yes; reject = no;}); return {promise, resolve, reject};}
function editName(value: string) {fireEvent.click(screen.getByRole("button", {name: "Edit display name"})); fireEvent.change(screen.getByRole("textbox", {name: "Display name"}), {target: {value}}); fireEvent.click(screen.getByRole("button", {name: "Save name"}));}

describe("pure profile workspace", () => {
  it("shows only supplied confirmed badges and the complete wallet/type identifiers", () => {
    const props = fixture(); render(<ProfileWorkspace {...props} />);
    expect(screen.getByRole("heading", {name: "My profile"})).toBeInTheDocument();
    expect(screen.getByText(props.identity!.address)).toBeInTheDocument(); expect(screen.getByText(id)).toBeInTheDocument();
    expect(screen.getByLabelText("Total points: 1")).toBeInTheDocument();
    expect(screen.getByText("No claimed badges yet.")).toBeInTheDocument(); expect(screen.queryByRole("img", {name: "Telegram Verification"})).not.toBeInTheDocument();
    expect(screen.getByRole("link", {name: "View claimable badges"})).toHaveAttribute("href", "/revamp/profile/badges");
  });

  it("uses the real known-badge assets while unknown claimed badges keep their names", () => {
    const props = fixture(); props.achievements = resource([{id: "telegram", name: "Telegram Verification"}, {id: "custom", name: "Community contributor"}]);
    render(<RevampThemeProvider><ProfileWorkspace {...props} /></RevampThemeProvider>);
    expect(screen.getByRole("img", {name: "Telegram Verification"})).toHaveAttribute("src", "/assets/revamp/profile-telegram-64.svg");
    expect(screen.getByText("Community contributor")).toBeInTheDocument(); expect(screen.queryByRole("img", {name: "First Submission"})).not.toBeInTheDocument();
  });

  it("distinguishes an unconfigured protocol from no claimed badges while preserving failure and retry", () => {
    const props=fixture(),{rerender}=render(<ProfileWorkspace {...props} achievementDefinitionsStatus="not-configured" />);
    expect(screen.getByText("No badges are configured for this protocol yet.")).toBeInTheDocument();
    expect(screen.queryByText("No claimed badges yet.")).not.toBeInTheDocument();
    expect(screen.queryByRole("img",{name:"Telegram Verification"})).not.toBeInTheDocument();
    rerender(<ProfileWorkspace {...props} achievementDefinitionsStatus="not-configured" achievements={{data:null,loading:false,error:"Badge proof unavailable"}} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Badge proof unavailable");
    expect(screen.queryByText("No badges are configured for this protocol yet.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Retry achievements"}));expect(props.onRetryAchievements).toHaveBeenCalledTimes(1);
    rerender(<ProfileWorkspace {...props} achievementDefinitionsStatus="ready" />);
    expect(screen.getByText("No claimed badges yet.")).toBeInTheDocument();
  });

  it("sorts actual rows without rounding bigint amounts and switches to the real empty created list", () => {
    render(<ProfileWorkspace {...fixture()} />); const table = screen.getByRole("table", {name: "Participated campaigns"});
    fireEvent.click(within(table).getByRole("button", {name: "Sort by points earned"}));
    expect(within(table).getAllByRole("row")[1]).toHaveTextContent("Alpha campaign");
    expect(within(table).getAllByRole("row")[2]).toHaveTextContent("9,007,199,254,740,993");
    expect(within(table).getByRole("columnheader", {name: /Points earned/})).toHaveAttribute("aria-sort", "ascending");
    fireEvent.click(within(table).getByRole("button", {name: "Sort by campaign"}));
    expect(within(table).getAllByRole("row")[1]).toHaveTextContent("Alpha campaign");
    fireEvent.click(screen.getByRole("button", {name: "Created (0)"})); expect(screen.getByText("No created campaigns yet.")).toBeInTheDocument();
  });

  it("keeps all public profile campaign headers sortable and long links intact on both lists", () => {
    const props = fixture(), title = "Campaign".repeat(18);
    const lists = props.campaigns.data!;
    lists.created = [...lists.participated, {id: "long", title, questsSubmitted: 3, pointsEarned: 200n}];
    render(<ProfileWorkspace {...props} publicView />);
    fireEvent.click(screen.getByRole("button", {name: "Created (3)"}));
    const table = within(screen.getByRole("table", {name: "Created campaigns"}));
    expect(table.getAllByRole("columnheader")).toHaveLength(3);
    expect(table.getAllByRole("button")).toHaveLength(3);
    expect(table.getByRole("link", {name: title})).toHaveAttribute("href", "/revamp/campaign/long");
    const sort = table.getByRole("button", {name: "Sort by quests submitted"});
    fireEvent.click(sort);
    fireEvent.click(sort);
    expect(sort.closest("th")).toHaveAttribute("aria-sort", "descending");
    expect(table.getAllByRole("row")[1]).toHaveTextContent(title);
    fireEvent.click(screen.getByRole("button", {name: "Participated (2)"}));
    expect(screen.getByRole("table", {name: "Participated campaigns"})).toBeInTheDocument();
  });

  it("selects lazy Rewards only on user navigation, supports keyboard tabs and retains accurate status links", () => {
    const props = fixture(); render(<ProfileWorkspace {...props} />); expect(props.onTabChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", {name: "Activities"})); expect(props.onTabChange).toHaveBeenCalledWith("activities");
    expect(screen.getByText("Under review")).toBeInTheDocument(); expect(screen.getByText("Approved")).toBeInTheDocument();
    expect(screen.getByRole("link", {name: "Zeta campaign · Quest 1"})).toHaveAttribute("href", "/revamp/campaign/0xaa?tab=quests");
    fireEvent.click(screen.getByRole("button", {name: "Sort by submitted time"}));
    expect(within(screen.getByRole("table", {name: "Contribution activity"})).getAllByRole("row")[1]).toHaveTextContent("Alpha campaign");
    fireEvent.keyDown(screen.getByRole("tab", {name: "Activities"}), {key: "ArrowRight"});
    expect(props.onTabChange).toHaveBeenLastCalledWith("rewards"); expect(screen.getByRole("tab", {name: "Rewards"})).toHaveFocus();
    expect(screen.getByText("Reward history has not been loaded.")).toBeInTheDocument(); expect(screen.queryByText("No reward transactions yet.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", {name: "Retry"})); expect(props.onRetryRewards).toHaveBeenCalledTimes(1);
  });

  it("lets a new wallet save Yuqi and keeps the editor open for blank input", async () => {
    const props = fixture(), save = jest.fn().mockResolvedValue(undefined);
    render(<ProfileWorkspace {...props} status="no-user" identity={{...props.identity!, userTypeId: null, displayName: null}} onSaveName={save} />);
    editName("   ");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a display name");
    expect(save).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("textbox", {name: "Display name"}), {target: {value: " Yuqi "}});
    fireEvent.click(screen.getByRole("button", {name: "Save name"}));
    expect(await screen.findByRole("heading", {name: "Yuqi"})).toBeInTheDocument();
    expect(save).toHaveBeenCalledWith("Yuqi");
    expect(screen.getByRole("button",{name:"Edit display name"})).toHaveFocus();
  });

  it("explains missing QA verification before requesting a name or signature", () => {
    const props = fixture(), save = jest.fn();
    render(<ProfileWorkspace {...props} status="no-user" identity={{...props.identity!, userTypeId: null, displayName: null}} onSaveName={save} nameSaveUnavailable />);
    const edit = screen.getByRole("button", {name: "Edit display name"});
    fireEvent.click(edit);
    expect(screen.getByText(/needs a profile verification service/)).toBeVisible();
    expect(screen.queryByText(/submit your first quest/)).toBeNull();
    expect(screen.queryByRole("button", {name: "Save name"})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", {name: "Close"}));
    expect(edit).toHaveFocus();
    expect(save).not.toHaveBeenCalled();
  });

  it("updates a name only after the actual save promise confirms and prevents duplicate saves", async () => {
    const pending = deferred(), props = fixture(); props.onSaveName = jest.fn(() => pending.promise); render(<ProfileWorkspace {...props} />);
    editName("  Confirmed Builder  "); fireEvent.click(screen.getByRole("button", {name: "Save name"}));
    expect(props.onSaveName).toHaveBeenCalledTimes(1); expect(props.onSaveName).toHaveBeenCalledWith("Confirmed Builder");
    expect(screen.getByRole("heading", {name: "Fiber Builder"})).toBeInTheDocument(); expect(screen.getByRole("button", {name: "Save name"})).toBeDisabled();
    await act(async () => pending.resolve()); expect(screen.getByRole("heading", {name: "Confirmed Builder"})).toBeInTheDocument(); expect(screen.getByText("Display name updated.")).toBeInTheDocument();
    expect(screen.getByRole("button",{name:"Edit display name"})).toHaveFocus();
  });

  it("does not steal focus when the user has left the editor during confirmation",async()=>{
    const pending=deferred(),props=fixture();
    render(<ProfileWorkspace {...props} onSaveName={()=>pending.promise}/>);
    editName("Yuqi");
    const other=screen.getByRole("button",{name:"Copy full wallet address"});
    other.focus();
    await act(async()=>pending.resolve());
    expect(other).toHaveFocus();
  });

  it("preserves the prior name on rejection and ignores late confirmation after account changes", async () => {
    const first = deferred(), props = fixture(); props.onSaveName = jest.fn(() => first.promise); const {rerender} = render(<ProfileWorkspace {...props} />);
    editName("Not confirmed"); await act(async () => first.reject(Error("Wallet request rejected")));
    expect(screen.getByRole("alert")).toHaveTextContent("Wallet request rejected"); expect(screen.getByRole("heading", {name: "Fiber Builder"})).toBeInTheDocument();
    const second = deferred(); props.onSaveName = jest.fn(() => second.promise); rerender(<ProfileWorkspace {...props} />);
    fireEvent.click(screen.getByRole("button", {name: "Save name"}));
    const other = {...props, identity: {...props.identity!, lockHash: `0x${"cd".repeat(32)}`, address: "ckt1q-other-wallet", displayName: "Other member", userTypeId: null}, status: "no-user" as const}; rerender(<ProfileWorkspace {...other} />);
    await act(async () => second.resolve()); expect(screen.getByRole("heading", {name: "Other member"})).toBeInTheDocument(); expect(screen.queryByRole("heading", {name: "Not confirmed"})).not.toBeInTheDocument(); expect(screen.queryByText("Display name updated.")).not.toBeInTheDocument();
  });

  it("copies full identifiers with readable feedback and reports unavailable clipboard", async () => {
    const props = fixture(), writeText = jest.fn().mockResolvedValue(undefined); Object.defineProperty(navigator, "clipboard", {configurable: true, value: {writeText}});
    render(<ProfileWorkspace {...props} />); await act(async () => fireEvent.click(screen.getByRole("button", {name: "Copy full wallet address"})));
    expect(writeText).toHaveBeenCalledWith(props.identity!.address); expect(screen.getByText("Wallet address copied.")).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole("button", {name: "Copy user type ID"}))); expect(writeText).toHaveBeenLastCalledWith(id);
    writeText.mockRejectedValueOnce(Error("Clipboard blocked")); await act(async () => fireEvent.click(screen.getByRole("button", {name: "Copy user type ID"}))); expect(screen.getByText("Clipboard blocked")).toBeInTheDocument();
  });

  it("distinguishes unknown/error balances from zero and exposes independent retry", () => {
    const props = fixture(); props.points = {data: null, loading: false, error: "Balance RPC unavailable"}; props.campaigns = {data: null, loading: true, error: null}; render(<ProfileWorkspace {...props} />);
    expect(screen.getByLabelText("Total points: —")).toBeInTheDocument(); expect(screen.getByText("Balance RPC unavailable")).toBeInTheDocument(); expect(screen.getByText("Loading campaigns…")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", {name: "Retry points"})); expect(props.onRetryPoints).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("No participated campaigns yet.")).not.toBeInTheDocument();
  });

  it("shows disconnected, loading, no-user and error states without sample content", () => {
    const props = fixture(), connect = jest.fn(), retry = jest.fn(); const {rerender} = render(<ProfileWorkspace {...props} status="disconnected" identity={null} onConnect={connect} />);
    fireEvent.click(screen.getByRole("button", {name: "Connect wallet"})); expect(connect).toHaveBeenCalledTimes(1); expect(screen.queryByRole("table")).not.toBeInTheDocument();
    rerender(<ProfileWorkspace {...props} status="loading" identity={null} />); expect(screen.getByRole("heading", {name: "Loading your profile…"})).toBeInTheDocument();
    rerender(<ProfileWorkspace {...props} status="error" identity={null} error="Unable to load profile" onRetry={retry} />); fireEvent.click(screen.getByRole("button", {name: "Retry profile"})); expect(retry).toHaveBeenCalledTimes(1);
    rerender(<ProfileWorkspace {...props} status="no-user" identity={{...props.identity!, userTypeId: null, displayName: null, lastActiveAt: null}} />); expect(screen.queryByText(/No on-chain profile yet/)).not.toBeInTheDocument(); expect(screen.getByText("Not created yet")).toBeInTheDocument(); expect(screen.queryByRole("button", {name: "Copy user type ID"})).not.toBeInTheDocument();
  });

  it("merges verified task claims with Points and session receipts once per transaction, including after reload", () => {
    const props = fixture();
    const claim = {id, transactionHash: id, campaignId: id, campaignTitle: "Mixed rewards", amount: 1n,
      explorerUrl: `https://pudge.explorer.nervos.org/transaction/${id}`, occurredAt: 123000};
    const ckb = `0x${"23".repeat(32)}`, udt = `0x${"34".repeat(32)}`;
    props.rewards = resource([{...claim, campaignTitle: "Points received"}]);
    props.confirmedClaims = [{...claim, campaignTitle: "Quest reward claimed", occurredAt: null}];
    props.taskClaimHistory = resource([
      {...claim, assetLabel: "points"},
      {...claim, id: ckb, transactionHash: ckb, amount: 10000000000n, assetLabel: "tCKB", amountLabel: "100 tCKB", explorerUrl: null},
      {...claim, id: udt, transactionHash: udt, assetLabel: "QAUDT", explorerUrl: null},
    ]);
    const {unmount} = render(<ProfileWorkspace {...props} />);
    function checkRows() {
      fireEvent.click(screen.getByRole("tab", {name: /Rewards/}));
      const history = within(screen.getByRole("table", {name: "Reward history"}));
      expect(history.getAllByRole("row")).toHaveLength(4);
      expect(history.getAllByText("Mixed rewards")).toHaveLength(3);
      for (const label of ["+100 tCKB", "+1 Point", "+1 QAUDT"]) expect(history.getByText(label)).toBeInTheDocument();
    }
    checkRows();
    unmount();
    render(<ProfileWorkspace {...props} confirmedClaims={undefined} />);
    checkRows();
  });

  it("reconciles delayed winner and task histories with Points and session receipts by transaction", () => {
    const props = fixture();
    const taskHash = "0x" + "42".repeat(32);
    const point = (hash: string) => ({
      id: hash, transactionHash: hash, campaignId: null, campaignTitle: "Points received",
      amount: 1n, explorerUrl: "https://pudge.explorer.nervos.org/transaction/" + hash, occurredAt: 123000,
    });
    const task = {...point(taskHash), campaignId: id, campaignTitle: "First quest", assetLabel: "points"};
    const winner = {...point(id), campaignId: id, campaignTitle: "Monthly results",
      amountLabel: "1 tCKB + 1 Point", rewardLabel: "1st place · Winner reward"};
    props.rewards = resource([point(id), point(taskHash)]);
    const {rerender} = render(<ProfileWorkspace {...props} confirmedClaims={[task]} />);
    fireEvent.click(screen.getByRole("tab", {name: /Rewards/}));
    const history = within(screen.getByRole("table", {name: "Reward history"}));
    expect(history.getAllByText("+1 Point")).toHaveLength(2);
    for (const local of [[task], undefined]) {
      rerender(<ProfileWorkspace {...props} confirmedClaims={local}
        taskClaimHistory={resource([task])} winnerClaimHistory={resource([winner])} />);
      expect(history.getAllByRole("row")).toHaveLength(3);
      expect(history.getByText("+1 tCKB + 1 Point").closest("tr")).toHaveTextContent("1st place");
      expect(history.getByText("+1 Point").closest("tr")).toHaveTextContent("Quest reward");
      for (const entry of [task, winner]) {
        expect(history.getByRole("link", {name: "View on explorer · " + entry.campaignTitle}))
          .toHaveAttribute("href", entry.explorerUrl);
      }
    }
  });

  it("keeps ranked and unranked winner rewards separate from task claims, including on partial failures", () => {
    const props = fixture();
    const tx = (byte: string, label: string) => {
      const hash = "0x" + byte.repeat(32);
      return {id: hash, transactionHash: hash, campaignId: id, campaignTitle: "Mixed rewards", amount: 5n,
        explorerUrl: "https://pudge.explorer.nervos.org/transaction/" + hash,
        occurredAt: 1712300000000, rewardLabel: label, assetLabel: "QAUDT"};
    };
    const winner = tx("56", "1st place · Winner reward");
    const unranked = {...tx("78", "Unranked · Winner reward"), amount: 100000000n, amountLabel: "1 tCKB", assetLabel: "tCKB"};
    props.rewards = resource([]);
    props.taskClaimHistory = resource([tx("34", "")]);
    props.winnerClaimHistory = resource([winner, unranked, winner]);
    props.onRetryWinnerHistory = jest.fn();
    const {rerender} = render(<ProfileWorkspace {...props} />);
    fireEvent.click(screen.getByRole("tab", {name: "Rewards"}));
    const history = within(screen.getByRole("table", {name: "Reward history"}));
    expect(history.getAllByRole("row")).toHaveLength(4);
    const time = history.getByText(/1st place · Winner reward/).closest("time");
    expect(time).toHaveAttribute("datetime", new Date(winner.occurredAt).toISOString());
    expect(time).toHaveAttribute("title", expect.stringMatching(/UTC[+-]/));
    expect(time).toHaveAttribute("aria-label", expect.stringMatching(/UTC[+-].*1st place · Winner reward/));
    expect(time).toHaveTextContent(/2024 · 1st place · Winner reward/);
    expect(history.getByText(/Unranked · Winner reward/).closest("tr")).toHaveTextContent("+1 tCKB");
    expect(history.getByText(/Quest reward/)).toBeInTheDocument();
    rerender(<ProfileWorkspace {...props} winnerClaimHistory={{loading:false, error:"Winner history unavailable", data:null}} />);
    expect(history.getAllByRole("row")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", {name:"Retry winner rewards"}));
    expect(props.onRetryWinnerHistory).toHaveBeenCalledTimes(1);
    expect(props.onRetryRewards).not.toHaveBeenCalled();
  });

  it("renders supplied rewards and claim actions but never promotes unsafe explorer links", () => {
    const props = fixture(); props.rewards = resource([{id: "reward-one", campaignId: null, campaignTitle: "Points received", amount: 1n, transactionHash: id, explorerUrl: "javascript:alert(1)", occurredAt: Date.parse("2026-11-18T01:18:00Z")}]); props.rewardsActions = <button>Open actual claims</button>;
    const {rerender} = render(<ProfileWorkspace {...props} />); fireEvent.click(screen.getByRole("tab", {name: "Rewards"}));
    expect(screen.getByText("+1 Point")).toBeInTheDocument(); expect(screen.getByText("Points received")).toBeInTheDocument(); expect(screen.getByRole("button", {name: "Open actual claims"})).toBeInTheDocument(); expect(screen.queryByRole("link", {name: /View on explorer/})).not.toBeInTheDocument();
    const safe = {...props, rewards: resource([{...props.rewards.data![0], explorerUrl: `https://pudge.explorer.nervos.org/transaction/${id}`}])}; rerender(<ProfileWorkspace {...safe} />);
    expect(screen.getByRole("link", {name: /View on explorer/})).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("keeps all assets on one explorer row per grant, independently of the Points history window", () => {
    const props = fixture();
    const url = (hash: string) => `https://testnet.explorer.nervos.org/transaction/${hash}`;
    const other = `0x${"ef".repeat(32)}`;
    props.rewards = resource([
      {id, transactionHash: id, explorerUrl: url(id), occurredAt: 30, campaignId: null, campaignTitle: "Points received", amount: 1n},
      {id: other, transactionHash: other, explorerUrl: url(other), occurredAt: 20, campaignId: null, campaignTitle: "Points received", amount: 9n},
    ]);
    const ckb = `0x${"aa".repeat(32)}`, token = `0x${"bb".repeat(32)}`;
    props.tipHistory = {loading: false, error: null, retry: jest.fn(), payments: [
      {transactionHash: ckb, occurredAt: 10, title: "Native payout", explorerUrl: url(ckb), amounts: [{kind: "ckb", id: "ckb", label: "100 CKB"}]},
      {transactionHash: id, occurredAt: 30, title: "Mixed payout", explorerUrl: url(id), amounts: [
        {kind: "points", id: "points", label: "1 Point"}, {kind: "udt", id: "token", label: "1 QAUDT"},
      ]},
      {transactionHash: token, occurredAt: 25, title: "Token payout", explorerUrl: url(token), amounts: [{kind: "udt", id: "token", label: "1 QAUDT"}]},
    ]};
    const {rerender} = render(<ProfileWorkspace {...props} />);
    fireEvent.click(screen.getByRole("tab", {name: "Rewards"}));
    const list = within(screen.getByRole("table", {name: "Reward history"})).getAllByRole("row").slice(1);
    expect(list).toHaveLength(4);
    expect(list[0]).toHaveTextContent("Mixed payout");
    expect(list[0]).toHaveTextContent("+1 Point");
    expect(list[0]).toHaveTextContent("+1 QAUDT");
    expect(within(list[0]).getByRole("link")).toHaveAttribute("href", url(id));
    expect(list[1]).toHaveTextContent("Token payout");
    expect(list[2]).toHaveTextContent("+9 Points");
    expect(list[3]).toHaveTextContent("+100 CKB");
    rerender(<ProfileWorkspace {...props} rewards={{loading: false, data: null, error: "Points unavailable"}} />);
    expect(screen.getByText("+1 Point")).toBeInTheDocument();
    expect(screen.getByText("Points unavailable")).toBeInTheDocument();
    rerender(<ProfileWorkspace {...props} tipHistory={{...props.tipHistory, payments: [], error: "Could not load tips"}} />);
    expect(screen.getByText("+1 Point")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", {name: "Retry community tips"}));
    expect(props.tipHistory.retry).toHaveBeenCalledTimes(1);
  });

  it("keeps claims separate from history and copies the full ID of the selected transaction", async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {configurable: true, value: {writeText}});
    const props = fixture();
    const tx = `0x${"4b".repeat(32)}`;
    props.rewardsActions = <Link href="/profile">Manage reward claims</Link>;
    props.rewardsDescription = "Positive Points changes within up to 20 matching wallet transactions.";
    props.rewards = resource([
      {id: "recent", campaignTitle: "Points received", campaignId: null, amount: 9007199254740993n, transactionHash: tx,
        explorerUrl: `https://testnet.explorer.nervos.org/transaction/${tx}`, occurredAt: Date.UTC(2026, 11, 16, 8, 14)},
      {id: "other", campaignTitle: "Build on CKB", campaignId: "a/b", amount: 1n, transactionHash: id, explorerUrl: "https://user:pass@example.com/", occurredAt: null},
    ]);
    render(<ProfileWorkspace {...props} />);
    fireEvent.click(screen.getByRole("tab", {name: "Rewards"}));
    expect(screen.getByRole("heading", {name: "Available to claim"})).toBeInTheDocument();
    expect(screen.getByRole("link", {name: "Manage reward claims"})).toHaveAttribute("href", "/profile");
    expect(screen.queryByText(/caught up|all claimed/i)).not.toBeInTheDocument();
    const history = within(screen.getByRole("table", {name: "Reward history"}));
    expect(history.getAllByRole("columnheader").map(h => h.textContent)).toEqual(["Source", "Rewards", "Transaction ID"]);
    expect(history.queryByRole("link", {name: "Points received"})).not.toBeInTheDocument();
    expect(history.getByRole("link", {name: "Build on CKB"})).toHaveAttribute("href", "/revamp/campaign/a%2Fb");
    expect(history.getByText("+9,007,199,254,740,993 Points")).toBeInTheDocument();
    expect(history.getByText(/UTC[+-]/)).toBeInTheDocument();
    expect(history.getAllByRole("link", {name: /View on explorer/})).toHaveLength(1);
    expect(history.getByTitle(tx)).toHaveTextContent("0x4b4b4b…4b4b4b");
    await act(async () => fireEvent.click(history.getByRole("button", {name: "Copy transaction ID for Points received"})));
    expect(writeText).toHaveBeenCalledWith(tx);
    expect(screen.getByText("Transaction ID copied.")).toBeInTheDocument();
    const info = history.getByRole("button", {name: "About reward history"});
    fireEvent.click(info);
    expect(info).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(info.getAttribute("aria-controls")!)).toHaveTextContent(props.rewardsDescription);
    fireEvent.keyDown(info, {key: "Escape"});
    expect(info).toHaveAttribute("aria-expanded", "false");
  });

  it("never infers a claim state or fabricates a reference from an incomplete or empty history", () => {
    const props = fixture();
    props.rewards = resource([{id, campaignTitle: "", campaignId: null, amount: -1n, transactionHash: null, explorerUrl: null, occurredAt: null}]);
    props.rewardsActions = <Link href="/profile">Manage reward claims</Link>;
    const {rerender} = render(<ProfileWorkspace {...props}/>);
    fireEvent.click(screen.getByRole("tab", {name: "Rewards"}));
    expect(screen.getByText("Source unavailable")).toBeInTheDocument();
    expect(screen.getByText("Time unavailable")).toBeInTheDocument();
    expect(screen.getByText("Transaction reference unavailable")).toBeInTheDocument();
    expect(screen.getByText("-1 Point")).toBeInTheDocument();
    expect(screen.queryByRole("button", {name: /Copy transaction ID/})).not.toBeInTheDocument();
    rerender(<ProfileWorkspace {...props} rewards={resource([])} />);
    expect(screen.getByText("No reward transactions yet.")).toBeInTheDocument();
    expect(screen.queryByText(/caught up|all claimed|nothing to claim/i)).not.toBeInTheDocument();
  });
});

describe("confirmed badge history", () => {
  const first = {id:"registry:1", title:"First Submission", claimed:true, claimedAt:Date.UTC(2026,11,16,7,48),
    classification:"first-submission" as const, metadataNeventId:"", description:null, image:{kind:"none" as const}, claimable:false};
  const telegram = {...first, id:"registry:0", title:"Telegram Verification", classification:"telegram-verification" as const, claimedAt:null};

  it("uses the same milestone order as Claimed without merging or reordering custom badges", () => {
    const custom = {...first, id:"extra-a", title:"Contribution", classification:"other" as const};
    const badges = profileClaimedBadges([custom, first, {...custom, id:"extra-b"}, telegram]);
    expect(badges.map(b => b.id)).toEqual([telegram.id, first.id, "extra-a", "extra-b"]);
    expect(badges[0].claimedAt).toBeNull();
    expect(badges[1].claimedAt).toBe(first.claimedAt);
  });

  it("uses First Quest Win artwork and adds a separately verified earned time to an open history", () => {
    const win = {...first, id:"registry:2", title:"First Quest Win", classification:"first-quest-win" as const};
    const props = fixture();
    const view = (earnedAt?:number) => <RevampThemeProvider><ProfileWorkspace {...props}
      achievements={resource(profileClaimedBadges([first, {...win, earnedAt}]))}/></RevampThemeProvider>;
    const {rerender} = render(view());
    const button = screen.getByRole("button",{name:"View First Quest Win badge"});
    expect(button.querySelector("img")).toHaveAttribute("src","/assets/revamp/reward-profile-first-win.svg");
    fireEvent.click(button);
    const dialog = screen.getByRole("dialog",{name:win.title});
    expect(dialog.querySelector("img")).toHaveAttribute("src","/assets/revamp/reward-profile-first-win.svg");
    expect(dialog).toHaveTextContent("Awarded when you win your first quest.");
    expect(within(dialog).queryByText("Earned")).not.toBeInTheDocument();
    rerender(view(Date.UTC(2026,10,19)));
    expect(within(dialog).getByText("Earned").nextElementSibling).toHaveTextContent(/Nov.*2026/);
    expect(within(dialog).getByText("Claimed").nextElementSibling).toHaveTextContent(/Dec.*2026/);
  });

  it("only opens confirmed history, without estimating a separate earned time or publishing another action", async () => {
    const props = fixture();
    props.achievements = resource(profileClaimedBadges([first, {...telegram, claimed:false}]));
    const connected = (data: ProfileWorkspaceProps) => <RevampThemeProvider><ProfileWorkspace {...data}/></RevampThemeProvider>;
    const {rerender} = render(connected(props));
    expect(screen.queryByRole("img", {name:telegram.title})).not.toBeInTheDocument();
    const trigger = screen.getByRole("button", {name:"View First Submission badge"});
    fireEvent.click(trigger);
    const dialog = within(await screen.findByRole("dialog", {name:first.title}));
    expect(dialog.getByText("Claimed").nextElementSibling).toHaveTextContent(/2026.*\(UTC[+-]\d\d:\d\d\)/);
    expect(dialog.queryByText("Earned")).not.toBeInTheDocument();
    expect(dialog.queryByRole("button")).not.toBeInTheDocument();
    rerender(connected({...props, identity:{...props.identity!, lockHash:"other-user"}}));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", {name:"View First Submission badge"}));
    rerender(connected({...props, achievements:{...props.achievements, loading:true}}));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("img", {name:first.title})).not.toBeInTheDocument();
  });

  it("shows a single read-only badge with missing time and no claim link on a public profile", async () => {
    const props = fixture();
    props.achievements = resource(profileClaimedBadges([telegram, first]));
    render(<RevampThemeProvider><ProfileWorkspace {...props} publicView/></RevampThemeProvider>);
    expect(screen.queryByRole("link",{name:"View claimable badges"})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", {name:"View First Submission badge"}));
    fireEvent.click(screen.getByRole("button", {name:"View Telegram Verification badge"}));
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    const dialog = await screen.findByRole("dialog",{name:telegram.title});
    expect(within(dialog).getByText("Unavailable")).toBeInTheDocument();
    expect(within(dialog).queryByText("Earned")).not.toBeInTheDocument();
    fireEvent.keyDown(dialog,{key:"Escape"});
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

it("keeps the owner's verification link inside isolated QA and removes it once verified", () => {
  jest.replaceProperty(process, "env", {...process.env, NEXT_PUBLIC_CKBOOST_ISOLATED_QA:"1"});
  const props = fixture();
  const unverified = {...props.identity!, verifiedTelegram:false};
  const show = (identity:typeof unverified, publicView=false) => <RevampThemeProvider>
    <ProfileWorkspace {...props} identity={identity} publicView={publicView}/>
  </RevampThemeProvider>;
  try {
    const view = render(show(unverified));
    expect(screen.getByRole("link", {name:"Verify identity"})).toHaveAttribute("href", "/revamp/profile/identity");
    view.rerender(show(unverified, true));
    expect(screen.queryByRole("link", {name:"Verify identity"})).toBeNull();
    view.rerender(show({...unverified,verifiedTelegram:true}));
    expect(screen.queryByRole("link", {name:"Verify identity"})).toBeNull();
  } finally { jest.restoreAllMocks(); }
});

it("edits only the current wallet avatar and offers verification only to the owner", async () => {
  const props = fixture();
  const identity = {...props.identity!,verifiedTelegram:false};
  const key = "ckboost:profile-avatar:"+identity.lockHash;
  const profile = (item:typeof identity,publicView=false) => <RevampThemeProvider>
    <ProfileWorkspace {...props} identity={item} publicView={publicView}/>
  </RevampThemeProvider>;
  const view=render(profile(identity));
  try {
    expect(screen.getByRole("link",{name:"Verify identity"})).toHaveAttribute("href","/identity");
    fireEvent.click(screen.getByRole("button",{name:"Edit avatar"}));
    const dialog=within(await screen.findByRole("dialog",{name:"Edit avatar"}));
    expect(dialog.queryByRole("textbox")).toBeNull();
    expect(dialog.getByRole("button",{name:"Upload image"})).toBeEnabled();
    fireEvent.click(dialog.getByRole("button",{name:"Ren"}));
    fireEvent.click(dialog.getByRole("button",{name:"Save avatar"}));
    expect(screen.getByRole("button",{name:"Edit avatar"}).querySelector("img")).toHaveAttribute("src","/assets/revamp/onboarding/ren-bob-cut.svg");
    view.rerender(profile({...identity,lockHash:"0x"+"bc".repeat(32)}));
    expect(screen.getByRole("button",{name:"Edit avatar"}).querySelector("img")).toBeNull();
    view.rerender(profile(identity,true));
    expect(screen.queryByRole("button",{name:"Edit avatar"})).toBeNull();
    expect(screen.queryByRole("link",{name:"Verify identity"})).toBeNull();
  } finally {localStorage.removeItem(key);}
});
