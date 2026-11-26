import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import { localDayKey, parseLocalCalendarDay } from "../shared/budgetSnapshotGeneration.js";
import {
  BUDGET_LIFECYCLE_CONFIRMATIONS,
  budgetLifecycleDryRun,
  budgetLifecycleRealWrite,
} from "./lib/budgetLifecycle.js";
import { catchUpHistoricalOccurrences } from "./lib/budgetOccurrenceModel.js";
import { budgetScheduleSuccessorDryRun } from "./lib/budgetScheduleSuccessor.js";
import {
  BUDGET_SNAPSHOT_OCCURRENCE_CONFIRMATIONS,
  budgetSnapshotOccurrenceDryRun,
  budgetSnapshotOccurrenceRealWrite,
} from "./lib/budgetSnapshotOccurrence.js";

const june30 = "2026-06-30";
const july30 = "2026-07-30";
const july31 = "2026-07-31";
const iso = (day: string) => parseLocalCalendarDay(day).toISOString();
const asOf = parseLocalCalendarDay("2026-11-26");
const snapshotsFor = (db: Database.Database) => db.prepare(
  "SELECT * FROM budgetSnapshots WHERE budgetId = 1 ORDER BY id",
).all() as Array<{
  id: number; occurrenceDate: string; dueDate: string; cycleIndex: number; resolvedTarget: number | null; updatedAt: string;
}>;
const transactionsFor = (db: Database.Database) => db.prepare("SELECT * FROM transactions ORDER BY id").all();
const dueDateFor = (db: Database.Database) => (
  db.prepare("SELECT dueDate FROM budgets WHERE id = 1").get() as { dueDate: string }
).dueDate;

const makeFixture = (frequency: "once" | "weekly" = "once") => {
  const db = new Database(":memory:");
  db.exec(readFileSync(new URL("../schema/prototype-schema.sql", import.meta.url), "utf8"));
  const timestamp = "2026-06-01T00:00:00.000Z";
  db.exec(`INSERT INTO buckets (id,name,minPercentage,maxPercentage,isActive,displayOrder,excludeFromReports,createdAt,updatedAt)
    VALUES (1,'Savings',0,100,1,1,0,'${timestamp}','${timestamp}');
    INSERT INTO categories (id,name,bucketId,isActive,createdAt,updatedAt) VALUES (1,'Savings',1,1,'${timestamp}','${timestamp}');
    INSERT INTO accounts (id,name,isActive,isCredit,createdAt,updatedAt) VALUES (1,'Fixture',1,0,'${timestamp}','${timestamp}');
    INSERT INTO recipients (id,name,isActive,createdAt,updatedAt) VALUES (1,'Fixture',1,'${timestamp}','${timestamp}');`);
  db.prepare(`INSERT INTO budgets (id,description,categoryId,accountId,recipientId,amount,frequency,isGoal,
    isFlexible,isActive,remainingCyclesTotal,projectionStartsOn,dueDate,createdAt,updatedAt)
    VALUES (1,'Fixture goal',1,1,1,-100,@frequency,1,0,1,@cycles,@scheduled,@due,@timestamp,@timestamp)`)
    .run({ frequency, cycles: frequency === "once" ? null : 4, scheduled: iso(june30),
      due: iso(frequency === "once" ? july31 : june30), timestamp });
  db.prepare(`INSERT INTO budgetSnapshots (id,budgetId,occurrenceDate,dueDate,cycleIndex,description,
    categoryId,accountId,recipientId,amount,frequency,isGoal,isFlexible,isActive,isHistorical,resolvedTarget,
    sourceBudgetUpdatedAt,createdAt,updatedAt)
    VALUES (100,1,@day,@day,1,'Fixture goal',1,1,1,-100,@frequency,1,0,1,0,275,@timestamp,@timestamp,@timestamp)`)
    .run({ day: iso(june30), frequency, timestamp });
  db.prepare(`INSERT INTO transactions (id,categoryId,accountId,recipientId,date,amount,transactionCost,
    isTransfer,budgetId,occurrenceDate,budgetSnapshotId) VALUES
    (10,1,1,1,@day,-30,-2,0,1,@day,100),
    (11,1,1,1,@day,-20,NULL,0,NULL,NULL,100)`).run({ day: iso(june30) });
  return db;
};

const correction = { snapshotId: 100, amount: -100, transactionCost: null, isFlexible: false, dueDate: july30 };
const review = (db: Database.Database, input = correction) =>
  budgetSnapshotOccurrenceDryRun(db, input, "correct");
const save = (db: Database.Database, input: typeof correction, fingerprint = review(db, input).planFingerprint) =>
  budgetSnapshotOccurrenceRealWrite(db, {
    ...input, dryRunReviewed: true, confirmation: BUDGET_SNAPSHOT_OCCURRENCE_CONFIRMATIONS.correct,
    expectedPlanFingerprint: fingerprint,
  }, "correct");

{
  const db = makeFixture();
  const beforeSnapshot = snapshotsFor(db)[0];
  const beforeTransactions = transactionsFor(db);
  const aligned = { ...correction, alignOneTimeDefinition: true };
  const dryRun = review(db, aligned);
  assert.deepEqual(dryRun.definitionDateChange, { from: july31, to: july30 });
  assert.deepEqual(snapshotsFor(db), [beforeSnapshot], "review changes no snapshots");
  assert.equal(dueDateFor(db), iso(july31));
  const write = save(db, aligned, dryRun.planFingerprint);
  assert.equal(write.ok, true);
  assert.deepEqual(write.rowsChanged, { budgetSnapshots: 1, transactions: 0, budgets: 1, total: 2 });
  assert.equal(dueDateFor(db), iso(july30));
  assert.equal(catchUpHistoricalOccurrences(db, 1, asOf), 0, "catch-up must not store June 30 or July 31");
  assert.equal(catchUpHistoricalOccurrences(db, 1, asOf), 0, "catch-up can be repeated safely");
  const [afterSnapshot] = snapshotsFor(db);
  assert.deepEqual(snapshotsFor(db), [{
    ...beforeSnapshot, dueDate: iso(july30), updatedAt: afterSnapshot.updatedAt,
  }]);
  for (const day of [june30, july30]) {
    assert.equal(budgetSnapshotOccurrenceDryRun(db, {
      budgetId: 1, occurrenceDate: iso(day),
    }, "create").ok, false, "neither reserved date can materialize another snapshot");
  }
  assert.deepEqual(transactionsFor(db), beforeTransactions);
  db.close();
}

{
  const db = makeFixture();
  assert.throws(() => review(db, { ...correction, dueDate: "2026-02-30" }), /occurrence_due_date_invalid/);
  const occupied = { ...correction, dueDate: july31 };
  const dryRun = review(db, occupied);
  assert.ok(dryRun.planFingerprint);
  const materialize = { budgetId: 1, occurrenceDate: iso(july31) };
  const create = budgetSnapshotOccurrenceDryRun(db, materialize, "create");
  assert.equal(budgetSnapshotOccurrenceRealWrite(db, {
    ...materialize, dryRunReviewed: true, confirmation: BUDGET_SNAPSHOT_OCCURRENCE_CONFIRMATIONS.create,
    expectedPlanFingerprint: create.planFingerprint,
  }, "create").ok, true);
  const prior = snapshotsFor(db);
  const transactions = transactionsFor(db);
  assert.equal(review(db, occupied).code, "occurrence_due_date_occupied");
  assert.equal(save(db, occupied, dryRun.planFingerprint).code, "occurrence_due_date_occupied");
  const aligned = { ...correction, alignOneTimeDefinition: true };
  assert.equal(review(db, aligned).code, "occurrence_definition_date_occupied");
  assert.deepEqual(snapshotsFor(db), prior);
  assert.deepEqual(transactionsFor(db), transactions);
  assert.equal(save(db, correction).ok, true, "another date can be saved after a refusal");
  assert.equal(dueDateFor(db), iso(july31), "occurrence-only leaves the definition date in place");
  db.close();
}

{
  const db = makeFixture("weekly");
  const before = snapshotsFor(db)[0];
  const beforeTransactions = transactionsFor(db);
  assert.equal(review(db, { ...correction, dueDate: "2026-07-07" }).code, "occurrence_due_date_recurring_cycle");
  const future = new Date();
  future.setDate(future.getDate() + 40);
  const futureDay = localDayKey(future);
  const reschedule = { ...correction, dueDate: futureDay };
  assert.equal(save(db, reschedule).ok, true);
  assert.equal(catchUpHistoricalOccurrences(db, 1, asOf), 3, "catch-up fills only the other weekly cycles");
  assert.deepEqual(snapshotsFor(db).map((row) => localDayKey(row.occurrenceDate)),
    [june30, "2026-07-07", "2026-07-14", "2026-07-21"]);
  const scheduleDefinition = {
    description: "Fixture goal", categoryId: 1, accountId: 1, recipientId: 1, amount: -250,
    transactionCost: null, frequency: "weekly", frequencyDetails: null, isGoal: true, isFlexible: false,
    goalPercentage: null, goalDirection: null, remainingCyclesTotal: 4, dueDate: iso(june30),
  };
  const definition = { ...scheduleDefinition, id: 1, isActive: true, asOf: localDayKey(asOf) };
  const afterCatchUp = snapshotsFor(db);
  const dryRun = budgetLifecycleDryRun(db, definition, "update");
  assert.ok(dryRun.planFingerprint, dryRun.validationErrors.join(", "));
  assert.equal(budgetLifecycleRealWrite(db, {
    ...definition, dryRunReviewed: true, confirmation: BUDGET_LIFECYCLE_CONFIRMATIONS.update,
    expectedPlanFingerprint: dryRun.planFingerprint,
  }, "update").ok, true);
  const [corrected] = snapshotsFor(db);
  assert.equal(corrected.id, before.id);
  assert.equal(corrected.dueDate, iso(futureDay));
  assert.equal(corrected.resolvedTarget, before.resolvedTarget);
  assert.equal(corrected.cycleIndex, before.cycleIndex);
  assert.deepEqual(snapshotsFor(db), afterCatchUp, "ordinary definition edits preserve all frozen snapshots");
  assert.deepEqual(transactionsFor(db), beforeTransactions);
  const successor = budgetScheduleSuccessorDryRun(db, {
    budgetId: definition.id, asOf: definition.asOf, definition: { ...scheduleDefinition, dueDate: iso(futureDay) },
  });
  assert.equal(successor.ok, true);
  assert.equal(successor.transferredOccurrenceCount, 0, "a corrected historical cycle is never a future prepaid transfer");
  db.close();
}

console.log("Budget occurrence date correction: PASS (alignment and catch-up, conflict refusal, historical freeze)");
