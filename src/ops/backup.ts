import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { sha256Hex } from "../util.ts";

export interface BackedUp { file: string; bytes: number; sha256: string; integrity?: "ok" }

/** SQLite makes these again, and a copy of them would not belong to the copied database. The lock holds nothing. */
const LEFT_OUT = /(?:\.db-(?:wal|shm|journal)|^endpoint-lock\.db)$/;

/**
 * Copies the whole state folder, also while the operator runs: SQLite's own backup gives each database as it is at one moment. Every copy is
 * checked, and the manifest holds its hash. The keys are part of it, because without them a restored state cannot be used, so the
 * copy is as confidential as the original and only this user can read it.
 */
export async function backupState(stateDir: string, target: string, now = new Date()): Promise<BackedUp[]> {
  if (!existsSync(stateDir)) throw new Error(`there is no state folder ${stateDir}`);
  if (existsSync(target)) throw new Error(`${target} exists already; a backup never overwrites anything`);
  if (!relative(stateDir, target).startsWith("..")) throw new Error("a backup must not lie inside the state folder");
  const files = readdirSync(stateDir, { recursive: true, withFileTypes: true }).filter((item) => item.isFile())
    .map((item) => relative(stateDir, join(item.parentPath, item.name))).filter((file) => !LEFT_OUT.test(file)).sort();
  mkdirSync(target, { recursive: true, mode: 0o700 });
  const done: BackedUp[] = [];
  for (const file of files) {
    const [from, to] = [join(stateDir, file), join(target, file)];
    mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
    if (file.endsWith(".db")) await copyDatabase(from, to);
    else copyFileSync(from, to);
    chmodSync(to, 0o600);
    const content = readFileSync(to);
    done.push({ file, bytes: content.length, sha256: sha256Hex(content), ...(file.endsWith(".db") ? { integrity: "ok" as const } : {}) });
  }
  writeFileSync(join(target, "manifest.json"), `${JSON.stringify({ made_at: now.toISOString(), from: stateDir, files: done }, null, 2)}\n`, { mode: 0o600 });
  return done;
}

async function copyDatabase(from: string, to: string): Promise<void> {
  const source = new DatabaseSync(from, { timeout: 5_000 });
  try { await backup(source, to); } finally { source.close(); }
  const copy = new DatabaseSync(to);
  try {
    // One file without a log beside it, so that it can be moved and read on its own.
    copy.exec("PRAGMA journal_mode = DELETE");
    const found = copy.prepare("PRAGMA integrity_check").all().map((row) => String(row["integrity_check"])).join("; ");
    if (found !== "ok") throw new Error(`${from} is damaged: ${found.slice(0, 300)}`);
  } finally { copy.close(); }
}

/** Compares a backup with its manifest. Returns the files that are missing or differ. */
export function verifyBackup(target: string): string[] {
  const { files } = JSON.parse(readFileSync(join(target, "manifest.json"), "utf8")) as { files: BackedUp[] };
  return files.filter(({ file, sha256 }) => !existsSync(join(target, file)) || sha256Hex(readFileSync(join(target, file))) !== sha256).map(({ file }) => file);
}
