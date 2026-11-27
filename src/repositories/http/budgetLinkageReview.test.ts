import { afterEach, expect, it, vi } from "vitest";
import { localApiPost } from "../../api/localApiClient";
import { createBudgetFromTransactionInSqlite } from "./budgetFromTransactionWrite";
import { reviewAndUnlinkBudgetTransaction } from "./budgetSnapshotOccurrenceWrite";

vi.mock("../../api/localApiClient", async () => ({
  ...await vi.importActual<typeof import("../../api/localApiClient")>("../../api/localApiClient"),
  localApiPost: vi.fn(),
}));

const post = vi.mocked(localApiPost);

afterEach(() => {
  post.mockReset();
  vi.restoreAllMocks();
});

it("shows the accounts in the existing creation review and stops on cancel", async () => {
  post.mockResolvedValueOnce({
    ok: true, dryRun: true, planFingerprint: "review",
    accountDifference: {
      transactionAccount: { name: "Cash" },
      budgetAccount: { name: "M-Pesa" },
    },
  });
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false);

  await expect(createBudgetFromTransactionInSqlite({
    definition: {
      description: "Fixture goal", accountId: 2, categoryId: 1, recipientId: null,
      amount: -100, transactionCost: null, frequency: "once", frequencyDetails: null,
      isGoal: true, isFlexible: true, goalPercentage: null, goalDirection: null,
      remainingCyclesTotal: null, dueDate: "2026-11-30",
    },
    transactionId: 1,
    occurrenceDate: "2026-11-30",
  })).rejects.toMatchObject({ code: "budget_from_transaction_cancelled" });

  expect(confirm).toHaveBeenCalledWith(expect.stringContaining(
    "This transaction stays in Cash and contributes to the Budget on M-Pesa.",
  ));
  expect(post).toHaveBeenCalledTimes(1);
});

it("shows ambiguous legacy fields and submits only the confirmed reviewed unlink", async () => {
  const input = { transactionId: 2, clearLegacyReferences: true } as const;
  const review = {
    ok: true, dryRun: true, wouldMutate: true, planFingerprint: "legacy-review",
    unlinkReview: {
      legacyReference: {
        budget: { id: 9, description: "Old budget" },
        occurrenceDate: { day: "2026-02-05" },
        ambiguous: true,
      },
    },
  };
  post.mockResolvedValueOnce(review).mockResolvedValueOnce(review).mockResolvedValueOnce({ ok: true });
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);

  await expect(reviewAndUnlinkBudgetTransaction(input)).resolves.toBe(false);
  expect(post).toHaveBeenCalledTimes(1);
  expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("Old budget (ID 9)"));
  expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("2026-02-05"));
  expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("cannot be verified"));

  await expect(reviewAndUnlinkBudgetTransaction(input)).resolves.toBe(true);
  expect(post).toHaveBeenLastCalledWith(
    "/prototype/repositories/budget-snapshot-occurrences/write/unlink",
    expect.objectContaining({ ...input, dryRunReviewed: true, expectedPlanFingerprint: "legacy-review" }),
  );
});
