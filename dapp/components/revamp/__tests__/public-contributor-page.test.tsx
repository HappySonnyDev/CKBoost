import "@testing-library/jest-dom";
import type {ReactNode} from "react";
import {fireEvent, render, screen} from "@testing-library/react";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {ccc} from "@ckb-ccc/connector-react";
import {ConnectedTypeID, ProtocolData, UserData} from "ssri-ckboost/types";
import {adminUsersFixture, userHash as h} from "@/lib/revamp/__tests__/admin-users-fixtures";
import {adminCampaignsFixture} from "@/lib/revamp/__tests__/admin-campaigns-fixtures";
import {readProfileMintEvidence, readPublicContributors} from "@/lib/revamp/public-leaderboard-model";
import {publicLeaderboardKey, publicTippingKey} from "@/lib/revamp/public-read-keys";
import {readProfileIdentity, readProfileRewards} from "@/lib/revamp/profile-model";
import {resolvePublicWallet} from "@/lib/revamp/public-wallet";
import {useProfileTipGrants} from "@/lib/revamp/use-profile-tip-grants";
import {usePublicProtocol} from "@/lib/revamp/use-public-protocol";
import {PublicContributorPage} from "../public-contributor-page";
import {RevampThemeProvider} from "../theme";

jest.mock("next/link", () => ({__esModule: true, default: ({children, href}: {children: ReactNode; href: string}) => <a href={href}>{children}</a>}));
jest.mock("../site-shell", () => ({RevampSiteShell: ({children}: {children: ReactNode}) => children}));
jest.mock("../personal-tip", () => ({ProfileTipButton: () => null}));
jest.mock("@ckb-ccc/connector-react", () => ({ccc: {...jest.requireActual("@ckb-ccc/core"), useCcc: () => ({})}}));
jest.mock("@/lib/revamp/use-header-account", () => ({useHeaderAccount: () => ({isConnected: false})}));
jest.mock("@/lib/revamp/use-public-protocol", () => ({usePublicProtocol: jest.fn()}));
jest.mock("@/lib/revamp/public-leaderboard-model", () => ({readPublicContributors: jest.fn(), readProfileMintEvidence: jest.fn()}));
jest.mock("@/lib/revamp/public-wallet", () => ({resolvePublicWallet: jest.fn()}));
jest.mock("@/lib/revamp/use-profile-tip-grants", () => ({useProfileTipGrants: jest.fn()}));
jest.mock("@/lib/revamp/profile-model", () => ({
  ...jest.requireActual("@/lib/revamp/profile-model"), readProfileIdentity: jest.fn(),
  readProfilePoints: async () => 1n, readProfileRewards: jest.fn(),
}));
jest.mock("@/lib/revamp/profile-badges", () => ({readProfileBadges: async () => ({badges: [], definitionsStatus: "ready"})}));
jest.mock("@/lib/revamp/personal-tip-transactions", () => ({personalTipAssets: () => [], readPersonalTipHistory: async () => []}));

const explorerUrl = `https://testnet.explorer.nervos.org/transaction/${h("d")}`;

function showProfile(registered = true, fixture = adminUsersFixture()) {
  const {scope, targetLock: lock, targetAddress} = fixture;
  const lockHash = lock.hash(), address = targetAddress.toString(), name = registered ? "Translator" : null;
  const userTypeId = registered ? h("c") : null;
  jest.mocked(usePublicProtocol).mockReturnValue({scope, loading: false, error: null, refresh: jest.fn()});
  jest.mocked(readPublicContributors).mockResolvedValue(registered
    ? new Map([[lockHash, {lockHash, lock, address, name, userTypeId, telegram: false, submissions: []}]]) : new Map());
  if (!registered) jest.mocked(readProfileMintEvidence).mockResolvedValue({
    mints: [{lockHash, lock, at: 123, transactionHash: h("a"), amount: 1n}],
    people: new Map(),
  });
  jest.mocked(readProfileIdentity).mockImplementation(async viewed => ({
    address: viewed.address, lockHash: viewed.lockHash, displayName: name, userTypeId,
    user: registered ? UserData.decode(fixture.userCell().outputData) : null, userCell: null,
    lastActiveAt: null, verifiedTelegram: false,
  }));
  const onTabChange = jest.fn();
  jest.mocked(useProfileTipGrants).mockImplementation(viewed => ({
    onTabChange, history: viewed?.lockHash === lockHash ? {error: null, loading: false, retry: jest.fn(), payments: [{
      title: "Community translation", occurredAt: 123, transactionHash: h("d"), explorerUrl,
      amounts: [{kind: "udt", id: h("b"), label: "12 QAUDT"}],
    }]} : undefined,
  }));
  const client = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: 0}}});
  render(<QueryClientProvider client={client}><RevampThemeProvider>
    <PublicContributorPage lockHash={lockHash} />
  </RevampThemeProvider></QueryClientProvider>);
  return {lock, lockHash, address, onTabChange, client, scope};
}

beforeEach(() => { jest.resetAllMocks(); jest.mocked(readProfileRewards).mockResolvedValue([]); });

it("keeps only the approved namesake in both tabs, totals and quest history without changing wallet Points", async () => {
  const f = adminCampaignsFixture(), hidden = h("e");
  f.scope.protocol.campaigns_approved = [f.campaignId];
  f.protocolCell.outputData = ccc.hexFrom(ProtocolData.encode(f.scope.protocol));
  f.data.submission_records.push({...f.data.submission_records[0], campaign_type_id: hidden});
  const other = f.campaignCell.clone();
  other.cellOutput.type!.args = ccc.hexFrom(ConnectedTypeID.encode({type_id: hidden, connected_key: f.scope.protocolHash}));
  other.outPoint.txHash = h("f");
  f.client.findCellsPaged = jest.fn().mockResolvedValue({cells: [other, f.campaignCell], lastCursor: "done"});
  jest.mocked(readProfileMintEvidence).mockResolvedValue({mints: [], people: new Map()});
  showProfile(true, f);
  expect(await screen.findByRole("button", {name: "Participated (1)"})).toBeVisible();
  const approvedUrl = `/revamp/campaign/${f.campaignId}`;
  expect(screen.getByRole("link", {name: "Actual Campaign"})).toHaveAttribute("href", approvedUrl);
  fireEvent.click(screen.getByRole("button", {name: "Created (1)"}));
  expect(screen.getByRole("link", {name: "Actual Campaign"})).toHaveAttribute("href", approvedUrl);
  for (const label of ["Created", "Participated", "Quests"]) {
    expect(screen.getByText(label, {selector: "dt"}).nextElementSibling).toHaveTextContent("1");
  }
  expect(screen.getByLabelText("Total points: 1")).toBeVisible();
  fireEvent.click(screen.getByRole("tab", {name: "Activities"}));
  expect(screen.getByRole("button", {name: /Quest submitted.*Actual Campaign/})).toBeVisible();
  expect(screen.getByRole("button", {name: /Tip received.*Community translation/})).toBeVisible();
});

it("opens a registered contributor's Rewards without scanning the leaderboard", async () => {
  const {onTabChange} = showProfile();
  const tab = await screen.findByRole("tab", {name: "Rewards"});
  expect(readProfileRewards).not.toHaveBeenCalled();
  fireEvent.click(tab);
  expect(onTabChange).toHaveBeenCalledWith("rewards");
  expect(await screen.findByText("+12 QAUDT")).toBeInTheDocument();
  expect(readProfileRewards).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("link", {name: /View on explorer/})).toHaveAttribute("href", explorerUrl);
  expect(readProfileMintEvidence).not.toHaveBeenCalled();
  expect(resolvePublicWallet).not.toHaveBeenCalled();
});

it("reuses a verified leaderboard without fetching Points again when opening Activities", async () => {
  const {client, scope, lock, lockHash} = showProfile();
  const tab = await screen.findByRole("tab", {name: "Activities"});
  const key = [...publicLeaderboardKey(scope), "history"];
  client.setQueryData(key, {
    mints: [{lockHash, lock, at: 123, transactionHash: h("a"), amount: 7n}],
    people: client.getQueryData([...publicTippingKey(scope), "people"]),
  });
  fireEvent.click(tab);
  expect(await screen.findByText("+7 points")).toBeInTheDocument();
  expect(readProfileRewards).not.toHaveBeenCalled();
  expect(readProfileMintEvidence).not.toHaveBeenCalled();
});

it("keeps the verified community payout in Activities when the Points scan fails", async () => {
  jest.mocked(readProfileMintEvidence).mockRejectedValue(new Error("Ranking unavailable"));
  const {onTabChange, client, scope} = showProfile();
  fireEvent.click(await screen.findByRole("tab", {name: "Activities"}));
  expect(onTabChange).toHaveBeenCalledWith("activities");
  expect(await screen.findByText(/Points activity unavailable/)).toBeInTheDocument();
  const people = client.getQueryData([...publicTippingKey(scope), "people"]);
  expect(people).toBeInstanceOf(Map);
  expect(jest.mocked(readProfileMintEvidence).mock.calls[0][2]).toBe(people);
  expect(screen.getByRole("button", {name: /Tip received.*Community translation.*12 QAUDT/})).toBeInTheDocument();
  expect(screen.queryByText("No activity yet.")).not.toBeInTheDocument();
});

it("recovers an unregistered recipient's full wallet from mint evidence", async () => {
  const {lock, lockHash, address} = showProfile(false);
  expect(await screen.findByText(address)).toBeInTheDocument();
  expect(readProfileMintEvidence).toHaveBeenCalledTimes(1);
  expect(readProfileIdentity).toHaveBeenCalledWith(expect.objectContaining({lockHash, walletLock: lock, address}), expect.any(AbortSignal));
  expect(resolvePublicWallet).not.toHaveBeenCalled();
});
