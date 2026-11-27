import assert from "node:assert/strict";
import Database from "better-sqlite3";
import {
  BUDGET_SNAPSHOT_OCCURRENCE_CONFIRMATIONS,
  budgetSnapshotOccurrenceDryRun,
  budgetSnapshotOccurrenceRealWrite,
  type BudgetSnapshotOccurrenceAction,
} from "./lib/budgetSnapshotOccurrence.js";
import {
  BUDGET_FROM_TRANSACTION_CONFIRMATION,
  budgetFromTransactionDryRun,
  budgetFromTransactionRealWrite,
} from "./lib/budgetFromTransaction.js";
import { transactionBasicDryRun } from "./lib/transactionBasicDryRun.js";

const db = new Database(":memory:");
db.exec(`
  CREATE TABLE budgets (
    id INTEGER PRIMARY KEY, description TEXT NOT NULL, categoryId INTEGER NOT NULL,
    paymentChannelId INTEGER,
    accountId INTEGER, recipientId INTEGER, amount REAL NOT NULL,
    transactionCost REAL, frequency TEXT NOT NULL, frequencyDetails TEXT,
    isGoal INTEGER NOT NULL, isFlexible INTEGER NOT NULL, goalPercentage REAL,
    goalDirection TEXT, isActive INTEGER NOT NULL, remainingCyclesTotal INTEGER,
    dueDate TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
  );
  CREATE TABLE budgetSnapshots (
    id INTEGER PRIMARY KEY, budgetId INTEGER NOT NULL, occurrenceDate TEXT NOT NULL,
    dueDate TEXT NOT NULL, cycleIndex INTEGER NOT NULL, description TEXT NOT NULL,
    categoryId INTEGER NOT NULL, accountId INTEGER, recipientId INTEGER,
    amount REAL NOT NULL, transactionCost REAL, frequency TEXT NOT NULL,
    frequencyDetails TEXT, isGoal INTEGER NOT NULL, isFlexible INTEGER NOT NULL,
    goalPercentage REAL, goalDirection TEXT, remainingCyclesTotal INTEGER,
    isHistorical INTEGER NOT NULL, sourceBudgetUpdatedAt TEXT NOT NULL,
    createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
  );
  CREATE TABLE transactions (
    id INTEGER PRIMARY KEY, categoryId INTEGER NOT NULL, accountId INTEGER,
    recipientId INTEGER NOT NULL, date TEXT NOT NULL, amount REAL NOT NULL,
    description TEXT, transactionCost REAL, transferPairId INTEGER,
    isTransfer INTEGER, budgetId INTEGER, occurrenceDate TEXT,
    budgetSnapshotId INTEGER
  );
  CREATE TABLE buckets (id INTEGER PRIMARY KEY);
  CREATE TABLE categories (id INTEGER PRIMARY KEY, bucketId INTEGER NOT NULL);
  CREATE TABLE accounts (id INTEGER PRIMARY KEY, name TEXT, currency TEXT);
  CREATE TABLE recipients (id INTEGER PRIMARY KEY);
  CREATE TABLE paymentMethods (id INTEGER PRIMARY KEY);
  CREATE TABLE smsImportTemplates (id INTEGER PRIMARY KEY);
`);
db.exec(`
  INSERT INTO buckets (id) VALUES (1);
  INSERT INTO categories (id, bucketId) VALUES (10, 1);
  INSERT INTO accounts (id, name, currency) VALUES
    (20, 'Fixture Cash', 'KES'), (21, 'Fixture Wallet', 'kes'),
    (22, 'Unknown currency', NULL), (23, 'Other currency', 'USD');
  INSERT INTO recipients (id) VALUES (30);
`);

const now = "2026-07-24T00:00:00.000Z";
db.prepare(`INSERT INTO budgets (
  id, description, categoryId, accountId, recipientId, amount, transactionCost,
  frequency, frequencyDetails, isGoal, isFlexible, goalPercentage, goalDirection,
  isActive, remainingCyclesTotal, dueDate, createdAt, updatedAt
) VALUES (1, 'Monthly', 10, 20, 30, -100, -2, 'monthly',
  '{"dayOfMonth":15}', 0, 0, NULL, NULL, 1, NULL,
  '2026-07-15T00:00:00.000Z', @now, @now)`).run({ now });

const insertTransaction = db.prepare(`INSERT INTO transactions (
  id, categoryId, accountId, recipientId, date, amount, description,
  transactionCost, transferPairId, isTransfer, budgetId, occurrenceDate,
  budgetSnapshotId
) VALUES (
  @id, @categoryId, 20, 30, '2026-08-15T10:00:00.000Z', -100, @description,
  -2, NULL, 0, @budgetId, @occurrenceDate, @budgetSnapshotId
)`);
insertTransaction.run({
  id: 100,
  categoryId: 10,
  description: "Target",
  budgetId: null,
  occurrenceDate: null,
  budgetSnapshotId: null,
});
insertTransaction.run({
  id: 103,
  categoryId: 10,
  description: "Create Budget",
  budgetId: null,
  occurrenceDate: null,
  budgetSnapshotId: null,
});
insertTransaction.run({
  id: 101,
  categoryId: 99,
  description: "Mismatch",
  budgetId: null,
  occurrenceDate: null,
  budgetSnapshotId: null,
});

const reviewedWrite = (
  action: BudgetSnapshotOccurrenceAction,
  input: Record<string, unknown>,
) => {
  const dryRun = budgetSnapshotOccurrenceDryRun(db, input, action);
  assert.equal(dryRun.ok, true);
  assert.ok(dryRun.planFingerprint);
  return budgetSnapshotOccurrenceRealWrite(
    db,
    {
      ...input,
      dryRunReviewed: true,
      confirmation: BUDGET_SNAPSHOT_OCCURRENCE_CONFIRMATIONS[action],
      expectedPlanFingerprint: dryRun.planFingerprint,
    },
    action,
  );
};

const createInput = {
  budgetId: 1,
  occurrenceDate: "2026-08-15",
};
const createResult = reviewedWrite("create", createInput);
assert.equal(createResult.sqliteMutated, true);
assert.equal(createResult.rowsChanged.budgetSnapshots, 1);
const snapshot = db
  .prepare("SELECT * FROM budgetSnapshots WHERE budgetId = 1")
  .get() as Record<string, unknown>;
assert.ok(snapshot);

const duplicateResult = reviewedWrite("create", createInput);
assert.equal(duplicateResult.sqliteMutated, false);
assert.equal(
  (
    db
      .prepare("SELECT COUNT(*) AS count FROM budgetSnapshots WHERE budgetId = 1")
      .get() as { count: number }
  ).count,
  1,
);

const beforeLink = db.prepare("SELECT * FROM transactions WHERE id = 100").get();
const linkResult = reviewedWrite("link", {
  snapshotId: Number(snapshot.id),
  transactionId: 100,
});
assert.equal(linkResult.rowsChanged.transactions, 1);
const afterLink = db.prepare("SELECT * FROM transactions WHERE id = 100").get() as
  Record<string, unknown>;
for (const [key, value] of Object.entries(beforeLink as Record<string, unknown>)) {
  if (!["budgetSnapshotId", "budgetId", "occurrenceDate"].includes(key)) {
    assert.deepEqual(afterLink[key], value);
  }
}
assert.equal(afterLink.budgetSnapshotId, snapshot.id);

const secondLinkResult = reviewedWrite("link", {
  snapshotId: Number(snapshot.id),
  transactionId: 101,
});
assert.equal(secondLinkResult.rowsChanged.transactions, 1);
const linkedContribution = (
  db
    .prepare(
      `SELECT COALESCE(SUM(amount + COALESCE(transactionCost, 0)), 0) AS total
       FROM transactions WHERE budgetSnapshotId = ?`,
    )
    .get(Number(snapshot.id)) as { total: number }
).total;

db.prepare("UPDATE budgets SET isActive = 0 WHERE id = 1").run();
const linkedDelete = budgetSnapshotOccurrenceDryRun(
  db,
  { snapshotId: Number(snapshot.id) },
  "delete",
);
assert.equal(linkedDelete.ok, false);
assert.ok(linkedDelete.validationErrors.includes("snapshot_linked"));

const unlinkResult = reviewedWrite("unlink", {
  transactionId: 100,
  snapshotId: Number(snapshot.id),
});
assert.equal(unlinkResult.rowsChanged.transactions, 1);
const afterUnlink = db.prepare("SELECT * FROM transactions WHERE id = 100").get() as
  Record<string, unknown>;
assert.equal(afterUnlink.budgetSnapshotId, null);
assert.equal(afterUnlink.budgetId, null);
assert.equal(afterUnlink.occurrenceDate, null);
assert.ok(
  db.prepare("SELECT id FROM transactions WHERE id = 100").get(),
  "unlink retains the Transaction",
);
assert.ok(
  db
    .prepare("SELECT id FROM budgetSnapshots WHERE id = ?")
    .get(Number(snapshot.id)),
  "unlink retains the Budget occurrence",
);
const remainingLinkedTransaction = db
  .prepare("SELECT budgetSnapshotId FROM transactions WHERE id = 101")
  .get() as { budgetSnapshotId: number | null };
assert.equal(remainingLinkedTransaction.budgetSnapshotId, snapshot.id);
const contributionAfterFirstUnlink = (
  db
    .prepare(
      `SELECT COALESCE(SUM(amount + COALESCE(transactionCost, 0)), 0) AS total
       FROM transactions WHERE budgetSnapshotId = ?`,
    )
    .get(Number(snapshot.id)) as { total: number }
).total;
assert.notEqual(contributionAfterFirstUnlink, linkedContribution);

const finalUnlinkResult = reviewedWrite("unlink", {
  transactionId: 101,
  snapshotId: Number(snapshot.id),
});
assert.equal(finalUnlinkResult.rowsChanged.transactions, 1);
assert.ok(
  db.prepare("SELECT id FROM transactions WHERE id = 101").get(),
  "unlink retains the final Transaction",
);
assert.ok(
  db
    .prepare("SELECT id FROM budgetSnapshots WHERE id = ?")
    .get(Number(snapshot.id)),
  "a zero-linked occurrence remains accessible",
);
assert.equal(
  (
    db
      .prepare("SELECT COUNT(*) AS count FROM transactions WHERE budgetSnapshotId = ?")
      .get(Number(snapshot.id)) as { count: number }
  ).count,
  0,
);
assert.equal(
  (
    db
      .prepare(
        `SELECT COALESCE(SUM(amount + COALESCE(transactionCost, 0)), 0) AS total
         FROM transactions WHERE budgetSnapshotId = ?`,
      )
      .get(Number(snapshot.id)) as { total: number }
  ).total,
  0,
);

insertTransaction.run({
  id: 102,
  categoryId: 10,
  description: "Legacy",
  budgetId: 1,
  occurrenceDate: "2026-08-15T00:00:00.000Z",
  budgetSnapshotId: null,
});
const ambiguousDelete = budgetSnapshotOccurrenceDryRun(
  db,
  { snapshotId: Number(snapshot.id) },
  "delete",
);
assert.equal(ambiguousDelete.ok, false);
assert.ok(
  ambiguousDelete.validationErrors.includes(
    "ambiguous_legacy_snapshot_reference",
  ),
);
db.prepare("DELETE FROM transactions WHERE id = 102").run();
const deleteResult = reviewedWrite("delete", {
  snapshotId: Number(snapshot.id),
});
assert.equal(deleteResult.rowsChanged.budgetSnapshots, 1);

const beforeRollbackCount = (
  db.prepare("SELECT COUNT(*) AS count FROM budgetSnapshots").get() as {
    count: number;
  }
).count;
db.prepare("UPDATE transactions SET isTransfer = 1 WHERE id = 101").run();
const refusedAtomic = budgetSnapshotOccurrenceDryRun(
  db,
  {
    budgetId: 1,
    occurrenceDate: "2026-09-15",
    transactionId: 101,
  },
  "createAndLink",
);
assert.equal(refusedAtomic.ok, false);
assert.ok(
  refusedAtomic.validationErrors.includes("transfer_transaction_not_supported"),
);
assert.equal(
  (
    db.prepare("SELECT COUNT(*) AS count FROM budgetSnapshots").get() as {
      count: number;
    }
  ).count,
  beforeRollbackCount,
);

const createAndLink = reviewedWrite("createAndLink", {
  budgetId: 1,
  occurrenceDate: "2026-09-15",
  transactionId: 100,
});
assert.equal(createAndLink.rowsChanged.budgetSnapshots, 1);
assert.equal(createAndLink.rowsChanged.transactions, 1);
reviewedWrite("create", {
  budgetId: 1,
  occurrenceDate: "2026-10-15",
});
const replacementSnapshot = db
  .prepare(
    "SELECT * FROM budgetSnapshots WHERE budgetId = 1 ORDER BY id DESC LIMIT 1",
  )
  .get() as Record<string, unknown>;
const currentSnapshotId = Number(
  (
    db.prepare("SELECT budgetSnapshotId FROM transactions WHERE id = 100").get() as {
      budgetSnapshotId: number;
    }
  ).budgetSnapshotId,
);
const changeResult = reviewedWrite("changeLink", {
  transactionId: 100,
  snapshotId: Number(replacementSnapshot.id),
  expectedCurrentSnapshotId: currentSnapshotId,
});
assert.equal(changeResult.rowsChanged.transactions, 1);
assert.equal(
  (
    db.prepare("SELECT budgetSnapshotId FROM transactions WHERE id = 100").get() as {
      budgetSnapshotId: number;
    }
  ).budgetSnapshotId,
  replacementSnapshot.id,
);

const fromTransactionInput = {
  definition: {
    description: "From transaction",
    categoryId: 10,
    accountId: 20,
    recipientId: 30,
    amount: -100,
    transactionCost: -2,
    frequency: "monthly",
    frequencyDetails: { dayOfMonth: 15 },
    isGoal: false,
    isFlexible: false,
    goalPercentage: null,
    goalDirection: null,
    remainingCyclesTotal: null,
    dueDate: "2026-10-15T00:00:00.000Z",
  },
  transactionId: 103,
  occurrenceDate: "2026-10-15",
};
db.prepare("UPDATE accounts SET currency = NULL WHERE id = 20").run();
const fromTransactionDryRun = budgetFromTransactionDryRun(
  db,
  fromTransactionInput,
);
assert.equal(fromTransactionDryRun.ok, true);
assert.equal(fromTransactionDryRun.accountDifference, undefined);
const fromTransactionWrite = budgetFromTransactionRealWrite(db, {
  ...fromTransactionInput,
  dryRunReviewed: true,
  confirmation: BUDGET_FROM_TRANSACTION_CONFIRMATION,
  expectedPlanFingerprint: fromTransactionDryRun.planFingerprint,
});
assert.equal(fromTransactionWrite.ok, true);
assert.deepEqual(fromTransactionWrite.rowsChanged, {
  budgets: 1,
  budgetSnapshots: 1,
  transactions: 1,
  total: 3,
});
db.prepare("UPDATE accounts SET currency = 'KES' WHERE id = 20").run();

const transactionRow = db.prepare("SELECT * FROM transactions WHERE id = ?");
const linkage = db.prepare(
  "SELECT budgetSnapshotId, budgetId, occurrenceDate FROM transactions WHERE id = ?",
);
const clearedLinkage = { budgetSnapshotId: null, budgetId: null, occurrenceDate: null };
const replacementId = Number(replacementSnapshot.id);
const unlink = { transactionId: 100, snapshotId: replacementId };
const legacyDate = "2026-10-16T00:00:00.000Z";
db.prepare("UPDATE budgetSnapshots SET dueDate = ? WHERE id = ?").run(legacyDate, replacementId);
db.prepare("UPDATE transactions SET budgetId = 1, occurrenceDate = ? WHERE id = 100").run(legacyDate);

const basicUnlink = transactionBasicDryRun(db, {
  id: 100, classification: "expense", accountId: 20, categoryId: 10, recipientId: 30,
  date: now, description: "Target", amount: -100, transactionCost: -2, budgetSnapshotId: null,
}, "update", { costBudget: true });
assert.ok(basicUnlink.validationErrors.includes("budget_legacy_reference_review_required"));
const originalLinkedTransaction = transactionRow.get(100) as Record<string, unknown>;
assert.equal(reviewedWrite("unlink", unlink).unlinkReview?.legacyReference?.ambiguous, false);
assert.deepEqual(transactionRow.get(100), { ...originalLinkedTransaction, ...clearedLinkage });
assert.equal(
  (db.prepare("SELECT dueDate FROM budgetSnapshots WHERE id = ?").get(replacementId) as Record<string, unknown>).dueDate,
  legacyDate,
);

db.prepare("UPDATE transactions SET budgetId = 1, occurrenceDate = ?, budgetSnapshotId = ? WHERE id = 100")
  .run("2026-08-15T00:00:00.000Z", replacementId);
assert.equal(
  budgetSnapshotOccurrenceDryRun(db, unlink, "unlink").code,
  "budget_legacy_reference_review_required",
);
assert.equal(
  budgetSnapshotOccurrenceDryRun(db, { transactionId: 100, clearLegacyReferences: true }, "unlink").code,
  "transaction_snapshot_link_stale",
);
const explicitUnlink = { ...unlink, clearLegacyReferences: true };
const legacyReview = budgetSnapshotOccurrenceDryRun(db, explicitUnlink, "unlink");
assert.equal(legacyReview.unlinkReview?.legacyReference?.ambiguous, true);
assert.ok(legacyReview.unlinkReview?.selectedOccurrence);
assert.equal(legacyReview.unlinkReview?.legacyReference?.budget?.id, 1);
db.prepare("UPDATE transactions SET occurrenceDate = ? WHERE id = 100").run("2026-08-16T00:00:00.000Z");
const staleTransaction = transactionRow.get(100);
const staleUnlink = budgetSnapshotOccurrenceRealWrite(db, {
  ...explicitUnlink, expectedPlanFingerprint: legacyReview.planFingerprint,
  dryRunReviewed: true, confirmation: BUDGET_SNAPSHOT_OCCURRENCE_CONFIRMATIONS.unlink,
}, "unlink");
assert.equal(staleUnlink.code, "budget_snapshot_occurrence_plan_stale");
assert.deepEqual(transactionRow.get(100), staleTransaction);
reviewedWrite("unlink", explicitUnlink);
assert.deepEqual(linkage.get(100), clearedLinkage);

db.prepare("UPDATE transactions SET budgetId = 1, occurrenceDate = ? WHERE id = 100").run(legacyDate);
assert.equal(
  budgetSnapshotOccurrenceDryRun(db, { transactionId: 100 }, "unlink").code,
  "budget_legacy_reference_review_required",
);
const leftover = { transactionId: 100, clearLegacyReferences: true };
const leftoverReview = budgetSnapshotOccurrenceDryRun(db, leftover, "unlink");
assert.equal(leftoverReview.wouldMutate, true);
assert.equal(leftoverReview.unlinkReview?.legacyReference?.ambiguous, false);
assert.ok(leftoverReview.unlinkReview?.legacyReference?.matchedOccurrence);
const otherDueDate = db.prepare("SELECT dueDate FROM budgetSnapshots WHERE id = ?")
  .get(currentSnapshotId) as { dueDate: string };
db.prepare("UPDATE budgetSnapshots SET dueDate = ? WHERE id = ?").run(legacyDate, currentSnapshotId);
assert.equal(
  budgetSnapshotOccurrenceDryRun(db, leftover, "unlink").unlinkReview?.legacyReference?.ambiguous,
  true,
);
assert.equal(budgetSnapshotOccurrenceRealWrite(db, {
  ...leftover, expectedPlanFingerprint: leftoverReview.planFingerprint,
  dryRunReviewed: true, confirmation: BUDGET_SNAPSHOT_OCCURRENCE_CONFIRMATIONS.unlink,
}, "unlink").code, "budget_snapshot_occurrence_plan_stale");
db.prepare("UPDATE budgetSnapshots SET dueDate = ? WHERE id = ?").run(otherDueDate.dueDate, currentSnapshotId);
reviewedWrite("unlink", leftover);
assert.deepEqual(linkage.get(100), clearedLinkage);
assert.equal(reviewedWrite("unlink", leftover).sqliteMutated, false);

const crossAccount = {
  ...fromTransactionInput,
  transactionId: 100,
  occurrenceDate: legacyDate,
  definition: {
    ...fromTransactionInput.definition,
    accountId: 21,
    frequency: "once",
    frequencyDetails: null,
    isGoal: true,
    isFlexible: true,
    dueDate: legacyDate,
  },
};
for (const [accountId, code] of [
  [22, "budget_from_transaction_currency_unknown"],
  [23, "budget_from_transaction_currency_mismatch"],
] as const) {
  assert.equal(budgetFromTransactionDryRun(db, {
    ...crossAccount, definition: { ...crossAccount.definition, accountId },
  }).code, code);
}
const crossReview = budgetFromTransactionDryRun(db, crossAccount);
assert.equal(crossReview.accountDifference?.transactionAccount.name, "Fixture Cash");
assert.equal(crossReview.accountDifference?.budgetAccount.name, "Fixture Wallet");
const approveCreation = (expectedPlanFingerprint: string | undefined) => ({
  ...crossAccount, expectedPlanFingerprint,
  dryRunReviewed: true, confirmation: BUDGET_FROM_TRANSACTION_CONFIRMATION,
});
db.prepare("UPDATE accounts SET name = 'Renamed Wallet' WHERE id = 21").run();
assert.equal(budgetFromTransactionRealWrite(db, approveCreation(crossReview.planFingerprint)).code,
  "budget_from_transaction_plan_stale");
const refreshedCrossReview = budgetFromTransactionDryRun(db, crossAccount);
db.exec("CREATE TRIGGER fail_fixture_snapshot BEFORE INSERT ON budgetSnapshots BEGIN SELECT RAISE(ABORT, 'fixture failure'); END");
assert.throws(() => budgetFromTransactionRealWrite(db, approveCreation(refreshedCrossReview.planFingerprint)));
assert.deepEqual(linkage.get(100), clearedLinkage);
assert.equal(db.prepare("SELECT id FROM budgets WHERE id = ?").get(refreshedCrossReview.targetBudgetId), undefined);
db.exec("DROP TRIGGER fail_fixture_snapshot");
const crossWrite = budgetFromTransactionRealWrite(db, approveCreation(refreshedCrossReview.planFingerprint));
assert.deepEqual(crossWrite.rowsChanged, { budgets: 1, budgetSnapshots: 1, transactions: 1, total: 3 });
const crossSnapshot = db.prepare("SELECT id, accountId FROM budgetSnapshots WHERE budgetId = ?")
  .get(crossWrite.targetBudgetId) as { id: number; accountId: number };
assert.equal(crossSnapshot.accountId, 21);
assert.deepEqual(
  db.prepare("SELECT accountId FROM budgets WHERE id = ?").get(crossWrite.targetBudgetId),
  { accountId: 21 },
);
assert.deepEqual(
  db.prepare("SELECT accountId, amount, transactionCost FROM transactions WHERE id = 100").get(),
  { accountId: 20, amount: -100, transactionCost: -2 },
);
assert.deepEqual(
  db.prepare("SELECT COUNT(*) AS count, SUM(amount + transactionCost) AS progress FROM transactions WHERE budgetSnapshotId = ?")
    .get(crossSnapshot.id),
  { count: 1, progress: -102 },
);

db.close();
console.log("Budget snapshot occurrence lifecycle: PASS");
console.log("Checks: create, duplicate reuse, link, unlink, delete refusals, atomic link");
