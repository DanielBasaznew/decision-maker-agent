import { appendFileSync, existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { exportSnapshot } from "../memory/files.ts";
import { Memory } from "../memory/memory.ts";
import type { Registry } from "../registry/load.ts";
import type { Store } from "../store/store.ts";
import { fingerprint } from "../util.ts";

/** Where the running program keeps what can only be recorded while a session is open: its weekly memory and the tools of its world. */
export function evidenceDir(stateDir: string, sessionRun: string): string {
  // The ID comes from outside, so it never becomes a path.
  return join(stateDir, "evidence", fingerprint(sessionRun).slice(0, 12));
}

export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(`${path}.tmp`, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${path}.tmp`, path);
}

/** Every call of Sim Hours in a session that is only recorded, one in each line, with the time at which it came. */
export const CALLS = "calls.jsonl";

/** What the world of a session answered to tools that only read (npm run world:read). */
export const READS = "world-reads.jsonl";

export function appendLine(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  appendFileSync(path, `${JSON.stringify(value)}\n`, { mode: 0o600 });
}

/** The memory at the end of a week of the cycle. Returns the folder, or undefined when no session is open or this week is there already. */
export function snapshotWeek(store: Store, registry: Registry, stateDir: string, week: number): string | undefined {
  const session = store.sessions.current();
  if (!session) return undefined;
  const target = join(evidenceDir(stateDir, session.run_id), "memory");
  if (existsSync(join(target, `week-${week}`))) return undefined;
  mkdirSync(target, { recursive: true, mode: 0o700 });
  return exportSnapshot(new Memory(store, registry), target, { week, runId: fingerprint(session.run_id).slice(0, 12) });
}
