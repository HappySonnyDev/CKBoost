import { ccc } from "@ckb-ccc/connector-react";
import { ConnectedTypeID } from "ssri-ckboost/types";
import { fetchAllUserCells, extractTypeIdFromUserCell, parseUserData } from "@/lib/ckb/user-cells";
import { fetchCampaignByTypeId } from "@/lib/ckb/campaign-cells";
import { CampaignAdminService } from "@/lib/services/campaign-admin-service";
import { rewardQaFixture, h } from "./reward-qa.fixture";

jest.mock("@ckb-ccc/connector-react", () => ({ ccc: jest.requireActual("@ckb-ccc/core") }));
jest.mock("@/lib/ckb/user-cells", () => ({
  fetchAllUserCells: jest.fn(),
  extractTypeIdFromUserCell: jest.fn(),
  parseUserData: jest.fn(),
}));
jest.mock("@/lib/ckb/campaign-cells", () => ({ fetchCampaignByTypeId: jest.fn() }));
jest.mock("../../../../packages/ssri-ckboost/dist/index.js", () => ({
  createScopedLogger: () => ({ log: jest.fn(), error: jest.fn() }),
}));
jest.mock("@/lib/ckb/deployment-manager", () => ({}));
jest.mock("@/lib/services/udt-registry", () => ({}));
jest.mock("@/lib/ckb/transaction-wrapper", () => ({}));
jest.mock("@/lib/utils/api", () => ({}));
jest.mock("@/lib/pending-transactions", () => ({}));
jest.mock("@/lib/ckb/claimable-pool", () => ({}));

function setup() {
  const f = rewardQaFixture(),
    protocol = f.protocolCell.cellOutput.type!.hash(),
    user = h(201);
  const service = new CampaignAdminService(f.signer, h(1), protocol, h(2), f.protocolCell);
  const cell = (connected_key: ccc.Hex = protocol) =>
    ccc.Cell.from({
      outPoint: f.plain.outPoint,
      cellOutput: {
        lock: f.plain.cellOutput.lock,
        type: {
          codeHash: h(1),
          hashType: "type",
          args: ccc.hexFrom(ConnectedTypeID.encode({ connected_key, type_id: user })),
        },
      },
      outputData: "0x",
    });
  jest.mocked(fetchCampaignByTypeId).mockResolvedValue(f.campaignCell);
  jest.mocked(fetchAllUserCells).mockResolvedValue([cell()]);
  jest.mocked(extractTypeIdFromUserCell).mockReturnValue(user);
  jest.mocked(parseUserData).mockReturnValue({
    submission_records: [
      { campaign_type_id: f.campaignId, quest_id: 1, submission_timestamp: 22, submission_content: "QA proof" },
    ],
  } as never);
  return { cell, service, id: f.campaignId, strict: () => service.fetchCampaignSubmissions(f.campaignId, false, true) };
}

it("keeps the normal address view and rejects incomplete or ambiguous conclusion scans", async () => {
  const { cell, service, id, strict } = setup();
  const ordinary = await service.fetchCampaignSubmissions(id, true);
  expect(ordinary.submissions.get(1)?.[0].walletAddress).toMatch(/^ckt1/);
  jest.mocked(parseUserData).mockReturnValueOnce(null);
  expect((await service.fetchCampaignSubmissions(id, true)).submissions.size).toBe(0);
  jest.mocked(parseUserData).mockReturnValueOnce(null);
  await expect(strict()).rejects.toThrow("could not be verified");
  jest.mocked(extractTypeIdFromUserCell).mockReturnValueOnce(null);
  await expect(strict()).rejects.toThrow("could not be verified");
  jest.mocked(fetchAllUserCells).mockResolvedValue([cell(), cell()]);
  await expect(strict()).rejects.toThrow("could not be verified");
});

it("checks only identities attached to the current protocol", async () => {
  const { cell, strict } = setup();
  jest.mocked(fetchAllUserCells).mockResolvedValue([cell(h(123)), cell()]);
  expect((await strict()).submissions.get(1)).toHaveLength(1);
  jest.mocked(fetchAllUserCells).mockResolvedValue([cell(h(123))]);
  expect((await strict()).submissions.size).toBe(0);
});
