import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ccc } from "@ckb-ccc/connector-react";
import { readPublishedPool } from "@/lib/revamp/campaign-results";
import { useRevampCampaignCover } from "@/lib/revamp/use-campaign-cover";
import { buildCampaignRewards } from "@/lib/revamp/campaign-rewards";
import type { CampaignDisplay } from "@/lib/utils/campaign-utils";
import { RevampCampaignCard } from "../campaign-card";

jest.mock("@/lib/revamp/use-campaign-cover", () => ({ useRevampCampaignCover: jest.fn() }));
jest.mock("@/lib/revamp/campaign-rewards", () => ({ buildCampaignRewards: jest.fn() }));
jest.mock("@/lib/revamp/reward-qa-scope", () => ({ REWARD_QA_PROTOCOL:"independent" }));
jest.mock("@/lib/revamp/campaign-results", () => ({ readPublishedPool:jest.fn() }));

const NOW = Date.parse("2026-11-18T08:00:00Z");
const HOUR = 60 * 60 * 1000;
const FULL_ID = `0x${"ab".repeat(32)}`;
const DEFAULT_COVER = "/assets/revamp/campaign-cover.svg";

function campaign(overrides: Partial<CampaignDisplay> = {}): CampaignDisplay {
  // The card consumes a view model. Unused on-chain fields stay outside this
  // fixture; the real decoder and reward adapter have their own focused tests.
  return {
    id: "0xababab",
    typeId: FULL_ID,
    typeHash: `0x${"cd".repeat(32)}`,
    title: "Build on CKB",
    shortDescription: "Complete a tutorial and share what you learned.",
    categories: ["Development", "Education"],
    difficulty: "easy",
    metadata: { image_url: "https://example.com/cover.png" },
    startDate: new Date(NOW - 10 * HOUR).toISOString(),
    endDate: new Date(NOW + 72 * HOUR).toISOString(),
    status: "completed",
    isExpired: true,
    quests: [],
    questsCount: 10,
    questsCompleted: 10,
    ...overrides,
  } as CampaignDisplay;
}

function artwork(container: HTMLElement): HTMLImageElement {
  const image = container.querySelector("img");
  if (!image) throw new Error("Expected campaign artwork");
  return image;
}

beforeEach(() => {
  jest.mocked(useRevampCampaignCover).mockImplementation(source => ({ src: source ?? null, isLoading: false, ref: {current: null} }));
  jest.mocked(buildCampaignRewards).mockReturnValue([]);
  jest.clearAllMocks();
});

describe("revamp campaign card", () => {
  it("uses early results without a duplicate read and avoids offering Join when the check is unresolved", () => {
    const view=campaign();
    const card=(earlyPublication?:"checking"|"confirmed"|"unavailable")=>
      <RevampCampaignCard campaign={{...view,earlyPublication}} now={NOW}/>;
    const page=render(card("checking"));
    expect(screen.getByRole("link",{name:/^View campaign/})).toBeVisible();
    page.rerender(card("unavailable"));
    expect(screen.getByRole("link",{name:/^View campaign/})).toBeVisible();
    page.rerender(card("confirmed"));
    expect(screen.getByText("Concluded")).toBeVisible();
    expect(screen.getByText("Time elapsed")).toBeVisible();
    expect(screen.getByText("Scheduled end")).toBeVisible();
    expect(screen.getByRole("link",{name:/^View results/})).toHaveAttribute("href",`/revamp/campaign/${FULL_ID}?tab=results`);
    page.rerender(card());
    expect(screen.getByRole("link",{name:/^Join campaign/})).toBeVisible();
    expect(readPublishedPool).not.toHaveBeenCalled();
  });

  it("only links to Results for a verified publication, and drops it on campaign or scope changes", async () => {
    const saved = process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
    process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = "1";
    try {
      const read = jest.mocked(readPublishedPool);
      read.mockResolvedValueOnce({} as NonNullable<Awaited<ReturnType<typeof read>>>).mockRejectedValueOnce(Error("offline"));
      const publication = {
        client:{addressPrefix:"ckt"} as ccc.Client,
        protocol:{cellOutput:{type:{hash:()=>"independent"}}} as unknown as ccc.Cell,
      };
      const view = campaign({cell:{} as ccc.Cell});
      const {rerender} = render(<RevampCampaignCard campaign={view} now={NOW} publication={publication} />);
      expect(read).not.toHaveBeenCalled();
      const ended = NOW + 73 * HOUR;
      rerender(<RevampCampaignCard campaign={view} now={ended} publication={publication} />);
      expect(screen.getByText("Submissions closed")).toBeVisible();
      expect(screen.getByRole("link")).toHaveAttribute("href", `/revamp/campaign/${FULL_ID}`);
      expect(await screen.findByText("Concluded")).toBeVisible();
      expect(screen.getByRole("link", {name:/^View results/})).toHaveAttribute("href", `/revamp/campaign/${FULL_ID}?tab=results`);
      const next = campaign({...view, typeId:"second"});
      rerender(<RevampCampaignCard campaign={next} now={ended} publication={publication} />);
      expect(screen.getByRole("link", {name:/^View campaign/})).toHaveAttribute("href","/revamp/campaign/second");
      rerender(<RevampCampaignCard campaign={next} now={ended} />);
      expect(screen.getByText("Completed")).toBeVisible();
      expect(screen.getByRole("link")).not.toHaveAttribute("href",expect.stringContaining("?tab="));
    } finally {
      if (saved === undefined) delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
      else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = saved;
    }
  });

  it.each([
    { start: -10, end: 72, badge: "Active", action: "Join campaign", schedule: "End time" },
    { start: 1, end: 2, badge: "Upcoming", action: "View details", schedule: "Start time" },
    { start: -10, end: 0, badge: "Completed", action: "View results", schedule: "End time" },
  ])("shows $action for $badge using the full campaign ID", ({ start, end, badge, action, schedule }) => {
    const view = campaign({
      startDate: new Date(NOW + start * HOUR).toISOString(),
      endDate: new Date(NOW + end * HOUR).toISOString(),
    });
    const { container } = render(<RevampCampaignCard campaign={view} now={NOW} />);
    expect(screen.getByText(badge, { exact: true })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: `${action}: Build on CKB` })).toHaveAttribute("href", `/revamp/campaign/${FULL_ID}`);
    expect(screen.getByText(schedule, { exact: true })).toBeInTheDocument();
    expect(container.querySelector("time")).toHaveAttribute("datetime", schedule === "Start time" ? view.startDate : view.endDate);
    expect(container.querySelector("time")).toHaveTextContent(/\(UTC[+-]\d{2}:\d{2}\)/);
  });

  it("exposes elapsed time rather than quest completion, and treats Ending soon as open", () => {
    render(<RevampCampaignCard campaign={campaign({
      startDate: new Date(NOW - 6 * HOUR).toISOString(),
      endDate: new Date(NOW + 18 * HOUR).toISOString(),
    })} now={NOW} />);
    expect(screen.getByText("Ending soon", { exact: true })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Join campaign: Build on CKB" })).toBeInTheDocument();
    const progress = screen.getByRole("progressbar", { name: "Campaign progress" });
    expect(progress).toHaveAttribute("aria-valuenow", "25");
    expect(progress).toHaveAttribute("aria-valuetext", "25% of scheduled campaign time elapsed");
  });

  it("uses the designed fallback when old campaign metadata points at the legacy placeholder", () => {
    const view = campaign();
    view.metadata.image_url = "/placeholder.svg";
    const { container } = render(<RevampCampaignCard campaign={view} now={NOW} />);
    expect(artwork(container)).toHaveAttribute("src", DEFAULT_COVER);
    expect(useRevampCampaignCover).toHaveBeenLastCalledWith(null);
  });

  it.each([["Orbit", 0], ["Signal", 1], ["Terrain", 2]] as const)("uses %s only when custom artwork is unavailable", (defaultCover, suffix) => {
    const expected = defaultCover === "Orbit" ? DEFAULT_COVER : `/assets/revamp/campaign-cover-${defaultCover.toLowerCase()}.svg`;
    const view = campaign({typeId: "0x" + String(suffix).padStart(64, "0")});
    const { container, rerender } = render(<RevampCampaignCard campaign={view} now={NOW} />);
    expect(artwork(container)).toHaveAttribute("src", view.metadata.image_url);
    fireEvent.error(artwork(container));
    expect(artwork(container)).toHaveAttribute("src", expected);
    rerender(<RevampCampaignCard campaign={{...view, metadata:{...view.metadata, image_url:""}}} now={NOW} />);
    expect(artwork(container)).toHaveAttribute("src", expected);
  });

  it("falls back once for a broken cover and allows a changed cover to load", () => {
    const { container, rerender } = render(<RevampCampaignCard campaign={campaign()} now={NOW} />);
    fireEvent.error(artwork(container));
    expect(artwork(container)).toHaveAttribute("src", DEFAULT_COVER);
    const callsAfterFallback = jest.mocked(useRevampCampaignCover).mock.calls.length;
    fireEvent.error(artwork(container));
    fireEvent.error(artwork(container));
    expect(useRevampCampaignCover).toHaveBeenCalledTimes(callsAfterFallback);

    const updated = campaign();
    updated.metadata.image_url = "https://example.com/replacement.png";
    rerender(<RevampCampaignCard campaign={updated} now={NOW} />);
    expect(artwork(container)).toHaveAttribute("src", "https://example.com/replacement.png");
  });

  it("avoids a malformed destination when the campaign has no full identifier", () => {
    render(<RevampCampaignCard campaign={campaign({ typeId: null, typeHash: "" })} now={NOW} />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Details unavailable" })).toBeDisabled();
  });

  it("renders the reward adapter's full exact amounts without converting them to Number", () => {
    jest.mocked(buildCampaignRewards).mockReturnValue([
      { key: "points", kind: "points", label: "Points", amount: "9007199254740993123456789" },
      { key: "ckb", kind: "ckb", label: "CKB", amount: "123.00000001" },
    ]);
    render(<RevampCampaignCard campaign={campaign()} now={NOW} />);
    expect(screen.getByText("9007199254740993123456789 Points", { exact: true })).toBeInTheDocument();
    expect(screen.getByText("123.00000001 CKB", { exact: true })).toBeInTheDocument();
    expect(screen.queryByText("No configured rewards")).not.toBeInTheDocument();
  });
});
