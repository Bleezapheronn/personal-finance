import { LocalApiError, localApiPost } from "../../api/localApiClient";

export type BudgetSnapshotOccurrenceAction =
  | "delete"
  | "create"
  | "link"
  | "changeLink"
  | "unlink"
  | "createAndLink"
  | "setActive"
  | "correct";

export interface BudgetSnapshotOccurrenceInput {
  snapshotId?: number;
  budgetId?: number;
  transactionId?: number;
  expectedCurrentSnapshotId?: number;
  clearLegacyReferences?: true;
  occurrenceDate?: Date | string;
  isActive?: boolean;
  amount?: number;
  transactionCost?: number | null;
  isFlexible?: boolean;
  dueDate?: string;
  alignOneTimeDefinition?: boolean;
}

export interface BudgetSnapshotOccurrenceResponse {
  ok: boolean;
  code?: string;
  action: BudgetSnapshotOccurrenceAction;
  dryRun: boolean;
  wouldMutate: boolean;
  sqliteMutated: boolean;
  dexieMutated: false;
  target: {
    snapshotId: number | null;
    budgetId: number | null;
    transactionId: number | null;
    occurrenceDate: string | null;
  };
  linkedTransactionCount: number;
  ambiguousLegacyReferenceCount: number;
  occurrenceReused: boolean;
  definitionDateChange?: { from: string; to: string };
  unlinkReview?: {
    selectedOccurrence?: { description: string; dueDate: string | null };
    legacyReference?: {
      budget?: { id: number | null; description?: string };
      occurrenceDate?: { day: string | null };
      matchedOccurrence?: { description: string; dueDate: string | null };
      ambiguous: boolean;
    };
  };
  rowsChanged: {
    budgetSnapshots: number;
    transactions: number;
    budgets: number;
    total: number;
  };
  validationErrors: string[];
  warnings: string[];
  planFingerprint?: string;
}

const CONFIRMATIONS: Record<BudgetSnapshotOccurrenceAction, string> = {
  delete: "delete one unlinked budget occurrence from sqlite",
  create: "create one budget occurrence in sqlite",
  link: "link one transaction to one budget occurrence in sqlite",
  changeLink: "change one transaction budget occurrence link in sqlite",
  unlink: "unlink one transaction from its budget occurrence in sqlite",
  createAndLink:
    "create one budget occurrence and link one transaction in sqlite",
  setActive: "change one historical budget occurrence active state in sqlite",
  correct: "correct one historical budget occurrence in sqlite",
};

const payload = (input: BudgetSnapshotOccurrenceInput) => ({
  ...input,
  ...(input.occurrenceDate instanceof Date
    ? { occurrenceDate: input.occurrenceDate.toISOString() }
    : {}),
});

const path = (
  action: BudgetSnapshotOccurrenceAction,
  operation: "dry-run" | "write",
) =>
  `/prototype/repositories/budget-snapshot-occurrences/${operation}/${action}`;

export const dryRunBudgetSnapshotOccurrence = async (
  action: BudgetSnapshotOccurrenceAction,
  input: BudgetSnapshotOccurrenceInput,
): Promise<BudgetSnapshotOccurrenceResponse> => {
  const result = await localApiPost<BudgetSnapshotOccurrenceResponse>(
    path(action, "dry-run"),
    payload(input),
  );
  if (!result.ok || !result.dryRun || !result.planFingerprint) {
    throw new LocalApiError(
      result.code ?? "budget_snapshot_occurrence_dry_run_failed",
      "Budget occurrence review failed.",
    );
  }
  return result;
};

export const writeBudgetSnapshotOccurrence = async (
  action: BudgetSnapshotOccurrenceAction,
  input: BudgetSnapshotOccurrenceInput,
  expectedPlanFingerprint: string,
): Promise<BudgetSnapshotOccurrenceResponse> => {
  const result = await localApiPost<BudgetSnapshotOccurrenceResponse>(
    path(action, "write"),
    {
      ...payload(input),
      dryRunReviewed: true,
      confirmation: CONFIRMATIONS[action],
      expectedPlanFingerprint,
    },
  );
  if (!result.ok) {
    throw new LocalApiError(
      result.code ?? "budget_snapshot_occurrence_write_failed",
      "Budget occurrence change failed.",
    );
  }
  return result;
};

export const executeReviewedBudgetSnapshotOccurrence = async (
  action: BudgetSnapshotOccurrenceAction,
  input: BudgetSnapshotOccurrenceInput,
): Promise<{
  dryRun: BudgetSnapshotOccurrenceResponse;
  write: BudgetSnapshotOccurrenceResponse;
}> => {
  const dryRun = await dryRunBudgetSnapshotOccurrence(action, input);
  const write = await writeBudgetSnapshotOccurrence(
    action,
    input,
    dryRun.planFingerprint!,
  );
  return { dryRun, write };
};

export const reviewAndUnlinkBudgetTransaction = async (
  input: Pick<BudgetSnapshotOccurrenceInput, "transactionId" | "snapshotId" | "clearLegacyReferences">,
): Promise<boolean> => {
  const review = await dryRunBudgetSnapshotOccurrence("unlink", input);
  if (!review.wouldMutate) return true;
  const selected = review.unlinkReview?.selectedOccurrence;
  const legacy = review.unlinkReview?.legacyReference;
  const lines = [
    selected
      ? `Remove the Budget link to ${selected.description}${selected.dueDate ? ` (${selected.dueDate})` : ""}?`
      : "Clear the legacy Budget reference from this transaction?",
  ];
  if (legacy) {
    lines.push("These saved fields will be cleared.");
    if (legacy.budget) {
      const id = legacy.budget.id === null ? "invalid ID" : `ID ${legacy.budget.id}`;
      lines.push(`Budget — ${legacy.budget.description ? `${legacy.budget.description} (${id})` : id}`);
    }
    if (legacy.occurrenceDate) {
      lines.push(`Occurrence date — ${legacy.occurrenceDate.day ?? "invalid date"}`);
    }
    if (legacy.matchedOccurrence) {
      const { description, dueDate } = legacy.matchedOccurrence;
      lines.push(`Matching occurrence — ${description}${dueDate ? ` (${dueDate})` : ""}`);
    }
    if (legacy.ambiguous) {
      lines.push("The saved fields cannot be verified as a single link to this occurrence. Confirm only if you intend to remove the displayed reference.");
    }
  }
  lines.push("The Transaction and any Budget occurrences will remain.");
  if (!window.confirm(lines.join("\n\n"))) return false;
  await writeBudgetSnapshotOccurrence("unlink", input, review.planFingerprint!);
  return true;
};
