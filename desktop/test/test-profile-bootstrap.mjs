import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import {
  DEFAULT_DATABASE_FILE,
  PRODUCTION_PROFILE_APPLICATION_ID,
  PRODUCTION_SCHEMA_VERSION,
  ProfileBootstrapError,
  ensureProductionProfile,
} from "../profileBootstrap.mjs";

const root = mkdtempSync(path.join(os.tmpdir(), "pf125-profile-bootstrap-"));
const baselinePath = path.join(path.resolve("desktop"), "schema", "production", "001-initial.sql");
const prototypeSchema = readFileSync(path.join(path.resolve("server"), "schema", "prototype-schema.sql"), "utf8");
const profile = (name) => {
  const value = path.join(root, name);
  mkdirSync(value, { recursive: true });
  return value;
};
const configPath = (profileRoot) => path.join(profileRoot, "runtime.json");
const databasePath = (profileRoot) => path.join(profileRoot, DEFAULT_DATABASE_FILE);
const expectCode = async (action, code) => {
  try {
    await action();
  } catch (error) {
    assert(error instanceof ProfileBootstrapError);
    assert.equal(error.message, code);
    return;
  }
  assert.fail(`expected_${code}`);
};

const addHistoricalSnapshotColumns = `
  ALTER TABLE budgetSnapshots ADD COLUMN isActive INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE budgetSnapshots ADD COLUMN resolvedTarget REAL;
`;
const withoutSnapshotAdditions = prototypeSchema.replace(/^  (?:resolvedTarget REAL|isActive INTEGER NOT NULL DEFAULT 1),\r?\n/gm, "");
const historicalLegacySchema = withoutSnapshotAdditions
  .replace(/^  (?:predecessorBudgetId INTEGER|projectionStartsOn TEXT),\r?\n/gm, "")
  .replace(/^CREATE INDEX IF NOT EXISTS idx_budgets_predecessorBudgetId[^\r\n]*\r?\n/m, "") + `
  ALTER TABLE budgets ADD COLUMN predecessorBudgetId INTEGER;
  ALTER TABLE budgets ADD COLUMN projectionStartsOn TEXT;
  CREATE INDEX idx_budgets_predecessorBudgetId ON budgets(predecessorBudgetId);
  ${addHistoricalSnapshotColumns}
`;

const readBudgetEvidence = (db) => ({
  budgetColumns: db.pragma("table_xinfo(budgets)"),
  snapshotColumns: db.pragma("table_xinfo(budgetSnapshots)"),
  budgets: db.prepare("SELECT * FROM budgets ORDER BY id").all(),
  snapshots: db.prepare("SELECT * FROM budgetSnapshots ORDER BY id").all(),
  links: db.prepare(`
    SELECT t.id AS transactionId, t.budgetId AS legacyBudgetId, t.occurrenceDate,
           s.id AS snapshotId, b.id AS snapshotBudgetId
    FROM transactions AS t
    JOIN budgetSnapshots AS s ON s.id = t.budgetSnapshotId
    JOIN budgets AS b ON b.id = s.budgetId
    ORDER BY t.id
  `).all(),
});

try {
  const fresh = profile("fresh");
  const first = await ensureProductionProfile({ profileRoot: fresh, runtimeConfigPath: configPath(fresh), baselinePath });
  assert.equal(first.kind, "created");
  const freshDb = new Database(databasePath(fresh), { readonly: true, fileMustExist: true });
  assert.equal(Number(freshDb.pragma("application_id", { simple: true })), PRODUCTION_PROFILE_APPLICATION_ID);
  assert.equal(Number(freshDb.pragma("user_version", { simple: true })), PRODUCTION_SCHEMA_VERSION);
  assert.equal(Number(freshDb.prepare("SELECT COUNT(*) AS count FROM schema_migrations").get().count), PRODUCTION_SCHEMA_VERSION);
  freshDb.close();

  const beforeRecovery = createHash("sha256").update(readFileSync(databasePath(fresh))).digest("hex");
  unlinkSync(configPath(fresh));
  const recovered = await ensureProductionProfile({ profileRoot: fresh, runtimeConfigPath: configPath(fresh), baselinePath });
  assert.equal(recovered.kind, "recovered-runtime-config");
  assert.equal(createHash("sha256").update(readFileSync(databasePath(fresh))).digest("hex"), beforeRecovery);

  const interrupted = profile("interrupted");
  const interruptedDb = new Database(databasePath(interrupted));
  interruptedDb.exec(readFileSync(baselinePath, "utf8"));
  const baselineChecksum = createHash("sha256").update(readFileSync(baselinePath)).digest("hex");
  interruptedDb.prepare("INSERT INTO schema_migrations (version, checksum, appliedAt) VALUES (1, ?, ?)")
    .run(baselineChecksum, new Date().toISOString());
  interruptedDb.pragma(`application_id = ${PRODUCTION_PROFILE_APPLICATION_ID}`);
  interruptedDb.pragma("user_version = 1");
  interruptedDb.close();
  const migrated = await ensureProductionProfile({ profileRoot: interrupted, runtimeConfigPath: configPath(interrupted), baselinePath });
  assert.equal(migrated.kind, "recovered-runtime-config");
  const migratedDb = new Database(databasePath(interrupted), { readonly: true });
  assert.equal(Number(migratedDb.pragma("user_version", { simple: true })), PRODUCTION_SCHEMA_VERSION);
  assert.equal(Number(migratedDb.prepare("SELECT COUNT(*) AS count FROM schema_migrations").get().count), PRODUCTION_SCHEMA_VERSION);
  migratedDb.close();

  const legacy = profile("legacy");
  const legacyDb = new Database(databasePath(legacy));
  legacyDb.exec(prototypeSchema);
  legacyDb.close();
  const adopted = await ensureProductionProfile({ profileRoot: legacy, runtimeConfigPath: configPath(legacy), baselinePath });
  assert.equal(adopted.kind, "recovered-runtime-config");
  const adoptedDb = new Database(databasePath(legacy), { readonly: true });
  assert.equal(Number(adoptedDb.pragma("application_id", { simple: true })), PRODUCTION_PROFILE_APPLICATION_ID);
  assert.equal(Number(adoptedDb.pragma("user_version", { simple: true })), PRODUCTION_SCHEMA_VERSION);
  adoptedDb.close();

  const historical = profile("historical-legacy");
  const historicalOptions = { profileRoot: historical, runtimeConfigPath: configPath(historical), baselinePath };
  const historicalDb = new Database(databasePath(historical));
  let beforeMigration;
  try {
    historicalDb.exec(historicalLegacySchema);
    historicalDb.exec(`
      INSERT INTO budgets (
        id, description, categoryId, amount, frequency, isGoal, isFlexible, isActive,
        predecessorBudgetId, projectionStartsOn, dueDate, createdAt, updatedAt
      ) VALUES (1, 'Synthetic predecessor', 7, -180, 'monthly', 0, 0, 0, NULL,
                '2026-01-01', '2026-01-05', '2025-12-01', '2025-12-02'),
               (2, 'Synthetic successor', 7, -215, 'monthly', 0, 1, 1, 1,
                '2026-02-01', '2026-02-05', '2026-01-01', '2026-01-02');
      INSERT INTO budgetSnapshots (
        id, budgetId, occurrenceDate, dueDate, cycleIndex, description, categoryId, amount,
        frequency, isGoal, isFlexible, isHistorical, sourceBudgetUpdatedAt, createdAt, updatedAt,
        isActive, resolvedTarget
      ) VALUES (31, 1, '2026-01-05', '2026-01-05', 0, 'Synthetic historical snapshot', 7,
                -175, 'monthly', 0, 1, 1, '2025-12-02', '2025-12-03', '2025-12-04', 0, 172.5);
      INSERT INTO transactions (id, categoryId, recipientId, date, amount, budgetId, occurrenceDate, budgetSnapshotId)
      VALUES (41, 7, 8, '2026-01-05', -56, 2, '2026-01-05', 31);
    `);
    beforeMigration = readBudgetEvidence(historicalDb);
    assert.deepEqual(beforeMigration.budgetColumns.slice(-2).map(({ name }) => name), ["predecessorBudgetId", "projectionStartsOn"]);
    assert.deepEqual(beforeMigration.snapshotColumns.slice(-2).map(({ name }) => name), ["isActive", "resolvedTarget"]);
    assert.deepEqual(beforeMigration.links, [{
      transactionId: 41, legacyBudgetId: 2, occurrenceDate: "2026-01-05", snapshotId: 31, snapshotBudgetId: 1,
    }]);
  } finally {
    historicalDb.close();
  }

  assert.equal((await ensureProductionProfile(historicalOptions)).kind, "recovered-runtime-config");
  const migratedBytes = readFileSync(databasePath(historical));
  const migratedConfig = readFileSync(configPath(historical));
  assert.equal((await ensureProductionProfile(historicalOptions)).kind, "existing");
  assert.deepEqual(readFileSync(databasePath(historical)), migratedBytes);
  assert.deepEqual(readFileSync(configPath(historical)), migratedConfig);
  const historicalMigratedDb = new Database(databasePath(historical), { readonly: true, fileMustExist: true });
  try {
    assert.equal(historicalMigratedDb.pragma("application_id", { simple: true }), PRODUCTION_PROFILE_APPLICATION_ID);
    assert.equal(historicalMigratedDb.pragma("user_version", { simple: true }), PRODUCTION_SCHEMA_VERSION);
    assert.deepEqual(readBudgetEvidence(historicalMigratedDb), beforeMigration);
  } finally {
    historicalMigratedDb.close();
  }

  const unexpectedLayouts = {
    "missing-budget-column": historicalLegacySchema + "ALTER TABLE budgets DROP COLUMN projectionStartsOn;",
    "extra-budget-column": historicalLegacySchema + "ALTER TABLE budgets ADD COLUMN unexpected TEXT;",
    "reordered-accounts": historicalLegacySchema + "ALTER TABLE accounts DROP COLUMN imageBlob; ALTER TABLE accounts ADD COLUMN imageBlob BLOB;",
    "mixed-budget-order": withoutSnapshotAdditions + addHistoricalSnapshotColumns,
    "generated-snapshot-column": historicalLegacySchema + `
      ALTER TABLE budgetSnapshots DROP COLUMN resolvedTarget;
      ALTER TABLE budgetSnapshots ADD COLUMN resolvedTarget REAL GENERATED ALWAYS AS (amount) VIRTUAL;
    `,
  };
  for (const [name, schema] of Object.entries(unexpectedLayouts)) {
    const profileRoot = profile(name);
    const dbPath = databasePath(profileRoot);
    const db = new Database(dbPath);
    try {
      db.exec(schema);
    } finally {
      db.close();
    }
    const originalFiles = readdirSync(profileRoot);
    const originalBytes = readFileSync(dbPath);
    await expectCode(
      () => ensureProductionProfile({ profileRoot, runtimeConfigPath: configPath(profileRoot), baselinePath }),
      "profile_database_unrecognized",
    );
    assert.deepEqual(readFileSync(dbPath), originalBytes, name);
    assert.deepEqual(readdirSync(profileRoot), originalFiles, name);
  }

  const unknown = profile("unknown");
  new Database(databasePath(unknown)).close();
  await expectCode(
    () => ensureProductionProfile({ profileRoot: unknown, runtimeConfigPath: configPath(unknown), baselinePath }),
    "profile_database_unrecognized",
  );

  const ambiguous = profile("ambiguous");
  writeFileSync(path.join(ambiguous, "previous-profile.db"), "not a database");
  await expectCode(
    () => ensureProductionProfile({ profileRoot: ambiguous, runtimeConfigPath: configPath(ambiguous), baselinePath }),
    "profile_database_ambiguous",
  );

  const invalid = profile("invalid");
  writeFileSync(configPath(invalid), "{}\n");
  await expectCode(
    () => ensureProductionProfile({ profileRoot: invalid, runtimeConfigPath: configPath(invalid), baselinePath }),
    "profile_runtime_config_invalid",
  );

  const future = profile("future");
  await ensureProductionProfile({ profileRoot: future, runtimeConfigPath: configPath(future), baselinePath });
  const futureDb = new Database(databasePath(future));
  futureDb.pragma(`user_version = ${PRODUCTION_SCHEMA_VERSION + 1}`);
  futureDb.close();
  await expectCode(
    () => ensureProductionProfile({ profileRoot: future, runtimeConfigPath: configPath(future), baselinePath }),
    "profile_schema_future_version",
  );

  console.log(JSON.stringify({
    freshBootstrap: true,
    interruptedRuntimeConfigRecovery: true,
    forwardMigration: true,
    establishedLegacyProfileAdopted: true,
    historicalLegacyProfileAdoptedAndReopenedUnchanged: true,
    unexpectedLayoutsRefusedWithoutMutation: Object.keys(unexpectedLayouts),
    unknownProfileRefused: true,
    ambiguousProfileRefused: true,
    invalidProfileRefused: true,
    downgradeRefused: true,
  }));
} finally {
  rmSync(root, { recursive: true, force: true });
}
