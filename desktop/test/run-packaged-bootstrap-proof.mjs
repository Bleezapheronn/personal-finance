import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const installer = process.argv[2];
if (!installer || !path.isAbsolute(installer) || !existsSync(installer)) {
  throw new Error("usage: node desktop/test/run-packaged-bootstrap-proof.mjs <absolute-installer-path>");
}

const root = path.join(os.tmpdir(), `pf125-packaged-bootstrap-proof-${Date.now()}`);
const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const waitFor = async (condition, code, timeoutMs = 30_000) => {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (await condition()) return;
    await delay(250);
  }
  throw new Error(code);
};

let application;
const stopApplication = () => {
  if (application?.pid && application.exitCode === null) {
    try { execFileSync("taskkill.exe", ["/PID", String(application.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }); } catch { /* disposable cleanup only */ }
  }
  application = undefined;
};

const install = async (installation) => {
  await new Promise((resolve, reject) => {
    const child = spawn(installer, ["/S", `/D=${installation}`], { stdio: "ignore", windowsHide: true });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`installer_exit_${code ?? "unknown"}`)));
  });
};

const launch = async (executable, profile) => {
  application = spawn(executable, [`--pf-profile-root=${profile}`], { stdio: "ignore", windowsHide: true });
  const runtimePath = path.join(profile, "runtime.json");
  await waitFor(() => existsSync(runtimePath), "bootstrap_runtime_config_missing");
  const runtime = JSON.parse(await (await import("node:fs/promises")).readFile(runtimePath, "utf8"));
  await waitFor(async () => {
    try { return (await fetch(`http://127.0.0.1:${runtime.apiPort}/health`)).ok; } catch { return false; }
  }, "bootstrap_api_not_ready");
  const token = (await (await import("node:fs/promises")).readFile(runtime.tokenFilePath, "utf8")).trim();
  return { runtime, token };
};

const api = async (runtime, token, endpoint, payload) => {
  const response = await fetch(`http://127.0.0.1:${runtime.apiPort}${endpoint}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-personal-finance-token": token },
    body: JSON.stringify(payload),
  });
  return { status: response.status, body: await response.json() };
};

try {
  mkdirSync(root, { recursive: true });
  const installation = path.join(root, "installation");
  await install(installation);
  const executable = path.join(installation, "Personal Finance.exe");
  if (!existsSync(executable)) throw new Error("installed_executable_missing");

  const simpleProfile = path.join(root, "simple-profile");
  const simple = await launch(executable, simpleProfile);
  if (existsSync(path.join(simpleProfile, "backup-settings.json"))) throw new Error("bootstrap_created_backup_settings");
  const catalogAccounts = [
    ["m-pesa", "M-Pesa"], ["paypal", "PayPal"], ["equity", "Equity"],
    ["ziidi", "ZiiDi"], ["cash", "Cash"], ["fuliza", "Fuliza"],
  ];
  for (const [providerKey, name] of catalogAccounts) {
    const accountInput = { name, currency: "KES", isCredit: false, providerKey };
    const accountDryRun = await api(simple.runtime, simple.token, "/prototype/repositories/accounts/dry-run/create", accountInput);
    if (accountDryRun.status !== 200 || accountDryRun.body.ok !== true) throw new Error("catalog_account_dry_run_failed");
    const accountWrite = await api(simple.runtime, simple.token, "/prototype/repositories/accounts/write/create", {
      ...accountInput, dryRunReviewed: true, confirmation: "create account in disposable sqlite",
    });
    if (accountWrite.status !== 200 || accountWrite.body.targetId == null) throw new Error("catalog_account_write_failed");
  }
  const accountRows = await fetch(`http://127.0.0.1:${simple.runtime.apiPort}/prototype/repositories/accounts?limit=10&offset=0`, {
    headers: { "x-personal-finance-token": simple.token },
  }).then((response) => response.json());
  if (accountRows.rows?.length !== catalogAccounts.length || catalogAccounts.some(([providerKey, name]) => !accountRows.rows.some((row) => row.providerKey === providerKey && row.name === name && row.currency === "KES" && Number(row.isCredit) === 0))) throw new Error("catalog_accounts_not_persisted");
  const planBuckets = [
    ["Income", 0, 100, true],
    ["Savings & Financial Goals", 20, 20, false],
    ["Essentials", 50, 50, false],
    ["Discretionary", 20, 20, false],
    ["Guilt-Free", 10, 10, false],
  ];
  const bucketIds = new Map();
  for (const [name, minPercentage, maxPercentage, excludeFromReports] of planBuckets) {
    const bucketInput = { name, minPercentage, maxPercentage, excludeFromReports };
    const bucketDryRun = await api(simple.runtime, simple.token, "/prototype/repositories/buckets/dry-run/create", bucketInput);
    if (bucketDryRun.status !== 200 || bucketDryRun.body.ok !== true) throw new Error("starter_bucket_dry_run_failed");
    const bucketWrite = await api(simple.runtime, simple.token, "/prototype/repositories/buckets/write/create", {
      ...bucketInput, dryRunReviewed: true, confirmation: "create bucket in disposable sqlite",
    });
    if (bucketWrite.status !== 200 || typeof bucketWrite.body.targetId !== "number") throw new Error("starter_bucket_write_failed");
    bucketIds.set(name, bucketWrite.body.targetId);
  }
  for (const [name, bucketName] of [["Income", "Income"], ["Housing", "Essentials"], ["Savings & Investing", "Savings & Financial Goals"], ["Health & Personal Care", "Discretionary"], ["Holidays & Recreation", "Guilt-Free"]]) {
    const categoryInput = { name, bucketId: bucketIds.get(bucketName) };
    const categoryDryRun = await api(simple.runtime, simple.token, "/prototype/repositories/categories/dry-run/create", categoryInput);
    if (categoryDryRun.status !== 200 || categoryDryRun.body.ok !== true) throw new Error("starter_category_dry_run_failed");
    const categoryWrite = await api(simple.runtime, simple.token, "/prototype/repositories/categories/write/create", {
      ...categoryInput, dryRunReviewed: true, confirmation: "create category in disposable sqlite",
    });
    if (categoryWrite.status !== 200 || typeof categoryWrite.body.targetId !== "number") throw new Error("starter_category_write_failed");
  }
  stopApplication();

  const emptyProfile = path.join(root, "empty-profile");
  const empty = await launch(executable, emptyProfile);
  const emptyAccountInput = { name: "Empty account", currency: "ZZZ", isCredit: false };
  const emptyAccountDryRun = await api(empty.runtime, empty.token, "/prototype/repositories/accounts/dry-run/create", emptyAccountInput);
  if (emptyAccountDryRun.status !== 200 || emptyAccountDryRun.body.ok !== true) throw new Error("start_empty_account_dry_run_failed");
  const emptyAccountWrite = await api(empty.runtime, empty.token, "/prototype/repositories/accounts/write/create", {
    ...emptyAccountInput, dryRunReviewed: true, confirmation: "create account in disposable sqlite",
  });
  if (emptyAccountWrite.status !== 200) throw new Error("start_empty_account_write_failed");
  const counts = await Promise.all(["buckets", "categories", "recipients", "budgets", "transactions"].map(async (entity) => {
    const response = await fetch(`http://127.0.0.1:${empty.runtime.apiPort}/prototype/repositories/${entity}?limit=10&offset=0`, {
      headers: { "x-personal-finance-token": empty.token },
    });
    return { entity, body: await response.json() };
  }));
  if (counts.some(({ body }) => !Array.isArray(body.rows) || body.rows.length !== 0)) throw new Error("start_empty_seeded_financial_content");
  if (existsSync(path.join(emptyProfile, "backup-settings.json"))) throw new Error("start_empty_created_backup_settings");

  console.log(JSON.stringify({
    packagedFreshBootstrap: true,
    catalogSixAccountSelection: true,
    customNonKesAccount: true,
    budgetMethodStarter: true,
    startEmpty: true,
    noBackupSchedulerBootstrap: true,
  }));
} finally {
  stopApplication();
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 });
  } catch {
    // A Windows process may release a disposable installed-file handle late; never mask proof output.
  }
}
