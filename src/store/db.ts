// Ported from Week 2 verified-delivery-harness, src/store/db.ts @ 4d20e97.
// Changed here: tx() keeps the original error when SQLite has already rolled back, and several processes can open a new file
// together. Before, some of them failed with "database is locked". Deleted content is overwritten. afterCommit() is new.
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";

export type Param = SQLInputValue;

const LOCK_WAIT_MS = 5000;
const SQLITE_BUSY = 5;

/**
 * Thin synchronous wrapper over node:sqlite.
 *
 * Every call runs to completion on the event loop, so a transaction opened with tx() cannot be
 * interleaved with another request in this process. BEGIN IMMEDIATE also takes SQLite's write
 * lock up front, which serialises writers if a second process ever opens the same file.
 */
export class Db {
  readonly path: string;
  #db: DatabaseSync;
  #statements = new Map<string, StatementSync>();
  #depth = 0;
  #afterCommit: (() => void)[] = [];

  constructor(path: string) {
    this.path = path;
    if (path !== ":memory:") {
      const dir = dirname(path);
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    this.#db = new DatabaseSync(path, { timeout: LOCK_WAIT_MS });
    if (path !== ":memory:") chmodSync(path, 0o600);
    this.#useWal();
    this.#db.exec("PRAGMA synchronous = FULL");
    this.#db.exec("PRAGMA foreign_keys = ON");
    // Overwrites deleted content with zeros, so a forgotten entry does not stay readable in free pages of this file.
    this.#db.exec("PRAGMA secure_delete = ON");
  }

  /** SQLite does not always wait for the lock while it switches a new file to WAL, so another process can get in the way. */
  #useWal(): void {
    for (const deadline = Date.now() + LOCK_WAIT_MS; ;) {
      try {
        return this.#db.exec("PRAGMA journal_mode = WAL");
      } catch (error) {
        if ((error as { errcode?: number }).errcode !== SQLITE_BUSY || Date.now() > deadline) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
      }
    }
  }

  exec(sql: string): void {
    this.#db.exec(sql);
  }

  get<T>(sql: string, ...params: Param[]): T | undefined {
    return this.#statement(sql).get(...params) as T | undefined;
  }

  all<T>(sql: string, ...params: Param[]): T[] {
    return this.#statement(sql).all(...params) as T[];
  }

  run(sql: string, ...params: Param[]): { changes: number; lastInsertRowid: number } {
    const result = this.#statement(sql).run(...params);
    return { changes: Number(result.changes), lastInsertRowid: Number(result.lastInsertRowid) };
  }

  /** Changes whenever this or another connection has written something. */
  version(): string {
    return `${this.get<{ data_version: number }>("PRAGMA data_version")!.data_version}/${this.get<{ n: number }>("SELECT total_changes() AS n")!.n}`;
  }

  /** Runs fn atomically. fn must be synchronous; nested calls use savepoints. */
  tx<T>(fn: () => T): T {
    const nested = this.#depth > 0;
    const savepoint = `sp_${this.#depth}`;
    const waiting = this.#afterCommit.length;
    let result: T;
    this.#db.exec(nested ? `SAVEPOINT ${savepoint}` : "BEGIN IMMEDIATE");
    this.#depth++;
    try {
      result = fn();
      if (result instanceof Promise) throw new Error("Db.tx callback must be synchronous");
      this.#db.exec(nested ? `RELEASE ${savepoint}` : "COMMIT");
    } catch (error) {
      this.#afterCommit.length = waiting;
      // SQLite may already have ended the transaction itself; a second ROLLBACK would hide the original error.
      if (this.#db.isTransaction) {
        this.#db.exec(nested ? `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}` : "ROLLBACK");
      }
      throw error;
    } finally {
      this.#depth--;
    }
    if (!nested) for (const run of this.#afterCommit.splice(0)) run();
    return result;
  }

  /** Runs fn once the outermost open transaction is committed, never if it is rolled back, and at once when none is open. */
  afterCommit(fn: () => void): void {
    if (this.#depth === 0) fn();
    else this.#afterCommit.push(fn);
  }

  /** Empties the write-ahead log, which still holds old page contents. False when another connection is reading. */
  truncateLog(): boolean {
    return this.get<{ busy: number }>("PRAGMA wal_checkpoint(TRUNCATE)")?.busy === 0;
  }

  close(): void {
    this.#statements.clear();
    if (this.#db.isOpen) this.#db.close();
  }

  #statement(sql: string): StatementSync {
    let statement = this.#statements.get(sql);
    if (!statement) {
      statement = this.#db.prepare(sql);
      this.#statements.set(sql, statement);
    }
    return statement;
  }
}
