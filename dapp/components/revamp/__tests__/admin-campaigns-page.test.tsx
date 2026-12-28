import "@testing-library/jest-dom";
import {fireEvent, render, screen} from "@testing-library/react";
import type {ReactNode} from "react";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {AdminCampaignsPage} from "../admin-campaigns-page";

jest.mock("@ckb-ccc/connector-react", () => ({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/revamp/use-admin-campaigns", () => ({useAdminCampaigns:() => ({
  access:"allowed", campaigns:{data:[], loading:false, error:null},
})}));
jest.mock("@/lib/revamp/use-admin-campaigns-approval", () => ({useAdminCampaignsApproval:() => ({pending:[]})}));
jest.mock("../admin-campaigns-approval-status", () => ({AdminCampaignApprovalStatus:() => null}));
jest.mock("../admin-section-shell", () => ({AdminSectionShell:({children}:{children:ReactNode}) => children}));
jest.mock("next/navigation", () => ({
  usePathname:() => window.location.pathname,
  useSearchParams:() => new URLSearchParams(window.location.search),
}));
jest.mock("../ui", () => ({RevampSelect:() => null, RevampButton:() => null}));

it("keeps every keystroke, the current status and a shareable return query without router navigation", () => {
  const path = "/revamp/admin/campaigns";
  window.history.replaceState(null, "", path + "?status=active&page=4");
  try {
    const client = new QueryClient();
    const {rerender} = render(<AdminCampaignsPage/>, {wrapper:({children})=><QueryClientProvider client={client}>{children}</QueryClientProvider>});
    const search = screen.getByRole("searchbox");
    const word = "workflow 测试 & 1";
    for (const letter of word) fireEvent.change(search, {target:{value:(search as HTMLInputElement).value + letter}});
    expect(search).toHaveValue(word);
    fireEvent.click(screen.getByRole("button", {name:"Total campaigns"}));
    const query = new URLSearchParams(window.location.search);
    expect(query.get("q")).toBe(word);
    expect(query.get("status")).toBe("all");
    expect(query.has("page")).toBe(false);
    window.history.replaceState(null, "", path + "?status=completed&q=restored");
    rerender(<AdminCampaignsPage/>);
    expect(search).toHaveValue("restored");
    expect(screen.getByRole("button", {name:"Completed"})).toHaveAttribute("aria-pressed","true");
    window.history.replaceState(null, "", path);
    fireEvent.popState(window);
    expect(search).toHaveValue("");
    expect(screen.getByRole("button", {name:"Under review"})).toHaveAttribute("aria-pressed","true");
  } finally {window.history.replaceState(null, "", "/");}
});
