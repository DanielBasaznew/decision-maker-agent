import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import type { Config } from "./config.ts";
import { OfflineError } from "./safety/offline-guard.ts";
import { Db } from "./store/db.ts";
import { Store } from "./store/store.ts";

/** Checks the foundation on this machine. Throws on the first problem and returns the names of the checks passed. */
export function runSmokeCheck(config: Config): string[] {
  checkStorage(config.stateDir);
  checkOffline();
  return ["storage", "offline"];
}

/** A committed row must survive closing the database, a rolled-back row must not, and the real schema must install. */
function checkStorage(stateDir: string): void {
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const dir = mkdtempSync(join(stateDir, "smoke-"));
  const path = join(dir, "smoke.db");
  let db = new Db(path);
  try {
    db.exec("CREATE TABLE probe (note TEXT NOT NULL)");
    db.tx(() => db.run("INSERT INTO probe VALUES ('committed')"));
    try {
      db.tx(() => {
        db.run("INSERT INTO probe VALUES ('rolled back')");
        throw new RollbackProbe();
      });
    } catch (error) {
      if (!(error instanceof RollbackProbe)) throw error;
    }
    db.close();
    db = new Db(path);
    const notes = db.all<{ note: string }>("SELECT note FROM probe").map((row) => row.note);
    if (notes.join() !== "committed") throw new Error(`storage check failed: found [${notes.join()}]`);
    new Store(join(dir, "state.db")).close();
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

class RollbackProbe extends Error {}

/** 192.0.2.1 is reserved for documentation (RFC 5737), so nothing is reached even if the guard is missing. */
function checkOffline(): void {
  try {
    const socket = connect({ host: "192.0.2.1", port: 9 });
    socket.on("error", () => {});
    socket.destroy();
  } catch (error) {
    if (error instanceof OfflineError) return;
    throw error;
  }
  throw new Error("offline check failed: an outbound connection was not blocked");
}
