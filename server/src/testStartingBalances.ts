import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import { accountRealWrite, ACCOUNT_CREATE_WRITE_CONFIRMATION } from "./lib/accountWrite.js";
import { listTransactions } from "./lib/transactions.js";
import { readFirstUse, reviewStartingBalance, reviewStartingBalanceBatch, saveStartingBalance, saveStartingBalanceBatch } from "./lib/startingBalances.js";
import { readSqliteLogicalVerification } from "./lib/sqliteLogicalVerification.js";
import { PROVIDER_SMS_TEMPLATES } from "./lib/providerSmsTemplates.js";

const db = new Database(":memory:");
try {
  const migration = (name: string) =>
    readFileSync(new URL(`../../desktop/schema/production/${name}.sql`, import.meta.url), "utf8");
  db.exec(migration("001-initial"));
  db.exec(migration("002-schema-migration-index"));
  db.exec(migration("003-account-provider-key"));
  const create = (name: string, providerKey?: string, offerStartingBalance = false) =>
    accountRealWrite(db, {
      name, currency: "KES", providerKey, isCredit: providerKey === "fuliza",
      ...(offerStartingBalance ? { offerStartingBalance } : {}),
      dryRunReviewed: true, confirmation: ACCOUNT_CREATE_WRITE_CONFIRMATION,
    }, "create");
  const established = create("Existing manual account").targetId!;
  db.prepare(
    "INSERT INTO transactions (id, accountId, categoryId, recipientId, amount, date, description) VALUES (1, ?, 1, 1, 400, ?, 'Starting Balance')",
  ).run(established, "2024-12-31T12:00:00.000Z");
  db.exec(migration("004-starting-balances"));
  assert.equal(readFirstUse(db).hasActivity, true);
  assert.equal(readFirstUse(db).hasStartingBalance, false);
  assert.equal(readFirstUse(db).accounts.length, 0);
  assert.equal(listTransactions(db, { limit: 10, offset: 0, filters: {} }).rows[0].isStartingBalance, 0);

  const account = create("M-Pesa", "m-pesa", true).targetId!;
  const equity = create("Equity", "equity", true).targetId!;
  const credit = create("Fuliza", "fuliza", true).targetId!;
  const cash = create("Cash", "cash", true).targetId!;
  assert.equal(readFirstUse(db).accounts.length, 4);
  const catalogRows = db.prepare("SELECT accountId, COUNT(*) AS count FROM smsImportTemplates GROUP BY accountId")
    .all() as { accountId: number; count: number }[];
  assert.deepEqual(catalogRows, [
    { accountId: account, count: 6 }, { accountId: equity, count: 1 }, { accountId: credit, count: 2 },
  ]);
  assert.equal(PROVIDER_SMS_TEMPLATES.length, 9);
  db.prepare("UPDATE smsImportTemplates SET name = 'My edited template' WHERE id = 1").run();
  assert.equal(create("M-Pesa", "m-pesa", true).targetId, account);
  assert.equal(db.prepare("SELECT name FROM smsImportTemplates WHERE id = 1").pluck().get(), "My edited template");
  assert.equal(db.prepare("SELECT COUNT(*) FROM smsImportTemplates").pluck().get(), 9);
  assert.equal(reviewStartingBalance(db, { accountId: established, amount: 100, date: "2026-12-01" }).ok, false);
  assert.equal(reviewStartingBalance(db, { accountId: account, amount: 100, date: "2026-02-30" }).ok, false);
  db.prepare("DELETE FROM transactions WHERE id = 1").run();

  const original = { accountId: account, amount: 1000, date: "2026-12-01" };
  const saved = saveStartingBalance(db, original);
  assert.ok(saved.ok && "targetId" in saved);
  assert.deepEqual(saveStartingBalance(db, { ...original, amount: 500 }), saved);
  const batch = { date: "2025-12-01", entries: [
    { accountId: equity, amount: 0, currency: "USD" },
    { accountId: credit, amount: -300 },
    { accountId: cash, amount: null, currency: "EUR" },
  ] };
  const currencyOf = (id: number) => db.prepare("SELECT currency FROM accounts WHERE id = ?").pluck().get(id);
  assert.equal(reviewStartingBalanceBatch(db, batch).ok, true);
  assert.equal(reviewStartingBalanceBatch(db, { ...batch, date: "2999-01-01" }).ok, false);
  assert.equal(reviewStartingBalanceBatch(db, { ...batch, entries: [batch.entries[0], batch.entries[0]] }).ok, false);
  assert.equal(saveStartingBalanceBatch(db, { ...batch, entries: [batch.entries[0], { accountId: established, amount: 50 }] }).ok, false);
  const countOpeningRows = () => db.prepare("SELECT COUNT(*) FROM transactions WHERE isStartingBalance = 1").pluck().get();
  assert.equal(countOpeningRows(), 1);
  db.exec(`CREATE TRIGGER synthetic_failure BEFORE INSERT ON transactions
    WHEN NEW.accountId = ${credit} BEGIN SELECT RAISE(ABORT, 'synthetic_batch_failure'); END`);
  assert.throws(() => saveStartingBalanceBatch(db, batch), /synthetic_batch_failure/);
  assert.equal(countOpeningRows(), 1);
  assert.equal(currencyOf(equity), "KES");
  db.exec("DROP TRIGGER synthetic_failure");
  const savedBatch = saveStartingBalanceBatch(db, batch);
  assert.ok(savedBatch.ok);
  assert.deepEqual(saveStartingBalanceBatch(db, batch), savedBatch);
  assert.equal(currencyOf(equity), "USD");
  assert.equal(currencyOf(cash), "EUR");
  assert.equal(readFirstUse(db).hasStartingBalance, true);
  assert.deepEqual(reviewStartingBalanceBatch(db, {
    date: batch.date, entries: [{ accountId: equity, amount: null, currency: "EUR" }],
  }), { ok: false, code: "starting_balance_currency_locked" });
  assert.deepEqual(reviewStartingBalanceBatch(db, {
    date: batch.date, entries: [{ accountId: cash, amount: null, currency: "ZZZ" }],
  }), { ok: false, code: "starting_balance_currency_invalid" });
  assert.equal(saveStartingBalanceBatch(db, { ...batch, date: "2025-12-02" }).ok, false);
  assert.equal(countOpeningRows(), 3);
  assert.deepEqual(
    readFirstUse(db).accounts.filter((row) => (row as { transactionId: unknown }).transactionId === null).map((row) => (row as { id: number }).id),
    [cash],
  );
  assert.equal(readFirstUse(db).hasActivity, false);
  assert.equal(readSqliteLogicalVerification(db).integrityCheck, "ok");
  assert.equal(db.prepare("SELECT SUM(amount) FROM transactions WHERE accountId = ?").pluck().get(account), 1000);
  db.prepare(
    "INSERT INTO transactions (accountId, categoryId, recipientId, amount, date) VALUES (?, 1, 1, -100, '2026-11-30T12:00:00Z')",
  ).run(account);
  assert.equal(db.prepare("SELECT SUM(amount) FROM transactions WHERE accountId = ?").pluck().get(account), 900);
  assert.equal(readFirstUse(db).hasActivity, true);
  const earlierOpenings = db.prepare("SELECT id, date FROM transactions WHERE isStartingBalance = 1 ORDER BY id").all();
  assert.ok(saveStartingBalanceBatch(db, { date: "2025-12-02", entries: [{ accountId: cash, amount: 75 }] }).ok);
  assert.deepEqual(db.prepare("SELECT id, date FROM transactions WHERE isStartingBalance = 1 AND accountId != ? ORDER BY id").all(cash), earlierOpenings);
  assert.equal(saveStartingBalance(db, { ...original, amount: 800, transactionId: saved.targetId }).ok, true);
  assert.equal(db.prepare("SELECT SUM(amount) FROM transactions WHERE accountId = ?").pluck().get(account), 700);
  console.log("Starting balance migration, activity, retry, and SMS account linkage passed.");
} finally {
  db.close();
}
