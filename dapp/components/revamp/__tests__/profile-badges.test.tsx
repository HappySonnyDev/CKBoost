import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { ProfileBadges, type ProfileBadgesProps } from "../profile-badges";

const defaults: ProfileBadgesProps = { connected: true, scopeKey: "protocol:wallet", loading: false, error: null, definitionsStatus: "ready", eligibilityUnavailableReason: null, badges: [], onConnect: jest.fn(), onRetry: jest.fn() };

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
  expect(screen.getByText("Claimed")).toBeInTheDocument();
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
