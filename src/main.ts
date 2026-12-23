import { loadConfig } from "./config.ts";
import { Logger } from "./log.ts";
import { loadRegistry } from "./registry/load.ts";
import { installOfflineGuard } from "./safety/offline-guard.ts";
import { runSmokeCheck } from "./smoke.ts";

// Starts, checks the machine and the business configuration, and exits. Nothing acts on the configuration yet:
// the agent executor arrives in Step 10 and the policy gate in Step 11.
const log = new Logger();
try {
  const config = loadConfig(process.env);
  installOfflineGuard();
  const checks = runSmokeCheck(config);
  const registry = loadRegistry(config.registryDir);
  log.info("startup check passed", { mode: config.mode, node: process.version, checks: [...checks, "registry"], versions: registry.versions });
} catch (error) {
  log.error("startup check failed", { error });
  process.exitCode = 1;
}
