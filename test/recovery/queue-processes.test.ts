import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { Store } from "../../src/store/store.ts";
import { delay } from "../../src/util.ts";
import { event, State } from "../support/state.ts";
import type { Task } from "./queue-process.ts";
import { finish, start as startFile, until } from "./support.ts";

// Real processes on one real database file.

const start = (task: Task) => startFile("queue-process", task);

describe("several processes on one new database", { concurrency: true }, () => {
  let state: State;
  before(() => { state = new State(); });
  after(() => state.remove());

  it("a new file that another process has locked is waited for", async () => {
    const path = join(state.dir, "locked.db");
    const holder = new DatabaseSync(path);
    holder.exec("BEGIN EXCLUSIVE; CREATE TABLE held (x)");
    const child = start({ task: "open", path });
    await until(() => child.lines.length > 0);
    await delay(200);
    assert.deepEqual(child.lines, ['"opening"']);
    holder.exec("COMMIT");
    holder.close();
    assert.deepEqual(await finish(child), ['"opening"', '"open"']);
  });

  it("accept 20 events, each delivered four times, once; then never claim the same job twice", async () => {
    const four = async (task: "accept" | "claim") => {
      const startAt = Date.now() + 400;
      return (await Promise.all(Array.from({ length: 4 }, () => finish(start({ task, path: state.path, startAt }))))).flat().map((line) => JSON.parse(line));
    };
    const accepted = await four("accept") as { runId: string; duplicate: boolean }[];
    assert.deepEqual([accepted.length, accepted.filter((a) => !a.duplicate).length, new Set(accepted.map((a) => a.runId)).size], [80, 20, 20]);
    const store = new Store(state.path);
    for (let i = 20; i < 200; i++) store.queue.accept(event(`e${i}`), { workflow: "pilot", maxAttempts: 3 });
    const claimed = await four("claim") as string[];
    assert.deepEqual([claimed.length, new Set(claimed).size, store.queue.runsIn("succeeded").length], [200, 200, 200]);
    store.close();
  });
});
