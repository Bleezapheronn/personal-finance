import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";

const installer = process.argv[2];
const disableHardwareAcceleration = process.argv.includes("--disable-hardware-acceleration");
const disableGpu = process.argv.includes("--disable-gpu");
if (!installer || !path.isAbsolute(installer) || !existsSync(installer)) {
  throw new Error("usage: node desktop/test/run-sandbox-compatibility-diagnostic.mjs <absolute-installer-path> [--disable-hardware-acceleration] [--disable-gpu]");
}

const root = process.env.PF125_SANDBOX_DIAGNOSTIC_ROOT
  ? path.resolve(process.env.PF125_SANDBOX_DIAGNOSTIC_ROOT)
  : path.join(os.tmpdir(), `pf125-sandbox-diagnostic-${Date.now()}`);
if (!path.basename(root).toLowerCase().startsWith("pf125-sandbox-diagnostic-")) {
  throw new Error("diagnostic_root_must_use_pf125_sandbox_diagnostic_prefix");
}
if (existsSync(root)) rmSync(root, { recursive: true, force: true });
mkdirSync(root, { recursive: true });

const proofScript = path.join(path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\//, "")), "..", ".."), "desktop", "test", "run-packaged-proof.mjs");
const run = await new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [proofScript, installer], {
    cwd: path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\//, "")), "..", ".."),
    env: {
      ...process.env,
      PF123_PROOF_ROOT: root,
      PF_INTERNAL_PACKAGING_PROOF_DIAGNOSTICS: "true",
      ...(disableHardwareAcceleration ? { PF_PROOF_DISABLE_HARDWARE_ACCELERATION: "true" } : {}),
      ...(disableGpu ? { PF_PROOF_DISABLE_GPU: "true" } : {}),
    },
    stdio: "inherit",
    windowsHide: true,
  });
  child.once("error", reject);
  child.once("exit", (code) => resolve(code ?? 1));
});

const readJson = (name) => {
  const file = path.join(root, name);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
};
const result = readJson("proof-result.json");
const summary = readJson("diagnostic-summary.json");
console.log(JSON.stringify({
  diagnosticRoot: root,
  proofExitCode: run,
  explicitGpuDisabled: disableGpu,
  hardwareAccelerationDisabled: disableHardwareAcceleration,
  proofResult: result,
  diagnosticSummary: summary,
}, null, 2));

process.exitCode = run === 0 ? 0 : 1;
