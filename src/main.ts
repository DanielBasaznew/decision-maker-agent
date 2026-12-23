import { loadConfig } from "./config.ts";
import { Logger } from "./log.ts";
import { installOfflineGuard } from "./safety/offline-guard.ts";
import { runSmokeCheck } from "./smoke.ts";

// Step 5 foundation only: this starts, checks itself and exits. No agent, registry or service adapter exists yet.
const log = new Logger();
try {
  const config = loadConfig(process.env);
  installOfflineGuard();
  const checks = runSmokeCheck(config);
  log.info("foundation check passed", { mode: config.mode, node: process.version, checks });
} catch (error) {
  log.error("foundation check failed", { error });
  process.exitCode = 1;
}
