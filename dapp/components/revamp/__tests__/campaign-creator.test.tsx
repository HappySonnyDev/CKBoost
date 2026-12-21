import "@testing-library/jest-dom";
import {render, screen} from "@testing-library/react";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {ccc} from "@ckb-ccc/connector-react";
import {resolvePublicWallet} from "@/lib/revamp/public-wallet";
import {CampaignCreator} from "../campaign-creator";

jest.mock("@ckb-ccc/connector-react", () => ({ccc: {Address: {fromScript: jest.fn()}}}));
jest.mock("@/lib/revamp/public-wallet", () => ({resolvePublicWallet: jest.fn()}));
jest.mock("@/lib/revamp/profile-model", () => ({
  makeProfileReadScope: jest.fn(),
  readProfileIdentity: async () => ({displayName: "Alice Chen", avatar:"ren"}),
}));

const lockHash = "0x" + "ab".repeat(32) as ccc.Hex;
const client = {addressPrefix: "ckt"} as ccc.Client;
const protocolCell = {cellOutput: {type: {hash: () => "0x01"}}, outPoint: {txHash: "0x02"}} as unknown as ccc.Cell;

function renderCreator() {
  return render(<QueryClientProvider client={new QueryClient()}>
    <CampaignCreator name="Organizer" lockHash={lockHash} client={client} protocolCell={protocolCell}/>
  </QueryClientProvider>);
}

it("pairs the creator's saved avatar with their profile name and wallet address", async () => {
  const address = "ckt1qrfrxy123456789065ru6lwf";
  jest.mocked(resolvePublicWallet).mockResolvedValueOnce({address, lockHash, lock: {} as ccc.Script, name: null, userTypeId: null, telegram: false, submissions: []});
  const {container} = renderCreator();
  expect(await screen.findByText("Alice Chen")).toBeVisible();
  expect(screen.getByTitle(address)).toHaveTextContent("ckt1qrfrxy…65ru6lwf");
  expect(container.querySelector("img")).toHaveAttribute("src", "/assets/revamp/onboarding/ren-bob-cut.svg");
});

it("keeps organizer initials and never presents a lock hash as an address", async () => {
  jest.mocked(resolvePublicWallet).mockRejectedValueOnce(new Error("Unavailable"));
  renderCreator();
  expect(await screen.findByText("Address unavailable")).toBeVisible();
  expect(screen.getByText("Organizer")).toBeVisible();
  expect(screen.getByText("O")).toBeVisible();
  expect(document.body).not.toHaveTextContent(lockHash);
});
