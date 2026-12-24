import "@testing-library/jest-dom";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { adminCampaignsFixture } from "@/lib/revamp/__tests__/admin-campaigns-fixtures";
import { adminCampaignRows } from "@/lib/revamp/admin-campaigns-model";
import { AdminCampaignDetail, type AdminCampaignDetailProps } from "../admin-campaigns-detail";

jest.mock("@ckb-ccc/connector-react", () => ({ ccc: jest.requireActual("@ckb-ccc/core") }));

function fixture(): AdminCampaignDetailProps {
  const { scope, campaign, now } = adminCampaignsFixture();
  return {
    row: adminCampaignRows(scope, [campaign], now)[0],
    now,
    backHref: "/revamp/admin/campaigns?status=under-review",
    tab: "overview",
    onTabChange: jest.fn(),
    onApprove: jest.fn(),
    onRetryContent: jest.fn(),
    onRetryStats: jest.fn(),
    content: { data: null, loading: false, error: null },
    stats: { data: { submissions: 27, participants: 18 }, loading: false, error: null },
  };
}

it("keeps decisions in the summary on both tabs, with status messages outside the card", () => {
  const props = fixture();
  const reject = jest.fn();
  props.rejectionControl = <button onClick={reject}>Reject campaign</button>;
  props.approvalStatus = <section>Approval history</section>;
  const { rerender } = render(<AdminCampaignDetail {...props} />);
  const summary = screen.getByRole("region", { name: "Campaign summary" });
  expect(within(summary).getByRole("progressbar")).toBeVisible();
  expect(within(summary).getByText("Created by")).toBeVisible();
  expect(screen.getByText("Approval history")).toBeVisible();
  expect(summary).not.toContainElement(screen.getByText("Approval history"));
  const actions = within(summary).getByRole("group", { name: "Review actions" });
  const [rejectButton, approveButton] = within(actions).getAllByRole("button");
  expect(rejectButton).toHaveAccessibleName("Reject campaign");
  expect(approveButton).toHaveAccessibleName("Approve campaign");
  fireEvent.click(rejectButton);
  expect(reject).toHaveBeenCalledTimes(1);
  expect(props.onApprove).not.toHaveBeenCalled();
  rerender(<AdminCampaignDetail {...props} tab="quests" />);
  expect(within(summary).getByRole("group", { name: "Review actions" })).toBe(actions);
  fireEvent.click(approveButton);
  expect(props.onApprove).toHaveBeenCalledTimes(1);
});

it("preserves read-only reasons and pending decision locks in the joined card", () => {
  const props = fixture();
  const { rerender } = render(<AdminCampaignDetail {...props} writeUnavailableReason="Read-only environment" />);
  const actions = screen.getByRole("group", { name: "Review actions" });
  expect(within(actions).getByText("Read-only environment")).toBeVisible();
  expect(within(actions).getByRole("button", { name: "Reject campaign" })).toBeDisabled();
  const approve = within(actions).getByRole("button", { name: "Approve campaign" });
  expect(approve).toBeDisabled();
  rerender(<AdminCampaignDetail {...props} pendingApproval />);
  expect(approve).toBeDisabled();
  rerender(<AdminCampaignDetail {...props} rejectionPending />);
  expect(approve).toBeDisabled();
  expect(props.onApprove).not.toHaveBeenCalled();
});

it.each(["upcoming","active","ending-soon","completed"] as const)("shows confirmed results on %s admin details regardless of the scheduled deadline", status => {
  const props = fixture();
  const row = {...props.row, status};
  const page = render(<AdminCampaignDetail {...props} row={row}/>);
  expect(screen.queryByText("Concluded")).toBeNull();
  page.rerender(<AdminCampaignDetail {...props} row={row} concluded/>);
  expect(screen.getByText("Concluded")).toBeVisible();
  expect(screen.queryByRole("group", {name:"Review actions"})).toBeNull();
  expect(screen.getByRole("link",{name:"View public campaign"})).toHaveAttribute("href",`/revamp/campaign/${row.id}?tab=results`);
  page.rerender(<AdminCampaignDetail {...props} row={row} concluded pendingApproval/>);
  expect(screen.getByText("Approval pending")).toBeVisible();
  expect(screen.queryByText("Concluded")).toBeNull();
  expect(screen.queryByRole("link",{name:"View public campaign"})).toBeNull();
});

it.each(["under-review","rejected"] as const)("does not apply an old publication to a %s campaign", status => {
  const props = fixture();
  render(<AdminCampaignDetail {...props} row={{...props.row,status}} concluded/>);
  expect(screen.queryByText("Concluded")).toBeNull();
  expect(screen.queryByRole("link",{name:"View public campaign"})).toBeNull();
  if(status==="under-review") expect(screen.getByRole("group",{name:"Review actions"})).toBeVisible();
  else expect(screen.getByText("Reason for rejection")).toBeVisible();
});

it.each(["rejected","active"] as const)("moves focus to the %s result when the review buttons disappear", status => {
  const props=fixture();
  const view=render(<AdminCampaignDetail {...props}/>);
  screen.getByRole("button",{name:"Approve campaign"}).focus();
  view.rerender(<AdminCampaignDetail {...props} row={{...props.row,status}}/>);
  const result=screen.getByRole("status");
  expect(result).toHaveFocus();
  expect(result).toHaveTextContent(status==="rejected"?"Reason for rejection":"Platform approval confirmed.");
});

it("keeps decided states separate and never offers another review", () => {
  const props = fixture();
  const { rerender } = render(<AdminCampaignDetail {...props} row={{ ...props.row, status: "active" }} />);
  const summary = screen.getByRole("region", { name: "Campaign summary" });
  expect(screen.queryByRole("group", { name: "Review actions" })).not.toBeInTheDocument();
  const link = screen.getByRole("link", { name: "View public campaign" });
  expect(summary).not.toContainElement(link);
  expect(link).toHaveAttribute("href", `/revamp/campaign/${props.row.id}`);
  rerender(<AdminCampaignDetail {...props} row={{ ...props.row, status: "rejected" }} />);
  expect(summary).not.toContainElement(screen.getByText("Reason for rejection"));
  expect(screen.queryByRole("link", { name: "View public campaign" })).not.toBeInTheDocument();
  expect(screen.queryByRole("group", { name: "Review actions" })).not.toBeInTheDocument();
});

it("shows a read-only summary for missing historical QA content and preserves approval restrictions", () => {
  const props = fixture();
  props.writeUnavailableReason = "Approval unavailable for this wallet.";
  props.row.record.data.metadata.short_description = "Testnet summary";
  props.content.data = {description:"", descriptionError:{missingQaDescription:true}, quests:[], questErrors:{}};
  const {rerender} = render(<AdminCampaignDetail {...props}/>);
  const body = screen.getByText("Description").closest("details")!;
  expect(body).toHaveTextContent("Testnet summary");
  expect(body).toHaveTextContent("The full description is unavailable");
  expect(screen.queryByRole("button", {name:"Retry description"})).toBeNull();
  expect(screen.getByRole("button", {name:"Approve campaign"})).toBeDisabled();
  expect(screen.getByText("Approval unavailable for this wallet.")).toBeVisible();
  props.content.data.descriptionError = "Read timed out.";
  rerender(<AdminCampaignDetail {...props}/>);
  fireEvent.click(screen.getByRole("button", {name:"Retry description"}));
  expect(props.onRetryContent).toHaveBeenCalledTimes(1);
});
