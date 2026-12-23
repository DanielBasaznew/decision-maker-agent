import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { Db } from "../src/store/db.ts";

describe("Db", () => {
  let dir: string;
  let path: string;
  let db: Db;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "dma-db-"));
    path = join(dir, "state", "test.db");
    db = new Db(path);
    db.exec("CREATE TABLE item (id INTEGER PRIMARY KEY ON CONFLICT ROLLBACK, name TEXT)");
  });
  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const names = () => db.all<{ name: string }>("SELECT name FROM item ORDER BY id").map((row) => row.name);
  const insert = (id: number, name: string) => db.run("INSERT INTO item VALUES (?, ?)", id, name);

  it("opens a private file with durable settings", () => {
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal(db.get<{ journal_mode: string }>("PRAGMA journal_mode")?.journal_mode, "wal");
    assert.equal(db.get<{ synchronous: number }>("PRAGMA synchronous")?.synchronous, 2);
    assert.equal(db.get<{ foreign_keys: number }>("PRAGMA foreign_keys")?.foreign_keys, 1);
  });

  it("keeps committed rows after reopening", () => {
    assert.equal(db.tx(() => insert(1, "kept").changes), 1);
    db.close();
    db = new Db(path);
    assert.deepEqual(names(), ["kept"]);
  });

  it("undoes a failed transaction, and only the inner part of a failed nested one", () => {
    assert.throws(() => db.tx(() => { insert(1, "lost"); throw new Error("stop"); }), /stop/);
    db.tx(() => {
      insert(2, "outer");
      assert.throws(() => db.tx(() => { insert(3, "inner"); throw new Error("inner stop"); }), /inner stop/);
    });
    assert.deepEqual(names(), ["outer"]);
  });

  it("refuses an asynchronous callback", () => {
    assert.throws(() => db.tx(async () => insert(1, "async")), /must be synchronous/);
    assert.deepEqual(names(), []);
  });

  it("reports the original error when SQLite ended the transaction itself, and stays usable", () => {
    insert(1, "first");
    assert.throws(() => db.tx(() => insert(1, "duplicate")), /UNIQUE constraint failed/);
    db.tx(() => insert(2, "second"));
    assert.deepEqual(names(), ["first", "second"]);
  });

  it("runs what waits for the commit after the outermost transaction, and never after a rollback", () => {
    const seen: string[] = [];
    const note = (name: string) => db.afterCommit(() => seen.push(`${name}:${names().join("+")}`));
    note("none open");
    db.tx(() => {
      insert(1, "outer");
      assert.throws(() => db.tx(() => { note("inner, undone"); throw new Error("stop"); }), /stop/);
      db.tx(() => { insert(2, "inner"); note("inner"); });
      assert.deepEqual(seen, ["none open:"]);
    });
    assert.throws(() => db.tx(() => { note("outer, undone"); throw new Error("stop"); }), /stop/);
    assert.deepEqual(seen, ["none open:", "inner:outer+inner"]);
  });
});
