import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import {
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

export const PRODUCTION_PROFILE_APPLICATION_ID = 0x50463125;
export const PRODUCTION_SCHEMA_VERSION = 4;
export const DEFAULT_DATABASE_FILE = "personal-finance.sqlite";
export const DEFAULT_TOKEN_FILE = "local.token";

export class ProfileBootstrapError extends Error {}

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const existsFile = (candidate) => existsSync(candidate);
const inside = (parent, child) => {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
};

const parseRuntimeConfig = (runtimeConfigPath, profileRoot) => {
  let value;
  try {
    value = JSON.parse(readFileSync(runtimeConfigPath, "utf8"));
  } catch {
    throw new ProfileBootstrapError("profile_runtime_config_invalid");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ProfileBootstrapError("profile_runtime_config_invalid");
  }
  const config = value;
  const port = (candidate) => Number.isInteger(candidate) && candidate >= 1 && candidate <= 65535;
  if (
    config.version !== 1 ||
    typeof config.sqlitePath !== "string" ||
    typeof config.tokenFilePath !== "string" ||
    !path.isAbsolute(config.sqlitePath) ||
    !path.isAbsolute(config.tokenFilePath) ||
    !["127.0.0.1", "localhost"].includes(config.apiHost) ||
    !["127.0.0.1", "localhost"].includes(config.frontendHost) ||
    !port(config.apiPort) || !port(config.frontendPort) || config.apiPort === config.frontendPort
  ) {
    throw new ProfileBootstrapError("profile_runtime_config_invalid");
  }
  const normalized = {
    ...config,
    sqlitePath: path.resolve(config.sqlitePath),
    tokenFilePath: path.resolve(config.tokenFilePath),
  };
  if (!inside(profileRoot, normalized.sqlitePath) || !inside(profileRoot, normalized.tokenFilePath)) {
    throw new ProfileBootstrapError("profile_runtime_config_outside_profile");
  }
  return normalized;
};

const LEGACY_TABLE_COLUMNS = {
  transactions: ["id", "categoryId", "paymentChannelId", "accountId", "recipientId", "date", "amount", "originalAmount", "originalCurrency", "exchangeRate", "transactionReference", "transactionCost", "description", "transferPairId", "isTransfer", "budgetId", "occurrenceDate", "budgetSnapshotId"],
  budgets: ["id", "description", "categoryId", "paymentChannelId", "accountId", "recipientId", "amount", "transactionCost", "frequency", "frequencyDetails", "isGoal", "isFlexible", "goalPercentage", "goalDirection", "isActive", "remainingCyclesTotal", "predecessorBudgetId", "projectionStartsOn", "dueDate", "createdAt", "updatedAt"],
  budgetSnapshots: ["id", "budgetId", "occurrenceDate", "dueDate", "cycleIndex", "description", "categoryId", "accountId", "recipientId", "amount", "transactionCost", "frequency", "frequencyDetails", "isGoal", "isFlexible", "goalPercentage", "goalDirection", "resolvedTarget", "remainingCyclesTotal", "isActive", "isHistorical", "sourceBudgetUpdatedAt", "createdAt", "updatedAt"],
  buckets: ["id", "name", "description", "minPercentage", "maxPercentage", "minFixedAmount", "isActive", "displayOrder", "excludeFromReports", "createdAt", "updatedAt"],
  categories: ["id", "name", "bucketId", "description", "isActive", "createdAt", "updatedAt"],
  accounts: ["id", "name", "description", "currency", "imageBlob", "imageMimeType", "isActive", "isCredit", "creditLimit", "createdAt", "updatedAt"],
  paymentMethods: ["id", "accountId", "name", "description", "isActive", "createdAt", "updatedAt"],
  recipients: ["id", "name", "aliases", "email", "phone", "tillNumber", "paybill", "accountNumber", "description", "isActive", "createdAt", "updatedAt"],
  smsImportTemplates: ["id", "name", "description", "paymentMethodId", "accountId", "referencePattern", "amountPattern", "recipientNamePattern", "recipientPhonePattern", "dateTimePattern", "costPattern", "incomePattern", "expensePattern", "isActive", "createdAt", "updatedAt"],
};

// The additive budget occurrence migration appended these columns in this order.
const moveColumnsToEnd = (columns, appended) => [
  ...columns.filter((column) => !appended.includes(column)),
  ...appended,
];
const HISTORICAL_LEGACY_TABLE_COLUMNS = {
  ...LEGACY_TABLE_COLUMNS,
  budgets: moveColumnsToEnd(LEGACY_TABLE_COLUMNS.budgets, ["predecessorBudgetId", "projectionStartsOn"]),
  budgetSnapshots: moveColumnsToEnd(LEGACY_TABLE_COLUMNS.budgetSnapshots, ["isActive", "resolvedTarget"]),
};

const isEstablishedLegacySchema = (db) => {
  if (Number(db.pragma("application_id", { simple: true })) !== 0 || Number(db.pragma("user_version", { simple: true })) !== 0) return false;
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC").all().map((row) => row.name);
  const expectedTables = Object.keys(LEGACY_TABLE_COLUMNS).sort();
  if (JSON.stringify(tables) !== JSON.stringify(expectedTables)) return false;
  const columnsByTable = expectedTables.map((table) => db.pragma(`table_xinfo(${table})`));
  if (columnsByTable.some((columns) => columns.some((column) => column.hidden !== 0))) return false;

  const columnNamesByTable = columnsByTable.map((columns) => JSON.stringify(columns.map((column) => column.name)));
  return [LEGACY_TABLE_COLUMNS, HISTORICAL_LEGACY_TABLE_COLUMNS].some((layout) =>
    expectedTables.every((table, index) => columnNamesByTable[index] === JSON.stringify(layout[table])),
  );
};

const loadMigrations = (baselinePath) => {
  const migrationDirectory = path.dirname(baselinePath);
  return [
    { version: 1, sql: readFileSync(baselinePath, "utf8") },
    { version: 2, sql: readFileSync(path.join(migrationDirectory, "002-schema-migration-index.sql"), "utf8") },
    { version: 3, sql: readFileSync(path.join(migrationDirectory, "003-account-provider-key.sql"), "utf8") },
    { version: 4, sql: readFileSync(path.join(migrationDirectory, "004-starting-balances.sql"), "utf8") },
  ].map((migration) => ({ ...migration, checksum: sha256(migration.sql) }));
};

const inspectProductionDatabase = (sqlitePath, migrations) => {
  let db;
  try {
    db = new Database(sqlitePath, { readonly: true, fileMustExist: true });
    const integrity = db.pragma("integrity_check");
    if (!Array.isArray(integrity) || String(Object.values(integrity[0] ?? {})[0]).toLowerCase() !== "ok") {
      throw new ProfileBootstrapError("profile_database_integrity_failed");
    }
    if (isEstablishedLegacySchema(db)) return { kind: "legacy", version: 0 };
    if (Number(db.pragma("application_id", { simple: true })) !== PRODUCTION_PROFILE_APPLICATION_ID) {
      throw new ProfileBootstrapError("profile_database_unrecognized");
    }
    const applied = db.prepare("SELECT version, checksum FROM schema_migrations ORDER BY version ASC").all();
    const version = Number(db.pragma("user_version", { simple: true }));
    if (version > PRODUCTION_SCHEMA_VERSION || applied.some((row) => Number(row.version) > PRODUCTION_SCHEMA_VERSION)) {
      throw new ProfileBootstrapError("profile_schema_future_version");
    }
    if (version < 1 || applied.length !== version || applied.some((row, index) =>
      Number(row.version) !== index + 1 || String(row.checksum) !== migrations[index]?.checksum)) {
      throw new ProfileBootstrapError("profile_schema_unrecognized");
    }
    return { kind: "production", version };
  } catch (error) {
    if (error instanceof ProfileBootstrapError) throw error;
    throw new ProfileBootstrapError("profile_database_unrecognized");
  } finally {
    db?.close();
  }
};

const migrateRecognizedDatabase = (sqlitePath, migrations) => {
  const inspection = inspectProductionDatabase(sqlitePath, migrations);
  const version = inspection.version;
  if (version === PRODUCTION_SCHEMA_VERSION) return;
  let db;
  try {
    db = new Database(sqlitePath);
    db.exec("BEGIN IMMEDIATE");
    if (inspection.kind === "legacy") {
      db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, checksum TEXT NOT NULL, appliedAt TEXT NOT NULL)");
      db.prepare("INSERT INTO schema_migrations (version, checksum, appliedAt) VALUES (?, ?, ?)")
        .run(1, migrations[0].checksum, new Date().toISOString());
      db.pragma(`application_id = ${PRODUCTION_PROFILE_APPLICATION_ID}`);
    }
    for (const migration of migrations.filter((candidate) => candidate.version > version)) {
      if (inspection.kind === "legacy" && migration.version === 1) continue;
      db.exec(migration.sql);
      db.prepare("INSERT INTO schema_migrations (version, checksum, appliedAt) VALUES (?, ?, ?)")
        .run(migration.version, migration.checksum, new Date().toISOString());
      db.pragma(`user_version = ${migration.version}`);
    }
    db.exec("COMMIT");
  } catch (error) {
    try { db?.exec("ROLLBACK"); } catch { /* transaction did not begin */ }
    if (error instanceof ProfileBootstrapError) throw error;
    throw new ProfileBootstrapError("profile_schema_migration_failed");
  } finally {
    db?.close();
  }
  inspectProductionDatabase(sqlitePath, migrations);
};

const selectPort = () => new Promise((resolve, reject) => {
  const server = createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : undefined;
    server.close((error) => error ? reject(error) : resolve(port));
  });
});

const selectRuntimePorts = async () => {
  const apiPort = await selectPort();
  let frontendPort = await selectPort();
  while (frontendPort === apiPort) frontendPort = await selectPort();
  return { apiPort, frontendPort };
};

const writeRuntimeConfig = async (runtimeConfigPath, profileRoot) => {
  const { apiPort, frontendPort } = await selectRuntimePorts();
  const temporary = `${runtimeConfigPath}.bootstrap-${randomUUID()}`;
  const config = {
    version: 1,
    sqlitePath: path.join(profileRoot, DEFAULT_DATABASE_FILE),
    tokenFilePath: path.join(profileRoot, DEFAULT_TOKEN_FILE),
    apiHost: "127.0.0.1",
    apiPort,
    frontendHost: "127.0.0.1",
    frontendPort,
  };
  try {
    writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
    renameSync(temporary, runtimeConfigPath);
  } catch (error) {
    if (existsFile(temporary)) rmSync(temporary, { force: true });
    throw error;
  }
};

const createProductionDatabase = (sqlitePath, migrations) => {
  const temporary = `${sqlitePath}.bootstrap-${randomUUID()}`;
  let db;
  try {
    db = new Database(temporary);
    db.exec("BEGIN IMMEDIATE");
    for (const migration of migrations) {
      db.exec(migration.sql);
      db.prepare("INSERT INTO schema_migrations (version, checksum, appliedAt) VALUES (?, ?, ?)")
        .run(migration.version, migration.checksum, new Date().toISOString());
      db.pragma(`user_version = ${migration.version}`);
    }
    db.pragma(`application_id = ${PRODUCTION_PROFILE_APPLICATION_ID}`);
    const integrity = db.pragma("integrity_check");
    if (!Array.isArray(integrity) || String(Object.values(integrity[0] ?? {})[0]).toLowerCase() !== "ok") {
      throw new ProfileBootstrapError("profile_bootstrap_integrity_failed");
    }
    db.exec("COMMIT");
    db.close();
    db = undefined;
    renameSync(temporary, sqlitePath);
  } catch (error) {
    try { db?.exec("ROLLBACK"); } catch { /* transaction did not begin */ }
    db?.close();
    if (existsFile(temporary)) rmSync(temporary, { force: true });
    throw error;
  }
};

const hasAmbiguousDatabase = (profileRoot, expectedDatabasePath) =>
  readdirSync(profileRoot, { withFileTypes: true }).some((entry) => {
    if (!entry.isFile() || path.join(profileRoot, entry.name) === expectedDatabasePath) return false;
    return entry.name.endsWith(".sqlite") || entry.name.endsWith(".db") ||
      entry.name.startsWith(`${DEFAULT_DATABASE_FILE}.bootstrap-`);
  });

export const ensureProductionProfile = async ({ profileRoot, runtimeConfigPath, baselinePath }) => {
  const normalizedProfileRoot = path.resolve(profileRoot);
  const normalizedRuntimePath = path.resolve(runtimeConfigPath);
  const sqlitePath = path.join(normalizedProfileRoot, DEFAULT_DATABASE_FILE);
  const migrations = loadMigrations(baselinePath);
  const configExists = existsFile(normalizedRuntimePath);

  if (configExists) {
    const config = parseRuntimeConfig(normalizedRuntimePath, normalizedProfileRoot);
    if (!existsFile(config.sqlitePath)) throw new ProfileBootstrapError("profile_database_missing");
    migrateRecognizedDatabase(config.sqlitePath, migrations);
    return { kind: "existing", runtimeConfigPath: normalizedRuntimePath };
  }

  if (existsFile(sqlitePath)) {
    migrateRecognizedDatabase(sqlitePath, migrations);
    await writeRuntimeConfig(normalizedRuntimePath, normalizedProfileRoot);
    return { kind: "recovered-runtime-config", runtimeConfigPath: normalizedRuntimePath };
  }

  if (hasAmbiguousDatabase(normalizedProfileRoot, sqlitePath)) {
    throw new ProfileBootstrapError("profile_database_ambiguous");
  }

  createProductionDatabase(sqlitePath, migrations);
  try {
    await writeRuntimeConfig(normalizedRuntimePath, normalizedProfileRoot);
  } catch (error) {
    // The recognized database is retained so a later launch can safely recreate only runtime.json.
    throw new ProfileBootstrapError("profile_runtime_config_publication_failed");
  }
  return { kind: "created", runtimeConfigPath: normalizedRuntimePath };
};
