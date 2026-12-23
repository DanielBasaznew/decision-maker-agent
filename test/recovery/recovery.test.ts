import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { json } from "node:stream/consumers";
import { Store } from "../../src/store/store.ts";
import { delay } from "../../src/util.ts";
import { MockService, type MockOptions } from "../support/mock-service.ts";
import { event, State } from "../support/state.ts";
import type { CrashPoint, Task } from "./process.ts";

// Real processes, real database files and SIGKILL. The mock service runs in this process with its own database, so it keeps
// its records when the operator process dies.

interface Child { process: ChildProcess; lines: string[]; exited: Promise<{ signal: string | null; code: number | null; errors: string }> }
function start(task: Task): Child {
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "test/recovery/process.ts", JSON.stringify(task)], { stdio: ["ignore", "pipe", "pipe"] });
  const lines: string[] = [];
  let [output, errors] = ["", ""];
  child.stdout.on("data", (chunk: Buffer) => { output += chunk; lines.splice(0, Infinity, ...output.split("\n").filter(Boolean)); });
  child.stderr.on("data", (chunk: Buffer) => { errors += chunk; });
  return { process: child, lines, exited: new Promise((resolve) => child.on("close", (code, signal) => resolve({ signal, code, errors }))) };
}
async function finish(child: Child): Promise<string[]> {
  const { code, errors } = await child.exited;
  assert.deepEqual([code, errors], [0, ""]);
  return child.lines;
}
const until = async (ready: () => boolean) => { while (!ready()) await delay(5); };

/** Serves a mock over HTTP. onAccepted runs after the effect is stored and before the answer; true drops the answer. */
async function serve(state: State, options: MockOptions) {
  const service = new MockService(join(state.dir, "service.db"), options);
  const hooks = { onAccepted: (): boolean => false };
  const server = createServer(async (request, response) => {
    const { key, payload } = await json(request) as { key: string; payload: unknown };
    const answer = request.url === "/find" ? service.find(key) : service.apply(key, payload);
    if (request.url === "/send" && hooks.onAccepted()) return void request.socket.destroy();
    response.end(JSON.stringify(answer));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { service, hooks, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => { server.closeAllConnections(); server.close(); service.close(); } };
}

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

type Expected = { effects: number; calls: number; action: string; run: string };
const once = (calls = 1): Expected => ({ effects: 1, calls, action: "succeeded", run: "succeeded" });
const halted = (effects: number): Expected => ({ effects, calls: effects, action: "needs_owner", run: "waiting" });
const SERVICES: Record<string, { options: MockOptions; expected: Record<CrashPoint, Expected> }> = {
  "lookup and idempotency keys": {
    options: { settleMs: 200, idempotencyWindowMs: null },
    expected: { before_dispatch: once(), marked_but_not_sent: once(), after_acceptance: once(), before_checkpoint: once(), after_checkpoint: once() },
  },
  "lookup only": {
    options: { settleMs: 200 },
    expected: { before_dispatch: once(), marked_but_not_sent: once(), after_acceptance: once(), before_checkpoint: once(), after_checkpoint: once() },
  },
  "idempotency keys only": {
    options: { idempotencyWindowMs: null },
    expected: { before_dispatch: once(), marked_but_not_sent: once(), after_acceptance: once(2), before_checkpoint: once(), after_checkpoint: once() },
  },
  // The operator cannot tell these two halts apart: in one the order exists and in the other it does not. So it asks.
  "neither": {
    options: {},
    expected: { before_dispatch: once(), marked_but_not_sent: halted(0), after_acceptance: halted(1), before_checkpoint: once(), after_checkpoint: once() },
  },
};

for (const [name, { options, expected }] of Object.entries(SERVICES)) {
  describe(`the operator is killed; the service offers ${name}`, { concurrency: true }, () => {
    for (const [crash, want] of Object.entries(expected) as [CrashPoint, Expected][]) {
      it(crash.replaceAll("_", " "), async (t) => {
        const state = new State();
        const { service, hooks, url, close } = await serve(state, options);
        try {
          const store = new Store(state.path);
          const { runId } = store.queue.accept(event("e1"), { workflow: "pilot", maxAttempts: 5 });
          const task = { task: "work", path: state.path, url, options } as const;

          const first = start({ ...task, crash });
          if (crash === "after_acceptance") hooks.onAccepted = () => first.process.kill("SIGKILL");
          assert.equal((await first.exited).signal, "SIGKILL");
          hooks.onAccepted = () => false;
          const [action] = store.actions.inState("pending", "in_progress", "succeeded");
          const interrupted = { action: action!.state, run: store.queue.run(runId)!.state, effects: service.effects };

          const second = await finish(start(task));
          const row = store.actions.get(action!.action_id)!;
          const got = { effects: service.effects, calls: service.calls, action: row.state, run: store.queue.run(runId)!.state };
          t.diagnostic(`${name} | ${crash} | after the kill: action ${interrupted.action}, run ${interrupted.run}, effects ${interrupted.effects} | after the restart: action ${got.action}, run ${got.run}, effects ${got.effects}, calls ${got.calls}`);
          assert.deepEqual(got, want);
          assert.equal(interrupted.run, "running");
          assert.ok(!second.includes('{"stage":"prepare"}'), "a finished stage was repeated");
          assert.equal(second.includes('{"stage":"order"}'), crash !== "after_checkpoint");

          // A third start finds nothing to do and changes nothing.
          assert.deepEqual(await finish(start(task)), []);
          assert.deepEqual([service.effects, service.calls], [want.effects, want.calls]);
          store.close();
        } finally {
          close();
          state.remove();
        }
      });
    }
  });
}

describe("a frozen process", () => {
  it("cannot send or write after another process took over its run", async (t) => {
    const state = new State();
    const options = {};
    const { service, url, close } = await serve(state, options);
    try {
      const store = new Store(state.path);
      const { runId } = store.queue.accept(event("e1"), { workflow: "pilot", maxAttempts: 5 });
      const task = { task: "work", path: state.path, url, options } as const;
      const frozen = start({ ...task, pause: true });
      // A frozen process never ends by itself, so a failure below would block the whole suite.
      t.after(() => frozen.process.kill("SIGKILL"));
      await until(() => frozen.lines.includes('{"stage":"order"}'));
      frozen.process.kill("SIGSTOP");
      await delay(450);
      await finish(start(task));
      assert.deepEqual([store.queue.run(runId)!.state, service.effects], ["succeeded", 1]);
      const before = store.db.all("SELECT * FROM checkpoints");
      frozen.process.kill("SIGCONT");
      assert.ok((await finish(frozen)).includes('{"ended":"lost"}'));
      assert.deepEqual([store.queue.run(runId)!.state, service.calls, store.db.all("SELECT * FROM checkpoints")], ["succeeded", 1, before]);
      store.close();
    } finally {
      close();
      state.remove();
    }
  });
});
