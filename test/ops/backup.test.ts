import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { backupState, verifyBackup } from "../../src/ops/backup.ts";
import { localKey } from "../../src/secrets.ts";
import { Store } from "../../src/store/store.ts";

test("a backup holds what is only in the log yet, can be used as a state folder, and never overwrites one", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "dma-backup-"));
  t.after(() => { rmSync(root, { recursive: true, force: true }); });
  const [state, copy] = [join(root, "state"), join(root, "copy")];
  const key = localKey(state, "owner");
  const store = new Store(join(state, "operator.db"));
  t.after(() => { store.close(); });
  store.queue.accept({ source: "test", eventId: "e-1", kind: "note", payload: {} }, { workflow: "none", maxAttempts: 1 });

  const files = await backupState(state, copy);
  assert.deepEqual(files.map(({ file }) => file), ["operator.db", "owner.key"], "the copy has no log files of SQLite");
  assert.equal(statSync(join(copy, "owner.key")).mode & 0o777, 0o600);
  assert.equal(statSync(copy).mode & 0o777, 0o700);
  assert.deepEqual(verifyBackup(copy), []);
  assert.equal(localKey(copy, "owner"), key);
  await assert.rejects(backupState(state, copy), /never overwrites/);
  await assert.rejects(backupState(state, join(state, "inside")), /must not lie inside/);

  const again = join(root, "restored");
  await backupState(copy, again);
  const restored = new Store(join(again, "operator.db"));
  assert.equal(restored.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM inbound_events")!.n, 1);
  restored.close();

  appendFileSync(join(copy, "owner.key"), "x");
  assert.deepEqual(verifyBackup(copy), ["owner.key"]);
  assert.ok(!existsSync(join(copy, "operator.db-wal")));
});
