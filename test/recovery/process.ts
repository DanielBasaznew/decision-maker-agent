// A separate operator process for the recovery tests. It works until its runs are finished or waiting, or until it is killed.
// Arguments: the task and its settings as JSON. Results are printed as JSON lines.
import { ActionRunner } from "../../src/actions/runner.ts";
import type { ExternalService, LookupResult } from "../../src/actions/service.ts";
import { Worker } from "../../src/jobs/worker.ts";
import type { Receipt } from "../../src/store/actions.ts";
import { Store } from "../../src/store/store.ts";
import { installOfflineGuard } from "../../src/safety/offline-guard.ts";
import { delay } from "../../src/util.ts";
import type { MockOptions } from "../support/mock-service.ts";
import { event, order, silent } from "../support/state.ts";

export type CrashPoint = "before_dispatch" | "marked_but_not_sent" | "after_acceptance" | "before_checkpoint" | "after_checkpoint";
export type Task =
  | { task: "open"; path: string }
  | { task: "accept"; path: string; startAt: number }
  | { task: "claim"; path: string; startAt: number }
  | { task: "work"; path: string; url: string; options: MockOptions; crash?: CrashPoint; pause?: boolean };

const print = (value: unknown) => process.stdout.write(JSON.stringify(value) + "\n");
/** SIGKILL cannot be caught: no cleanup, no rollback code and no finally block runs. */
const die = (): never => { process.kill(process.pid, "SIGKILL"); throw new Error("still alive"); };

/** Reaches the mock service, which lives in another process, over the loopback interface. */
function remote(url: string, options: MockOptions, crash: CrashPoint | undefined): ExternalService {
  const call = async (path: string, body: object, signal: AbortSignal) => {
    const response = await fetch(url + path, { method: "POST", body: JSON.stringify(body), signal });
    return response.json() as Promise<unknown>;
  };
  return {
    name: "delivery",
    ...(options.idempotencyWindowMs === undefined ? {} : { idempotency: { windowMs: options.idempotencyWindowMs } }),
    ...(options.settleMs === undefined ? {} : {
      lookup: { settleMs: options.settleMs, find: async (request) => await call("/find", { key: request.idempotencyKey }, request.signal) as LookupResult },
    }),
    send: async (request) => {
      if (crash === "marked_but_not_sent") die();
      return await call("/send", { key: request.idempotencyKey, payload: request.payload }, request.signal) as Receipt;
    },
  };
}

const task = JSON.parse(process.argv[2]!) as Task;
installOfflineGuard();
if ("startAt" in task) await delay(task.startAt - Date.now());
if (task.task === "open") print("opening");
const store = new Store(task.path);

if (task.task === "open") {
  print("open");
} else if (task.task === "accept") {
  for (let i = 0; i < 20; i++) print(store.queue.accept(event(`e${i}`), { workflow: "pilot", maxAttempts: 3 }));
} else if (task.task === "claim") {
  for (let claim; (claim = store.queue.claim(`p${process.pid}`, 60_000));) {
    print(claim.event.eventId);
    store.queue.succeed(claim.lease);
  }
} else {
  const { crash, pause } = task;
  const service = remote(task.url, task.options, crash);
  const actions = new ActionRunner(store, { authorize: () => { if (crash === "before_dispatch") die(); }, sendTimeoutMs: 5000 });
  const worker = new Worker({
    store, actions, log: silent, leaseMs: 400, retryBaseMs: 50,
    workflows: {
      pilot: [
        { name: "prepare", run: async () => { print({ stage: "prepare" }); return { output: { price: 100 } }; } },
        { name: "order", run: async ({ output, perform }) => {
          print({ stage: "order" });
          if (pause) await delay(300);
          const { externalId, replayed } = await perform(order({ payload: output("prepare") }), service);
          if (crash === "before_checkpoint") die();
          return { output: { externalId, replayed } };
        } },
        { name: "report", run: async () => { print({ stage: "report" }); if (crash === "after_checkpoint") die(); } },
      ],
    },
  });
  for (const deadline = Date.now() + 10_000; Date.now() < deadline;) {
    const ended = await worker.runNext();
    if (ended === "lost") print({ ended });
    if (ended !== "queued" && store.queue.runsIn("queued").length + store.queue.runsIn("running").length === 0) break;
    await delay(20);
  }
}
store.close();
