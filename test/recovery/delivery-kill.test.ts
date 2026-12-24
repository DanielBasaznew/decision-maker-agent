import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { Interrupted } from "../../demo/delivery/interrupted.ts";
import { DeliveryBench } from "../support/delivery-bench.ts";

// A real process that is ended with SIGKILL while it places an order at the harness.

let bench: DeliveryBench;
beforeEach(async () => {
  bench = await new DeliveryBench().open();
  bench.accepts("alder-works");
  await bench.work();
  const { desk } = bench.operator();
  assert.equal(bench.owner.approve(desk, desk.requests()[0]!).result, "done");
});
afterEach(() => bench.shut());

/** Starts it and waits until it is dead. */
async function killed(crash?: "before_sending"): Promise<void> {
  const { scenario, owner, harness } = bench;
  const settings: Interrupted = { path: scenario.path, now: scenario.now, ahead: scenario.ahead, ownerKey: owner.key, access: harness.access, ...(crash ? { crash } : {}) };
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "demo/delivery/interrupted.ts", JSON.stringify(settings)], { stdio: ["ignore", "inherit", "inherit"] });
  if (!crash) harness.onOrder = () => { child.kill("SIGKILL"); };
  const [, signal] = await once(child, "exit") as [number | null, string | null];
  harness.onOrder = () => {};
  assert.equal(signal, "SIGKILL");
  assert.deepEqual(bench.orders().map(({ state }) => state), ["in_progress"]);
}
const result = () => [bench.harness.orders.size, bench.harness.submissions, bench.harness.retired.length, ...bench.orders().map(({ state }) => state)];

describe("the operator is killed while it orders from the harness", () => {
  it("after the harness has the order: the next process finds it and sends nothing", async () => {
    await killed();
    await bench.work();
    assert.deepEqual(result(), [1, 1, 0, "in_progress"], "nobody touches it while the dead process could still be at work");
    await bench.wait(2);
    assert.deepEqual(result(), [1, 1, 0, "succeeded"]);
    assert.equal(bench.state(bench.orders()[0]!.action_id), "accepted");
  });

  it("before anything was sent: the next process sends nothing by itself, and places one order once the owner has looked", async () => {
    await killed("before_sending");
    await bench.wait(2);
    assert.deepEqual(result().slice(0, 3), [0, 0, 0]);
    for (let i = 0; i < 3; i++) await bench.wait(7);
    assert.deepEqual(result(), [0, 0, 0, "needs_owner"]);
    bench.owner.send(bench.operator().desk, "settle", { action: bench.orders()[0]!.action_id, result: "did_not_happen" });
    await bench.work();
    assert.deepEqual(result(), [1, 1, 0, "succeeded"]);
  });
});
