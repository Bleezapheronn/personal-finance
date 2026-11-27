export const budgetOccurrenceErrorMessage = (error: unknown, fallback: string): string => {
  if (!error || typeof error !== "object" || !("code" in error)) return fallback;
  switch (error.code) {
    case "budget_legacy_reference_review_required":
    case "unsafe_legacy_linkage_conflict":
      return "A transaction still has a reference to an old Budget. Open Transaction Details and choose Review legacy budget reference.";
    case "budget_legacy_reference_absent":
      return "The legacy reference is already clear. Reload the transaction before reviewing its current Budget link.";
    case "ambiguous_legacy_snapshot_reference":
      return "A transaction still refers to this occurrence through a legacy Budget reference. Open Transaction Details and choose Review legacy budget reference, then retry deletion.";
    case "snapshot_linked":
      return "Unlink the transactions from this occurrence before deleting it.";
    case "occurrence_delete_requires_inactive_budget_definition":
      return "Deactivate the Budget definition before deleting the occurrence.";
    case "transaction_snapshot_link_stale":
    case "budget_snapshot_occurrence_plan_stale":
    case "batch_occurrence_plan_stale":
      return "The transaction or occurrence changed after review. Reload it and review the action again.";
    case "snapshot_not_found":
      return "This Budget occurrence could not be found. Reload the page to check its current state.";
    default:
      return fallback;
  }
};
