import "@testing-library/jest-dom";
import {fireEvent, render, screen} from "@testing-library/react";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {adminUsersFixture} from "@/lib/revamp/__tests__/admin-users-fixtures";
import {readTipPoolHistory, type TipPoolHistoryPoint} from "@/lib/revamp/tipping-pool-history";
import {TippingPoolChart} from "../tipping-pool-chart";

jest.mock("@/lib/revamp/tipping-pool-history", () => ({readTipPoolHistory: jest.fn()}));
jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: () => null}));

function renderCharts() {
  const client = new QueryClient({defaultOptions: {queries: {gcTime: Infinity}}});
  const {scope} = adminUsersFixture();
  render(
    <QueryClientProvider client={client}>
      <TippingPoolChart scope={scope} asset={{id: "ckb", kind: "ckb", symbol: "CKB", decimals: 8}} />
      <TippingPoolChart scope={scope} asset={{id: "udt", kind: "udt", symbol: "QAUDT", decimals: 0}} />
    </QueryClientProvider>
  );
}

test("retrying either chart replaces both errors with loading and shares a single confirmed read", async () => {
  let finish!: (points: TipPoolHistoryPoint[]) => void;
  const recovered = new Promise<TipPoolHistoryPoint[]>((resolve) => {
    finish = resolve;
  });
  const history = jest.mocked(readTipPoolHistory);
  history
    .mockRejectedValueOnce(new Error("Pool history reorganized during the read."))
    .mockReturnValueOnce(recovered);
  renderCharts();
  const buttons = await screen.findAllByRole("button", {name: "History unavailable · Retry"});
  expect(buttons).toHaveLength(2);
  expect(history).toHaveBeenCalledTimes(1);
  fireEvent.click(buttons[1]);
  expect(await screen.findAllByRole("status")).toHaveLength(2);
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  finish([
    {at: 1, balances: {ckb: 15_400_000_000n, udt: 0n}},
    {at: 2, balances: {ckb: 15_400_000_000n, udt: 0n}},
  ]);
  expect(await screen.findByRole("img", {name: /^CKB funding balance history, 2/})).toBeVisible();
  expect(screen.getByRole("img", {name: /^QAUDT funding balance history, 2/})).toBeVisible();
  expect(history).toHaveBeenCalledTimes(2);
});

test("one observation marks each asset balance without suggesting a rise and fall", async () => {
  jest.mocked(readTipPoolHistory).mockResolvedValueOnce([
    {at: 1, balances: {ckb: 15_400_000_000n, udt: 0n}},
  ]);
  renderCharts();
  const ckb = await screen.findByRole("img", {name: "CKB funding balance history, 1 confirmed observation"});
  const udt = screen.getByRole("img", {name: /^QAUDT funding balance history/});
  expect(ckb.querySelector("circle")).toHaveAttribute("cy", "16");
  expect(udt.querySelector("circle")).toHaveAttribute("cy", "80");
  expect(ckb.querySelector("polygon, polyline")).toBeNull();
  expect(udt.querySelector("polygon, polyline")).toBeNull();
});

test("series use the same timeline and scale balances separately, including returns to zero", async () => {
  jest.mocked(readTipPoolHistory).mockResolvedValueOnce([
    {at: 1, balances: {ckb: 100_000_000_000n, udt: 0n}},
    {at: 2, balances: {ckb: 0n, udt: 2n}},
    {at: 4, balances: {ckb: 25_000_000_000n, udt: 1n}},
    {at: 5, balances: {ckb: 50_000_000_000n, udt: 0n}},
  ]);
  renderCharts();
  const ckb = await screen.findByRole("img", {name: /^CKB funding balance history, 4/});
  const udt = screen.getByRole("img", {name: /^QAUDT funding balance history, 4/});
  expect(ckb.querySelector("polyline")).toHaveAttribute("points", "0,16 80,80 240,64 320,48");
  expect(udt.querySelector("polyline")).toHaveAttribute("points", "0,80 80,16 240,48 320,80");
  expect(ckb.querySelector("polygon")?.getAttribute("fill")).not.toBe(udt.querySelector("polygon")?.getAttribute("fill"));
});
