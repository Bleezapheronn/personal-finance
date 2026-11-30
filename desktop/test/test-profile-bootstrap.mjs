import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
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
  legacyDb.exec(readFileSync(path.join(path.resolve("server"), "schema", "prototype-schema.sql"), "utf8"));
  legacyDb.close();
  const adopted = await ensureProductionProfile({ profileRoot: legacy, runtimeConfigPath: configPath(legacy), baselinePath });
  assert.equal(adopted.kind, "recovered-runtime-config");
  const adoptedDb = new Database(databasePath(legacy), { readonly: true });
  assert.equal(Number(adoptedDb.pragma("application_id", { simple: true })), PRODUCTION_PROFILE_APPLICATION_ID);
  assert.equal(Number(adoptedDb.pragma("user_version", { simple: true })), PRODUCTION_SCHEMA_VERSION);
  adoptedDb.close();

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
    unknownProfileRefused: true,
    ambiguousProfileRefused: true,
    invalidProfileRefused: true,
    downgradeRefused: true,
  }));
} finally {
  rmSync(root, { recursive: true, force: true });
}
