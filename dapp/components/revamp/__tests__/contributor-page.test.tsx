import "@testing-library/jest-dom";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { useContributorCampaign } from "@/lib/revamp/contributor-hooks";
import { ContributorCampaignPage } from "../contributor-page";

const campaignId = "0x" + "c".repeat(64);
const viewerId = "0x" + "b".repeat(64);
const mockPath = "/revamp/campaign/" + campaignId;
const mockPush = jest.fn();
let mockSearch: URLSearchParams;

jest.mock("next/navigation", () => ({
  useRouter: () => ({push: mockPush}),
  usePathname: () => mockPath,
  useSearchParams: () => mockSearch,
}));
jest.mock("@/lib/revamp/contributor-hooks", () => ({useContributorCampaign: jest.fn(), useContributorSubmit: jest.fn()}));
jest.mock("@/lib/revamp/reviewer-access-code", () => ({reviewerPermissionsEnabled: () => false}));
jest.mock("@/lib/revamp/campaign-rewards", () => ({buildCampaignRewards: () => []}));
jest.mock("@ckb-ccc/connector-react", () => ({ccc: {hexFrom: (value: string) => value, numFrom: (value: number) => BigInt(value)}}));
jest.mock("ssri-ckboost/types", () => ({}));
jest.mock("@/lib/ckb/campaign-cells", () => ({}));
jest.mock("@/lib/ckb/protocol-cells", () => ({}));
jest.mock("@/lib/ckb/user-cells", () => ({}));
jest.mock("@/lib/services/user-service", () => ({}));
jest.mock("@/lib/utils/campaign-utils", () => ({}));
jest.mock("@/lib/utils/endorser-resolver", () => ({}));
jest.mock("../site-shell", () => ({RevampSiteShell: ({children}: {children: React.ReactNode}) => <>{children}</>}));
jest.mock("../contributor-transaction", () => ({ContributorTransactionDock: () => null}));
jest.mock("../contributor-rich-text", () => ({ContributorRichText: () => null}));
jest.mock("../contributor-quest", () => ({
  ContributorQuest: ({quest, expanded}: {quest:{quest_id:number};expanded:boolean}) =>
    <button aria-expanded={expanded}>Quest {quest.quest_id}</button>,
}));

type Phase = "upcoming" | "active" | "ending-soon" | "completed";
type CampaignState = ReturnType<typeof useContributorCampaign>;

function snapshot(phase: Phase, submitted: number[], accepted: number[] = [], overrides: Partial<CampaignState> = {}) {
  const now = Date.now(), day = 86400000;
  const quests = [0, 7].map(id => ({
    quest_id: id, accepted_submission_user_type_ids: accepted.includes(id) ? [viewerId] : [],
  }));
  const state = {
    campaign: {
      typeId: campaignId, title: "Test", rules: [], categories: [], difficulty: "easy", quests,
      staff_lock_hash_vec: [], endorser_lock_hash: viewerId,
      startDate: new Date(now + (phase === "upcoming" ? day : -3 * day)).toISOString(),
      endDate: new Date(now + (phase === "completed" ? -day : phase === "ending-soon" ? day : 3 * day)).toISOString(),
    },
    protocol: {protocol_config: {admin_lock_hash_vec: []}, campaigns_approved: [campaignId], endorsers_whitelist: []},
    identity: {
      lockHash: "0x" + "a".repeat(64), userTypeId: viewerId,
      user: {submission_records: [
        {campaign_type_id: viewerId, quest_id: 0},
        {campaign_type_id: campaignId, quest_id: 9},
        ...submitted.map(quest_id => ({campaign_type_id: campaignId, quest_id})),
      ]},
    },
    signer: {}, eligible: true, quests, contentErrors: {}, ...overrides,
  } as unknown as CampaignState;
  jest.mocked(useContributorCampaign).mockReturnValue(state);
  return state;
}

beforeEach(() => {
  mockSearch = new URLSearchParams("source=home");
  mockPush.mockClear();
});

const page = <ContributorCampaignPage campaignTypeId={campaignId}/>;
const action = () => within(screen.getByRole("complementary", {name: "Campaign details"})).getByRole("button");

it("uses the verified organizer for Created by and ignores legacy endorsement placeholders", () => {
  const hash = (letter: string) => "0x" + letter.repeat(64);
  const connected = (id: string) => "0x4c0000000c0000002c000000" + id.slice(2) + hash("9").slice(2);
  const owner = hash("f");
  const base = snapshot("active", []);
  const state = {
    ...base,
    campaign: {
      ...base.campaign, endorserName: "Unnamed Endorser",
      cell: {cellOutput: {
        lock: {hashType: "type", codeHash: hash("3"), args: connected(owner)},
        type: {hashType: "type", codeHash: hash("4"), args: connected(campaignId)},
      }},
    },
    protocolCell: {cellOutput: {type: {hash: () => hash("9")}, lock: {hashType: "type"}}},
    protocol: {
      ...base.protocol,
      protocol_config: {admin_lock_hash_vec: [], script_code_hashes: {
        ckb_boost_campaign_type_code_hash: hash("4"), ckb_boost_protocol_lock_code_hash: hash("3"),
      }},
      endorsers_whitelist: [
        {endorser_lock_hash: viewerId, endorser_name: "Different endorser"},
        {endorser_lock_hash: owner, endorser_name: "  "},
      ],
    },
  } as unknown as CampaignState;
  jest.mocked(useContributorCampaign).mockReturnValue(state);
  render(page);
  expect(screen.getByText("Unnamed organizer")).toHaveAttribute("title", "Organizer lock hash: " + owner);
  expect(screen.queryByText("Unnamed Endorser")).not.toBeInTheDocument();
  expect(screen.queryByText("Different endorser")).not.toBeInTheDocument();
});

it.each<[Phase, number[], number[], string, string, number]>([
  ["upcoming", [], [], "View quests", "secondary", 0],
  ["active", [], [], "Start quest", "primary", 0],
  ["active", [0, 0], [], "Continue on quest", "primary", 7],
  ["active", [0, 7], [], "View my submissions", "secondary", 0],
  ["completed", [], [], "View quests", "secondary", 0],
  ["completed", [7], [], "View my submissions", "secondary", 7],
  ["ending-soon", [], [0], "Continue on quest", "primary", 7],
  ["active", [7], [0], "View my submissions", "secondary", 0],
])("%s with submissions %j and acceptances %j opens the appropriate quest", (phase, submitted, accepted, label, variant, target) => {
  snapshot(phase, submitted, accepted);
  const {rerender} = render(page);
  expect(action()).toHaveAccessibleName(label);
  expect(action()).toHaveAttribute("data-variant", variant);
  fireEvent.click(action());
  expect(mockPush).toHaveBeenCalledWith(mockPath + "?source=home&tab=quests", {scroll: false});
  mockSearch = new URLSearchParams("source=home&tab=quests");
  rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
  expect(screen.getByRole("button", {name: "Quest " + target})).toHaveAttribute("aria-expanded", "true");
  expect(screen.queryByRole("button", {name: label})).toBeNull();
});

it("shows only the neutral action during a wallet switch or account read failure", () => {
  snapshot("active", [0, 7]);
  const {rerender} = render(page);
  expect(action()).toHaveAccessibleName("View my submissions");
  for (const overrides of [{accountLoading: true}, {accountError: "offline"}]) {
    snapshot("active", [0, 7], [], overrides);
    rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
    expect(action()).toHaveAccessibleName("View quests");
  }
  snapshot("active", [], [], {identity: null, signer: undefined});
  rerender(<ContributorCampaignPage campaignTypeId={campaignId}/>);
  expect(action()).toHaveAccessibleName("Start quest");
});
