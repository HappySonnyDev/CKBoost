import Page, { dynamic } from "@/app/revamp/qa/telegram-badge-claim/page";
import { QaAchievementClaimPage } from "../qa-achievement-claim-page";
import { QA_ACHIEVEMENTS_PROFILE, QA_ACHIEVEMENTS_PROTOCOL } from "@/lib/revamp/qa-achievements-pins";

const qa = { network: "testnet", profileHash: QA_ACHIEVEMENTS_PROFILE, protocol: { typeHash: QA_ACHIEVEMENTS_PROTOCOL } };
let mockRuntime: unknown;
let mockHost: string;
jest.mock("next/headers", () => ({ headers: async () => ({ get: (name: string) => name === "host" ? mockHost : null }) }));
jest.mock("next/navigation", () => ({ notFound: () => { throw Error("404"); } }));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({ getIsolatedRuntime: () => mockRuntime }));
jest.mock("../qa-achievement-claim-page", () => ({ QaAchievementClaimPage: () => null }));
jest.mock("@ckb-ccc/connector-react", () => { throw Error("Unexpected wallet import in the server guard."); });

beforeEach(() => {
  jest.replaceProperty(process, "env", { ...process.env, NODE_ENV: "development" });
  mockRuntime = qa;
  mockHost = "localhost:9014";
});
afterEach(() => { jest.restoreAllMocks(); });

it("only opens the fixed Telegram badge review on the local development host", async () => {
  expect(dynamic).toBe("force-dynamic");
  const page = await Page();
  expect(page.type).toBe(QaAchievementClaimPage);
  expect(page.props).toEqual({ telegramBadge: true });
  Object.assign(process.env, { NODE_ENV: "production" });
  await expect(Page()).rejects.toThrow("404");
});

it.each(["localhost:9004", "127.0.0.1:9014", "localhost:9014.example.org"])("denies host %s", async host => {
  mockHost = host;
  await expect(Page()).rejects.toThrow("404");
});

it.each([null, { ...qa, network: "mainnet" }, { ...qa, profileHash: "other" }, { ...qa, protocol: undefined }])(
  "denies an absent or different isolated deployment", async runtime => {
    mockRuntime = runtime;
    await expect(Page()).rejects.toThrow("404");
  },
);
