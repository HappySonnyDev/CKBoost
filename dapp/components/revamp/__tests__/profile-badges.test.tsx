import "@testing-library/jest-dom";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { ProfileBadges, type ProfileBadgesProps } from "../profile-badges";

const defaults: ProfileBadgesProps = { connected: true, scopeKey: "protocol:wallet", loading: false, error: null, definitionsStatus: "ready", eligibilityUnavailableReason: null, badges: [], onConnect: jest.fn(), onRetry: jest.fn() };

it("uses the win artwork for the verified and claimed states without exposing a QA action", () => {
  const badge = {id:"registry:1",title:"First Quest Win",claimed:false,claimedAt:null,claimable:true,
    description:null,metadataNeventId:"",image:{kind:"none" as const},classification:"first-quest-win" as const};
  const {rerender} = render(<ProfileBadges {...defaults} badges={[badge]} />);
  expect(screen.getByText("Eligible")).toBeInTheDocument();
  expect(screen.getByRole("article").querySelector("img")).toHaveAttribute("src","/assets/revamp/reward-first-win.svg");
  expect(screen.queryByRole("button",{name:"Claim badge"})).not.toBeInTheDocument();
  expect(screen.queryByRole("link",{name:/Review/})).not.toBeInTheDocument();
  rerender(<ProfileBadges {...defaults} badges={[{...badge,claimed:true,claimable:false,claimedAt:Date.UTC(2026,11,16)}]} />);
  fireEvent.click(screen.getByRole("tab",{name:"Claimed (1)"}));
  expect(screen.getByRole("article").querySelector("img")).toHaveAttribute("src","/assets/revamp/reward-first-win.svg");
  expect(within(screen.getByRole("article")).getByText("Claimed")).toBeInTheDocument();
});

it("orders confirmed milestones for display and names the remaining unverified badge", () => {
  const first = {id:"registry:0", title:"First Submission", claimed:true, claimedAt:Date.UTC(2026,11,5),
    claimable:false, description:null, metadataNeventId:"", image:{kind:"none" as const}, classification:"first-submission" as const};
  const win = {...first, id:"registry:1", title:"First Quest Win", claimed:false, claimedAt:null,
    claimable:null, classification:"first-quest-win" as const};
  const telegram = {...first, id:"registry:2", title:"Telegram Verification", claimedAt:Date.UTC(2026,11,17),
    classification:"telegram-verification" as const};
  const badges = [first, win, telegram];
  render(<ProfileBadges {...defaults} badges={badges} />);
  expect(screen.getByText("Eligibility for First Quest Win could not be verified.")).toBeVisible();
  expect(screen.queryByRole("button",{name:"Claim badge"})).toBeNull();
  fireEvent.keyDown(screen.getByRole("tab",{name:"Claimable (—)"}),{key:"ArrowRight"});
  expect(screen.getByRole("tab",{name:"Claimed (2)"})).toHaveFocus();
  expect(screen.getAllByRole("heading",{level:2}).map(h=>h.textContent)).toEqual([telegram.title, first.title]);
  expect(badges.map(b=>b.id)).toEqual(["registry:0","registry:1","registry:2"]);
});

it("keeps all three confirmed milestones accessible from the empty state and the keyboard", () => {
  const record = {claimed:true, claimedAt:Date.UTC(2026,10,18), claimable:false, description:null,
    metadataNeventId:"", image:{kind:"none" as const}};
  render(<ProfileBadges {...defaults} badges={[
    {...record,id:"0",classification:"first-submission",title:"First Submission"},
    {...record,id:"1",classification:"first-quest-win",title:"First Quest Win"},
    {...record,id:"2",classification:"telegram-verification",title:"Telegram Verification"},
  ]} />);
  const empty = screen.getByRole("tab",{name:"Claimable (0)"});
  const history = screen.getByRole("tab",{name:"Claimed (3)"});
  fireEvent.click(screen.getByRole("button",{name:"View claimed badges"}));
  expect(history).toHaveFocus();
  const panel = screen.getByRole("tabpanel",{name:"Claimed (3)"});
  expect(panel).toHaveAttribute("tabindex","0");
  expect(within(panel).getAllByRole("heading").map(h=>h.textContent))
    .toEqual(["Telegram Verification","First Submission","First Quest Win"]);
  fireEvent.keyDown(history,{key:"Home"});
  expect(empty).toHaveFocus();
  expect(screen.getByRole("heading",{name:"You’re all caught up"})).toBeVisible();
  fireEvent.keyDown(empty,{key:"End"});
  expect(history).toHaveFocus();
});

it("does not turn unknown eligibility into a zero count or caught-up message", () => {
  render(<ProfileBadges {...defaults} eligibilityUnavailableReason="Eligibility service unavailable" badges={[{id:"actual-id", title:"Real badge", claimed:false, claimedAt:null, claimable:null, description:null, metadataNeventId:"", image:{kind:"none"}, classification:"other"}]} />);
  expect(screen.getByRole("tab",{name:"Claimable (—)"})).toBeInTheDocument();
  expect(screen.queryByText("You’re all caught up")).not.toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Claim badge"})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Retry badges"}));
  expect(defaults.onRetry).toHaveBeenCalled();
});

it("shows confirmed claims from the current scope and resets the selected tab on account changes", () => {
  const badge = {id:"current-claim",title:"First Submission",claimed:true,claimedAt:Date.UTC(2026,10,20),claimable:false,description:null,metadataNeventId:"",image:{kind:"none" as const},classification:"first-submission" as const};
  const {rerender} = render(<ProfileBadges {...defaults} badges={[badge]} />);
  fireEvent.click(screen.getByRole("button",{name:"View claimed badges"}));
  expect(screen.getByRole("heading",{name:"First Submission"})).toBeInTheDocument();
  expect(within(screen.getByRole("article")).getByText("Claimed")).toBeInTheDocument();
  rerender(<ProfileBadges {...defaults} scopeKey="other-wallet" loading />);
  expect(screen.getByRole("tab",{name:"Claimable (—)"})).toHaveAttribute("aria-selected","true");
  expect(screen.queryByRole("heading",{name:"First Submission"})).not.toBeInTheDocument();
});

it("keeps RPC failures distinct from an empty claimed list", () => {
  render(<ProfileBadges {...defaults} error="Indexer timeout" />);
  expect(screen.getByRole("alert")).toHaveTextContent("Indexer timeout");
  expect(screen.queryByText("You’re all caught up")).not.toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("tab",{name:"Claimable (—)"}),{key:"ArrowRight"});
  expect(screen.getByRole("tab",{name:"Claimed (—)"})).toHaveFocus();
});

it("shows a protocol without configured badges neutrally in either tab and never claims eligibility is complete", () => {
  render(<ProfileBadges {...defaults} definitionsStatus="not-configured" />);
  expect(screen.getByRole("heading",{name:"No badges are configured for this protocol yet."})).toBeInTheDocument();
  expect(screen.queryByText("You’re all caught up")).not.toBeInTheDocument();
  expect(screen.queryByText("You’ve claimed every badge you’re currently eligible for.")).not.toBeInTheDocument();
  expect(screen.queryByText("No claimed badges yet")).not.toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Claim badge"})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab",{name:"Claimed (—)"}));
  expect(screen.getByRole("heading",{name:"No badges are configured for this protocol yet."})).toBeInTheDocument();
});

it("does not equate a ready empty published list with calculated badge eligibility", () => {
  render(<ProfileBadges {...defaults} />);
  expect(screen.getByRole("heading",{name:"No badges published"})).toBeInTheDocument();
  expect(screen.queryByText("You’re all caught up")).not.toBeInTheDocument();
  expect(screen.queryByText(/every badge you’re currently eligible for/)).not.toBeInTheDocument();
});

it("retains unknown definitions, loading, error and explicit retry instead of showing not-configured", () => {
  const retry=jest.fn(),{rerender}=render(<ProfileBadges {...defaults} definitionsStatus={null} onRetry={retry} />);
  expect(screen.getByRole("heading",{name:"Badge definitions unavailable"})).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Retry badges"}));expect(retry).toHaveBeenCalledTimes(1);
  rerender(<ProfileBadges {...defaults} definitionsStatus="not-configured" loading />);
  expect(screen.getByRole("status")).toHaveTextContent("Loading badges…");
  expect(screen.queryByText("No badges are configured for this protocol yet.")).not.toBeInTheDocument();
  rerender(<ProfileBadges {...defaults} definitionsStatus="not-configured" error="Definition indexer unavailable" onRetry={retry} />);
  expect(screen.getByRole("alert")).toHaveTextContent("Definition indexer unavailable");
  expect(screen.queryByText("No badges are configured for this protocol yet.")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Retry badges"}));expect(retry).toHaveBeenCalledTimes(2);
});

it("keeps badge claiming disabled even when a supplied ready definition is claimable", () => {
  render(<ProfileBadges {...defaults} badges={[{id:"actual-id",title:"Real badge",claimed:false,claimedAt:null,claimable:true,description:null,metadataNeventId:"",image:{kind:"none"},classification:"other"}]} />);
  expect(screen.getByRole("button",{name:"Claim badge"})).toBeDisabled();
});

it("offers the scoped First Submission review without treating unknown eligibility as claimable", () => {
  const href = "/revamp/profile/badges/first-submission?address=actual-qa-wallet";
  render(<ProfileBadges {...defaults} firstSubmissionReviewHref={href} eligibilityUnavailableReason="Scoped review required"
    badges={[{id:"qa-first",title:"First Submission",claimed:false,claimedAt:null,claimable:null,description:null,metadataNeventId:"",image:{kind:"none"},classification:"first-submission"}]} />);
  expect(screen.getByRole("link",{name:"Review First Submission"})).toHaveAttribute("href",href);
  expect(screen.getByRole("tab",{name:"Claimable (—)"})).toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Claim badge"})).not.toBeInTheDocument();
  expect(screen.queryByText("You’re all caught up")).not.toBeInTheDocument();
});

it("prefers the verified claim time over an old eligibility description and hides the claimed review", () => {
  const claimed = {
    id:"submitted", title:"First Submission", claimed:true, claimedAt:Date.UTC(2026,11,16,7,48),
    claimable:false, description:"Ready to claim", metadataNeventId:"", image:{kind:"none" as const},
    classification:"first-submission" as const,
  };
  const unknown = {...claimed, id:"other", title:"Telegram Verification", claimed:false, claimedAt:null,
    claimable:null, classification:"telegram-verification" as const};
  const {rerender} = render(<ProfileBadges {...defaults} badges={[claimed, unknown]} firstSubmissionReviewHref="/review" />);
  expect(screen.queryByRole("link",{name:"Review First Submission"})).not.toBeInTheDocument();
  expect(screen.getByRole("tab",{name:"Claimable (—)"})).toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab",{name:"Claimed (1)"}));
  expect(screen.getByText(/^Claimed · .*2026.*\(UTC[+-]\d\d:\d\d\)$/)).toBeInTheDocument();
  expect(screen.queryByText("Ready to claim")).not.toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Claim badge"})).not.toBeInTheDocument();
  rerender(<ProfileBadges {...defaults} badges={[{...claimed, claimedAt:NaN}]} />);
  expect(screen.getByText("This badge has been claimed.")).toBeInTheDocument();
  expect(screen.queryByText(/Invalid Date/)).not.toBeInTheDocument();
});
