import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import { accountDryRun, AccountDryRunRequestError } from "./lib/accountDryRun.js";
import {
  ACCOUNT_CREATE_WRITE_CONFIRMATION,
  ACCOUNT_UPDATE_WRITE_CONFIRMATION,
  accountRealWrite,
} from "./lib/accountWrite.js";
import { listLookupRows } from "./lib/lookups.js";

const schema = readFileSync(
  new URL("../schema/prototype-schema.sql", import.meta.url),
  "utf8",
);

const createPayload = (providerKey?: string | null) => ({
  name: "Everyday account",
  currency: "USD",
  isCredit: false,
  creditLimit: undefined,
  providerKey,
});

const confirmedCreate = (providerKey?: string | null) => ({
  ...createPayload(providerKey),
  dryRunReviewed: true,
  confirmation: ACCOUNT_CREATE_WRITE_CONFIRMATION,
});

const db = new Database(":memory:");
try {
  db.exec(schema);

  // Existing profiles keep their normal account workflow until their approved
  // production migration runs. Catalog selection is explicitly refused there.
  assert.equal(accountDryRun(db, createPayload(), "create").ok, true);
  const legacyCreate = accountRealWrite(db, confirmedCreate(), "create");
  assert.equal(legacyCreate.ok, true);
  assert.equal(
    accountDryRun(db, createPayload("m-pesa"), "create").code,
    "providerKey_schema_unavailable",
  );
  assert.equal(
    listLookupRows(db, {
      resource: "accounts",
      limit: 10,
      offset: 0,
      filters: {},
    }).rows[0]?.providerKey,
    null,
  );

  db.exec("ALTER TABLE accounts ADD COLUMN providerKey TEXT");
  const providerCreate = accountRealWrite(
    db,
    { ...confirmedCreate("m-pesa"), name: "Mobile wallet", currency: "KES" },
    "create",
  );
  assert.equal(providerCreate.ok, true);
  const providerId = providerCreate.targetId!;
  const providerRow = db.prepare("SELECT providerKey, currency FROM accounts WHERE id = ?")
    .get(providerId) as { providerKey?: unknown; currency?: unknown } | undefined;
  assert.equal(providerRow?.providerKey, "m-pesa");
  assert.equal(providerRow?.currency, "KES");

  const update = accountRealWrite(
    db,
    {
      id: providerId,
      name: "Mobile wallet",
      currency: "KES",
      isCredit: true,
      creditLimit: 500,
      providerKey: "fuliza",
      dryRunReviewed: true,
      confirmation: ACCOUNT_UPDATE_WRITE_CONFIRMATION,
    },
    "update",
  );
  assert.equal(update.ok, true);
  const updatedRow = db.prepare("SELECT providerKey, isCredit, creditLimit FROM accounts WHERE id = ?")
    .get(providerId) as { providerKey?: unknown } | undefined;
  assert.equal(updatedRow?.providerKey, "fuliza");

  assert.throws(
    () => accountDryRun(db, createPayload("not-a-provider"), "create"),
    (error: unknown) => error instanceof AccountDryRunRequestError && error.code === "providerKey_invalid",
  );
  console.log(JSON.stringify({
    legacyAccountCompatibility: true,
    providerKeyMigrationContract: true,
    nonKesCurrencyAccepted: true,
    unknownProviderRefused: true,
  }));
} finally {
  db.close();
}
