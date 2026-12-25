import { join, resolve } from "node:path";
import { loadConfig } from "../config.ts";
import { loadRegistry } from "../registry/load.ts";
import { installOfflineGuard } from "../safety/offline-guard.ts";
import { errorMessage } from "../util.ts";
import { exportEvidence } from "./export.ts";
import { gitSha } from "./health.ts";

// npm run export -- <new folder> [name of a database in sessions/ of the state folder]
installOfflineGuard();
try {
  const [folder, earlier] = process.argv.slice(2);
  if (!folder) throw new Error("name a new folder, for example ../dma-exports/practice-1");
  const config = loadConfig(process.env);
  const target = resolve(folder);
  const files = await exportEvidence({ stateDir: config.stateDir, target, registry: loadRegistry(config.registryDir), gitSha: gitSha() ?? "unknown", ...(earlier ? { database: join(config.stateDir, "sessions", earlier) } : {}) });
  console.log(`${files.length} files written to ${target}. They hold what the simulated people wrote; read them before you add them to Git.`);
} catch (error) {
  console.error(errorMessage(error));
  process.exitCode = 1;
}
