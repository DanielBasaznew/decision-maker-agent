// A separate process that uses the queue, for the tests with several processes. Argument: the task as JSON. Results are printed
// as JSON lines.
import { installOfflineGuard } from "../../src/safety/offline-guard.ts";
import { Store } from "../../src/store/store.ts";
import { delay } from "../../src/util.ts";
import { event } from "../support/state.ts";

export type Task = { task: "open"; path: string } | { task: "accept" | "claim"; path: string; startAt: number };

const print = (value: unknown) => process.stdout.write(JSON.stringify(value) + "\n");
const task = JSON.parse(process.argv[2]!) as Task;
installOfflineGuard();
if ("startAt" in task) await delay(task.startAt - Date.now());
if (task.task === "open") print("opening");
const store = new Store(task.path);

if (task.task === "open") {
  print("open");
} else if (task.task === "accept") {
  for (let i = 0; i < 20; i++) print(store.queue.accept(event(`e${i}`), { workflow: "pilot", maxAttempts: 3 }));
} else {
  for (let claim; (claim = store.queue.claim(`p${process.pid}`, 60_000));) {
    print(claim.event.eventId);
    store.queue.succeed(claim.lease);
  }
}
store.close();
