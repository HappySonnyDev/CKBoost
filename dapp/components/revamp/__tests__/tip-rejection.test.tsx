import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AdminTipRow } from "@/lib/revamp/admin-tipping-model";
import {
  communityTipTransport,
  prepareCommunityTipAction,
  readCommunityTipCapability,
  type CommunityTipPrepared,
} from "@/lib/revamp/community-tipping-transactions";
import { adminUsersFixture } from "@/lib/revamp/__tests__/admin-users-fixtures";
import { RevampThemeProvider } from "../theme";
import { TipRejectionModal } from "../tip-rejection";

const mockSigner = {
  getRecommendedAddressObj: jest.fn(async () => ({ script: { hash: () => "0x01" } })),
};

jest.mock("@ckb-ccc/connector-react", () => ({
  ccc: { ...jest.requireActual("@ckb-ccc/core").ccc, useSigner: () => mockSigner },
}));

jest.mock("@/lib/revamp/community-tipping-transactions", () => ({
  communityTipTransport: { read: jest.fn(() => null), sign: jest.fn(), broadcast: jest.fn() },
  prepareCommunityTipAction: jest.fn(),
  readCommunityTipCapability: jest.fn(),
}));

test("previews rejection storage, fee and payer before requesting a wallet signature", async () => {
  const { scope } = adminUsersFixture();
  const row = { id: "0x04", status: "pending" } as unknown as AdminTipRow;
  const draft = {
    storageShannons: "4500000000",
    feeShannons: "28140",
  } as CommunityTipPrepared;
  jest.mocked(readCommunityTipCapability).mockResolvedValue({ available: true, reason: null });
  jest.mocked(prepareCommunityTipAction).mockResolvedValue(draft);

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RevampThemeProvider>
        <TipRejectionModal scope={scope} row={row} onClose={jest.fn()} onConfirmed={jest.fn()} />
      </RevampThemeProvider>
    </QueryClientProvider>,
  );

  const dialog = within(screen.getByRole("dialog", { name: "Reject proposal?" }));
  const reason = "QA rejection regression check";
  fireEvent.change(dialog.getByRole("textbox", { name: "Reason for rejection" }), { target: { value: reason } });
  const review = dialog.getByRole("button", { name: "Reject proposal" });
  await waitFor(() => expect(review).toBeEnabled());
  fireEvent.click(review);

  expect(await dialog.findByRole("button", { name: "Continue to wallet" })).toBeEnabled();
  expect(dialog.getByText("Additional proposal storage: 45 tCKB")).toBeVisible();
  expect(dialog.getByText("Network fee: 0.0002814 tCKB")).toBeVisible();
  expect(dialog.getByText("Paid by: Signing admin wallet")).toBeVisible();
  expect(prepareCommunityTipAction).toHaveBeenCalledWith(scope, mockSigner, "reject", { row, reason });
  expect(communityTipTransport.sign).not.toHaveBeenCalled();
  expect(communityTipTransport.broadcast).not.toHaveBeenCalled();
});
