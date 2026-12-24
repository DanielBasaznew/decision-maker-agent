import { loadConfig } from "./config.ts";
import { Logger } from "./log.ts";
import { checkPolicy } from "./policy/decision.ts";
import { loadRegistry } from "./registry/load.ts";
import { installOfflineGuard } from "./safety/offline-guard.ts";
import { runSmokeCheck } from "./smoke.ts";

// Starts, checks the machine and the business configuration, and exits. It runs no agent yet: the events that start one come
// from the operator contract (Step 12), and assembleOperator() in operator.ts is ready for them.
const log = new Logger();
try {
  const config = loadConfig(process.env);
  installOfflineGuard();
  const checks = runSmokeCheck(config);
  const registry = loadRegistry(config.registryDir);
  checkPolicy(registry);
  log.info("startup check passed", { mode: config.mode, node: process.version, checks: [...checks, "registry", "policy"], versions: registry.versions });
} catch (error) {
  log.error("startup check failed", { error });
  process.exitCode = 1;
}
