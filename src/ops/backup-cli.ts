import { resolve } from "node:path";
import { loadConfig } from "../config.ts";
import { installOfflineGuard } from "../safety/offline-guard.ts";
import { errorMessage } from "../util.ts";
import { backupState, verifyBackup } from "./backup.ts";

// npm run backup -- <new folder>            copies the state folder; the operator may run
// npm run backup -- --check <folder>        compares an earlier backup with its manifest
installOfflineGuard();
try {
  const [first, second] = process.argv.slice(2);
  if (first === "--check" && second) {
    const wrong = verifyBackup(resolve(second));
    if (wrong.length > 0) throw new Error(`missing or changed: ${wrong.join(", ")}`);
    console.log(`${resolve(second)}: every file is as it was copied`);
  } else {
    if (!first || first.startsWith("-")) throw new Error("name a new folder outside the repository, for example ../dma-backups/before-practice");
    const files = await backupState(loadConfig(process.env).stateDir, resolve(first));
    console.log(`${files.length} files copied to ${resolve(first)}, ${files.filter(({ integrity }) => integrity).length} databases checked. It holds the keys of this state: keep it private.`);
  }
} catch (error) {
  console.error(errorMessage(error));
  process.exitCode = 1;
}
