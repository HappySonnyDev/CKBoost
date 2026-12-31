import DefinitionPage, { dynamic as definitionMode } from "@/app/revamp/admin/rewards/achievements/first-win/page";
import ClaimPage, { dynamic as claimMode } from "@/app/revamp/admin/rewards/achievements/first-win/claim/page";
import { QaFirstWinDefinitionPage } from "@/components/revamp/qa-first-win-definition-page";
import { QaAchievementClaimPage } from "@/components/revamp/qa-achievement-claim-page";
import { notFound } from "next/navigation";
import publicQa from "@/config/qa/ckboost-testnet-admin-v4.json";

let mockRuntime: unknown = null;
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({ getIsolatedRuntime: () => mockRuntime }));
jest.mock("next/navigation", () => ({ notFound: jest.fn(() => { throw Error("404"); }) }));
jest.mock("@/components/revamp/qa-first-win-definition-page", () => ({ QaFirstWinDefinitionPage: () => null }));
jest.mock("@/components/revamp/qa-achievement-claim-page", () => ({ QaAchievementClaimPage: () => null }));
// Client component imports are boundaries in Next.js. The server guard itself
// must not import a wallet/React context through a shared constants module.
jest.mock("@ckb-ccc/connector-react", () => { throw Error("Wallet connector imported in a server route"); });

const qa = {network: publicQa.network, profileHash: publicQa.profileHash, protocol: publicQa.protocol};
beforeEach(() => { jest.clearAllMocks(); mockRuntime = qa; });

test.each([
  ["no isolated runtime", null],
  ["mainnet", {...qa, network: "mainnet"}],
  ["other QA profile", {...qa, profileHash: "other"}],
  ["other protocol", {...qa, protocol: {typeHash: "other"}}],
  ["missing protocol", {...qa, protocol: undefined}],
])("both First Quest Win routes return 404 for %s", (_name, runtime) => {
  mockRuntime = runtime;
  expect(() => ClaimPage()).toThrow("404");
  expect(() => DefinitionPage()).toThrow("404");
  expect(notFound).toHaveBeenCalledTimes(2);
});

test("the reviewed testnet renders only the dedicated definition and fixed winner claim components", () => {
  expect(definitionMode).toBe("force-dynamic");
  expect(claimMode).toBe("force-dynamic");
  expect(DefinitionPage().type).toBe(QaFirstWinDefinitionPage);
  const claim = ClaimPage();
  expect(claim.type).toBe(QaAchievementClaimPage);
  expect(claim.props).toEqual({ firstWin: true });
  expect(notFound).not.toHaveBeenCalled();
});
