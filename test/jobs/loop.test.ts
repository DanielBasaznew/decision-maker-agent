import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WorkLoop } from "../../src/jobs/loop.ts";
import { delay } from "../../src/util.ts";
import { silent } from "../support/state.ts";

/** Jobs that end when they are told to, or when they are aborted. */
function jobs(many: number) {
  const waiting = Array.from({ length: many }, (_, i) => i);
  const [running, ended, aborted] = [new Map<number, () => void>(), [] as number[], [] as number[]];
  const runNext = async (signal: AbortSignal) => {
    const job = waiting.shift();
    if (job === undefined) return undefined;
    await new Promise<void>((resolve) => { running.set(job, resolve); signal.addEventListener("abort", () => { aborted.push(job); resolve(); }, { once: true }); });
    running.delete(job);
    ended.push(job);
    return "succeeded";
  };
  return { waiting, running, ended, aborted, runNext };
}
const loopOf = (runNext: (signal: AbortSignal) => Promise<unknown>, atOnce?: number) => new WorkLoop({ runNext, nextDue: () => undefined, now: () => new Date(), log: silent, ...(atOnce ? { atOnce } : {}) });

describe("the work loop", () => {
  it("does one job at a time unless it is told otherwise, and with more lanes one stuck job holds up nobody", async () => {
    for (const [atOnce, at] of [[undefined, 1], [4, 4]] as const) {
      const all = jobs(6);
      const loop = loopOf(all.runNext, atOnce);
      loop.start();
      await delay(20);
      assert.equal(all.running.size, at);
      if (atOnce) { for (let i = 0; i < 8; i++) { for (const [job, end] of [...all.running]) if (job !== 0) end(); await delay(10); } assert.deepEqual(all.ended.toSorted(), [1, 2, 3, 4, 5]); }
      await loop.stop();
      assert.equal(all.running.size, 0);
    }
  });

  it("holds all lanes: every job is aborted before the change, and none begins during it", async () => {
    const all = jobs(9);
    const loop = loopOf(all.runNext, 3);
    loop.start();
    await delay(20);
    const during = await loop.hold(1_000, () => all.running.size);
    assert.equal(during, 0);
    assert.deepEqual(all.aborted.toSorted(), [0, 1, 2]);
    await delay(20);
    assert.equal(all.running.size, 3, "the work goes on afterwards");
    await loop.stop();
  });

  it("does not miss a wake-up that comes while it works", async () => {
    let turns = 0;
    const loop: WorkLoop = loopOf(async () => { if (++turns === 1) loop.wake(); return undefined; });
    loop.start();
    await delay(60);
    assert.ok(turns >= 2, "it would sleep for a second otherwise");
    await loop.stop();
  });
});
