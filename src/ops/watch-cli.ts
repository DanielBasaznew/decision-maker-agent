import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { loadConfig } from "../config.ts";
import { loadRegistry } from "../registry/load.ts";
import { installOfflineGuard } from "../safety/offline-guard.ts";
import { delay, errorMessage } from "../util.ts";
import { backupState } from "./backup.ts";
import { exportEvidence } from "./export.ts";
import { gitSha } from "./health.ts";
import { look } from "./watch.ts";

// npm run watch                      shows how the operator stands, and rings when something needs you
// npm run watch -- practice-4        the same, and at the end of the session it keeps ../dma-exports/practice-4 and ../dma-backups/after-practice-4
// It only reads. Ctrl-C ends it at any time, and the operator goes on.
installOfflineGuard();
const LOOK_MS = 5_000;
/** After the end the last answers and records get this long to be written. */
const SETTLE_MS = 10_000;
try {
  const [name] = process.argv.slice(2);
  if (name !== undefined && !/^[a-z0-9][a-z0-9-]{0,60}$/.test(name)) throw new Error("name the run with small letters, numbers and dashes, for example practice-4");
  const config = loadConfig(process.env);
  const targets = name ? [resolve("..", "dma-exports", name), resolve("..", "dma-backups", `after-${name}`)] as const : undefined;
  const taken = targets?.find((target) => existsSync(target));
  if (taken) throw new Error(`${taken} exists already; evidence is never overwritten. Take another name`);
  const over = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => { over.abort(); });
  const say = (text: string) => {
    console.log(text);
    // Kept with the state, so a backup holds it too.
    try { appendFileSync(join(config.stateDir, "watch.log"), `${new Date().toISOString()} ${text.replace(/\u0007|\u001b\[\d*m/g, "")}\n`, { mode: 0o600 }); } catch (error) { console.error(errorMessage(error)); }
  };
  const color = process.stdout.isTTY ? { critical: "\u0007\u001b[31m", warn: "\u001b[33m", end: "\u001b[0m" } : { critical: "", warn: "", end: "" };
  const told = new Set<string>();
  let [last, openRun, first]: [string, string | undefined, boolean] = ["", undefined, true];
  let known: string | undefined;
  console.log(`Looking every ${LOOK_MS / 1000} seconds. ${targets ? "At the end of the session the evidence is kept by itself." : "The evidence is not kept by itself: name the run for that."} Ctrl-C ends only this window.`);
  while (!over.signal.aborted) {
    try {
      const { line, session, alerts } = look(config.stateDir, new Date());
      const time = new Date().toLocaleTimeString("en-GB");
      if (line !== last) { say(`${time} ${line}`); last = line; }
      // A new session begins with an empty database, so the same names mean something new.
      if (session?.run !== known) { told.clear(); known = session?.run; }
      const fresh = alerts.filter(({ key }) => !told.has(key));
      for (const { key } of fresh) told.add(key);
      // What an earlier session has left behind is no news.
      const old = first && session?.state !== "open" ? fresh.filter(({ key }) => !/^(?:silent|relay|switches)/.test(key)) : [];
      if (old.length > 0) console.log(`${old.length} messages of the earlier session are left out.`);
      for (const { level, text } of fresh.filter((each) => !old.includes(each))) say(`${color[level]}${time} ${level === "critical" ? "!! " : "-  "}${text}${color.end}`);
      first = false;
      if (session?.state === "open") openRun = session.run;
      else if (openRun !== undefined) {
        openRun = undefined;
        say(`${time} the session is over`);
        if (targets) {
          await delay(SETTLE_MS, over.signal);
          // The copy of everything comes first: an export that fails can be made from it later.
          let failed = false;
          const keep = async (what: string, target: string, make: () => Promise<{ length: number }>) => {
            try { mkdirSync(dirname(target), { recursive: true }); say(`kept: ${(await make()).length} files in ${target}`); } catch (error) { failed = true; say(`${color.critical}!! not kept: ${errorMessage(error)}. Do it by hand: npm run ${what} -- <new folder>${color.end}`); }
          };
          await keep("backup", targets[1], () => backupState(config.stateDir, targets[1]));
          await keep("export", targets[0], () => exportEvidence({ stateDir: config.stateDir, target: targets[0], registry: loadRegistry(config.registryDir), gitSha: gitSha() ?? "unknown" }));
          say("The backup holds the keys of this state: keep it private.");
          if (failed) process.exitCode = 1;
          break;
        }
      }
    } catch (error) { say(`${color.critical}!! this look failed: ${errorMessage(error)}${color.end}`); }
    await delay(LOOK_MS, over.signal);
  }
} catch (error) {
  console.error(errorMessage(error));
  process.exitCode = 1;
}
