import { CREATION_CKB, CREATION_TOKEN_MAX } from "../creation-rewards";
import {
  planApprovalFunding,
  reviewDepositAmounts,
  rewardDepositHref,
} from "../review-funding-amounts";

const CKB = 100_000_000n;
const cellMinimum = 73n * CKB;
const amounts = (ckb: bigint, token = 0n) => ({ native: ckb * CKB, token });
const empty = amounts(0n);
const campaign = `0x${"ab".repeat(32)}`;
const funding = `/revamp/campaign/${campaign}/funding`;

describe("approval funding for a selection and the pending queue", () => {
  test("suggests 400 QAUDT for two pending submissions even when only one needs 200", () => {
    const plan = planApprovalFunding(amounts(0n, 200n), empty, cellMinimum, 1, 2);
    expect(plan.minimum).toEqual(amounts(0n, 200n));
    expect(plan.suggested).toEqual(amounts(0n, 400n));
    expect(reviewDepositAmounts(plan, "", "200").remaining).toEqual(empty);
    expect(reviewDepositAmounts(plan, "0", "400").remaining).toEqual(amounts(0n, 200n));
    expect(() => reviewDepositAmounts(plan, "", "199")).toThrow();
  });

  test("quotes one of two submissions separately and accepts a smaller, spendable top-up", () => {
    const plan = planApprovalFunding(amounts(200n, 2n), empty, cellMinimum, 1, 2);
    expect(plan).toMatchObject({
      selectedCount: 1, pendingCount: 2, available: empty, cellMinimum,
      required: amounts(200n, 2n), pending: amounts(400n, 4n),
      minimum: amounts(200n, 2n), suggested: amounts(400n, 4n),
    });
    expect(reviewDepositAmounts(plan, "200", "2")).toEqual({ deposit: amounts(200n, 2n), remaining: empty });
    expect(reviewDepositAmounts(plan, "300", "3")).toEqual({
      deposit: amounts(300n, 3n), remaining: amounts(100n, 1n),
    });
    expect(reviewDepositAmounts(plan, "400", "4").remaining).toEqual(amounts(200n, 2n));
    expect(() => reviewDepositAmounts(plan, "199.99999999", "4")).toThrow();
    expect(() => reviewDepositAmounts(plan, "400", "1")).toThrow();
  });

  test("a 63 tCKB reward needs space for change even when only one submission is pending", () => {
    const plan = planApprovalFunding(amounts(63n), empty, cellMinimum, 1, 1);
    expect(plan.minimum).toEqual(amounts(136n));
    expect(plan.suggested).toEqual(plan.minimum);
    expect(() => reviewDepositAmounts(plan, "73", "")).toThrow();
    expect(reviewDepositAmounts(plan, "136", "").remaining).toEqual(amounts(73n));
  });

  test("the suggestion leaves viable change after both one and two payouts of 63", () => {
    const plan = planApprovalFunding(amounts(63n), empty, cellMinimum, 1, 2);
    expect(plan.minimum).toEqual(amounts(136n));
    // A manual 136 covers this selection, but would leave only 10 after both payouts.
    expect(reviewDepositAmounts(plan, "136", "0").remaining).toEqual(amounts(73n));
    expect(plan.suggested).toEqual(amounts(199n));
    expect(reviewDepositAmounts(plan, "199", "").remaining).toEqual(amounts(136n));
    const both = planApprovalFunding(amounts(63n), empty, cellMinimum, 2, 2);
    expect(both.minimum).toEqual(amounts(126n));
    expect(both.suggested).toEqual(amounts(126n));
    expect(reviewDepositAmounts(both, "126", "").remaining).toEqual(empty);
    expect(reviewDepositAmounts(both, "199", "").remaining).toEqual(amounts(73n));
    expect(() => reviewDepositAmounts(both, "136", "")).toThrow();
  });

  test("uses the existing 154 tCKB and accounts for the token balance independently", () => {
    const unit = amounts(100n, 2n), available = amounts(154n, 1n);
    const one = planApprovalFunding(unit, available, cellMinimum, 1, 2);
    expect(one.minimum).toEqual(amounts(73n, 1n));
    expect(one.suggested).toEqual(amounts(119n, 3n));
    expect(reviewDepositAmounts(one, "73", "1").remaining).toEqual(amounts(127n));
    const both = planApprovalFunding(unit, available, cellMinimum, 2, 2);
    expect(both.minimum).toEqual(one.suggested);
    expect(both.suggested).toEqual(one.suggested);
    expect(() => reviewDepositAmounts(both, "46", "3")).toThrow();
    expect(() => reviewDepositAmounts(both, "73", "3")).toThrow();
    expect(reviewDepositAmounts(both, "119", "3").remaining).toEqual(amounts(73n));
  });

  test("deducts 154 from the full 400 while leaving a spendable minimum for one payout of 200", () => {
    const plan = planApprovalFunding(amounts(200n), amounts(154n), cellMinimum, 1, 2);
    expect(plan.minimum).toEqual(amounts(119n));
    expect(plan.suggested).toEqual(amounts(246n));
    expect(reviewDepositAmounts(plan, "119", "0").remaining).toEqual(amounts(73n));
    expect(reviewDepositAmounts(plan, "246", "0").remaining).toEqual(amounts(200n));
    expect(() => reviewDepositAmounts(plan, "118.99999999", "0")).toThrow();
  });

  test("finds the least deposit that preserves usable change for the selection and the full queue", () => {
    // Independent integer search around the 73 tCKB funding-cell boundary.
    // Zero and exact exhaustion are valid, unlike a positive dust remainder.
    const usable = (amount: number) => amount === 0 || amount >= 73;
    for (const unit of [63, 72, 73, 74, 100, 200]) {
      for (const balance of [0, 73, 74, 99, 100, 126, 145, 146, 154, 199, 200, 201, 273, 400]) {
        for (let pending = 1; pending <= 4; pending++) {
          for (let selected = 1; selected <= pending; selected++) {
            const plan = planApprovalFunding(amounts(BigInt(unit)), amounts(BigInt(balance)), cellMinimum, selected, pending);
            const viable = (deposit: number, count: number) => usable(balance + deposit - unit * count);
            const candidates = Array.from({length: unit * pending + 74}, (_, n) => n)
              .filter(n => usable(n) && viable(n, selected));
            const suggested = candidates.find(n => viable(n, pending));
            expect(plan.minimum.native).toBe(BigInt(candidates[0]) * CKB);
            expect(plan.suggested.native).toBe(BigInt(suggested!) * CKB);
          }
        }
      }
    }
  });

  test("requires 73 tCKB for a new cell and each nonzero change, down to one shannon", () => {
    const plan = planApprovalFunding(amounts(200n), amounts(200n), cellMinimum, 1, 2);
    expect(plan.minimum).toEqual(empty);
    expect(plan.suggested).toEqual(amounts(200n));
    expect(() => reviewDepositAmounts(plan, "72.99999999", "")).toThrow();
    expect(reviewDepositAmounts(plan, "73", "").remaining).toEqual(amounts(73n));
    const unfunded = planApprovalFunding(amounts(200n), empty, cellMinimum, 1, 1);
    expect(() => reviewDepositAmounts(unfunded, "272.99999999", "0")).toThrow();
    expect(reviewDepositAmounts(unfunded, "273", "0").remaining).toEqual(amounts(73n));
  });

  test("empty or zero fields work only for assets already covered by the existing balance", () => {
    const plan = planApprovalFunding(amounts(100n, 2n), amounts(100n, 2n), cellMinimum, 1, 1);
    expect(plan.minimum).toEqual(empty);
    expect(plan.suggested).toEqual(empty);
    for (const text of ["", "0"]) {
      expect(reviewDepositAmounts(plan, text, text)).toEqual({ deposit: empty, remaining: empty });
      const short = planApprovalFunding(amounts(0n, 2n), amounts(0n, 1n), cellMinimum, 1, 1);
      expect(() => reviewDepositAmounts(short, "0", text)).toThrow();
      expect(reviewDepositAmounts(short, text, "1").remaining).toEqual(empty);
    }
  });

  test.each(["1.0", "1.5", "-1", "1e2", "01"])("rejects malformed or fractional QAUDT %s", text => {
    const plan = planApprovalFunding(amounts(0n, 1n), empty, cellMinimum, 1, 1);
    expect(() => reviewDepositAmounts(plan, "", text)).toThrow();
  });

  test.each([[0, 1], [1, 0], [2, 1], [1.5, 2], [1, 1.5], [1, 0x100000000]])(
    "rejects counts %s selected and %s pending", (selected, pending) => {
      expect(() => planApprovalFunding(amounts(100n), empty, cellMinimum, selected, pending)).toThrow();
    },
  );

  test("rejects invalid capacities, negative balances and overflowing queue totals", () => {
    expect(() => planApprovalFunding(amounts(100n), empty, 0n, 1, 1)).toThrow();
    expect(() => planApprovalFunding(amounts(-1n), empty, cellMinimum, 1, 1)).toThrow();
    expect(() => planApprovalFunding(empty, amounts(0n, -1n), cellMinimum, 1, 1)).toThrow();
    for (const unit of [{ native: CREATION_CKB.max, token: 0n }, amounts(0n, CREATION_TOKEN_MAX)]) {
      expect(() => planApprovalFunding(unit, empty, cellMinimum, 1, 2)).toThrow();
    }
  });

  test("keeps the largest supported values exact and rejects excess precision or overflow", () => {
    const max = { native: CREATION_CKB.max, token: CREATION_TOKEN_MAX };
    const plan = planApprovalFunding(max, empty, cellMinimum, 1, 1);
    const native = "184467440737.09551615", token = max.token.toString();
    expect(reviewDepositAmounts(plan, native, token)).toEqual({ deposit: max, remaining: empty });
    expect(() => reviewDepositAmounts(plan, "184467440737.09551616", token)).toThrow();
    expect(() => reviewDepositAmounts(plan, native, (max.token + 1n).toString())).toThrow();
    expect(() => reviewDepositAmounts(plan, native + "0", token)).toThrow();
  });
});

test("funding links omit zero fields and preserve ungrouped decimals and large integers", () => {
  const token = (1n << 96n) + 7n;
  expect(rewardDepositHref(campaign, empty)).toBe(funding);
  expect(rewardDepositHref(campaign, amounts(400n))).toBe(`${funding}?native=400`);
  expect(rewardDepositHref(campaign, amounts(0n, token))).toBe(`${funding}?token=${token}`);
  expect(rewardDepositHref(campaign, { native: 1234n * CKB + 1n, token }))
    .toBe(`${funding}?native=1234.00000001&token=${token}`);
});
