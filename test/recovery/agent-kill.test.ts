import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { MockOptions } from "../support/mock-service.ts";
import type { AgentCrash } from "./agent-process.ts";
import { finish, setUpAgent } from "./support.ts";

// An agent's run in real processes that are ended with SIGKILL at a named moment.

type Named = Exclude<AgentCrash, number>;
type Expected = { effects: number; calls: number; action: string; run: string };
const once = (calls = 1): Expected => ({ effects: 1, calls, action: "succeeded", run: "succeeded" });
const halted = (effects: number): Expected => ({ effects, calls: effects, action: "needs_owner", run: "waiting" });
const usual: Record<Named, Expected> = {
  before_dispatch: once(), marked_but_not_sent: once(), after_acceptance: once(), before_checkpoint: once(), after_checkpoint: once(),
  during_model_call: once(), in_review: once(), at_the_end: once(),
};
const SERVICES: Record<string, { options: MockOptions; expected: Record<Named, Expected> }> = {
  "lookup and idempotency keys": { options: { settleMs: 200, idempotencyWindowMs: null }, expected: usual },
  "lookup only": { options: { settleMs: 200 }, expected: usual },
  "idempotency keys only": { options: { idempotencyWindowMs: null }, expected: { ...usual, after_acceptance: once(2) } },
  // The operator cannot tell these two halts apart: in one the order exists and in the other it does not. So it asks.
  "neither": { options: {}, expected: { ...usual, marked_but_not_sent: halted(0), after_acceptance: halted(1) } },
};

for (const [name, { options, expected }] of Object.entries(SERVICES)) {
  describe(`an agent's process is killed; the service offers ${name}`, { concurrency: 4 }, () => {
    for (const [crash, want] of Object.entries(expected) as [Named, Expected][]) {
      it(crash.replaceAll("_", " "), async (t) => {
        const { service, hooks, provider, store, runId, launch, steps, row, result, graphRows } = await setUpAgent(t, options);
        const first = launch({ crash });
        if (crash === "after_acceptance") hooks.onAccepted = () => first.process.kill("SIGKILL");
        if (crash === "during_model_call") {
          const answer = provider.script;
          provider.script = (body, i) => { if (i !== 1) return answer(body, i); first.process.kill("SIGKILL"); return { fault: "never" }; };
        }
        assert.equal((await first.exited).signal, "SIGKILL");
        hooks.onAccepted = () => false;
        const interrupted = { action: row()?.state, run: store.queue.run(runId)!.state, effects: service.effects };
        assert.equal(interrupted.run, "running");
        assert.ok(graphRows() > 0);

        await finish(launch());
        const got = { effects: service.effects, calls: service.calls, action: row()!.state, run: store.queue.run(runId)!.state };
        t.diagnostic(`${name} | ${crash} | after the kill: action ${interrupted.action}, run ${interrupted.run}, effects ${interrupted.effects} | after the restart: action ${got.action}, run ${got.run}, effects ${got.effects}, calls ${got.calls}, model requests ${provider.requests.length}`);
        assert.deepEqual(got, want);
        // The answer of the first turn was saved, so the model was not asked for it again.
        assert.equal(provider.requests.length, want.run === "waiting" ? 1 : crash === "during_model_call" ? 3 : 2);
        // LangGraph saves a finished call while the next one starts, so a kill right then repeats a read or a note. Never an act.
        const reads = steps("tool").filter((step) => step["tool"] === "read_pilot_spec").length;
        assert.ok(reads === 1 || (reads === 2 && ["before_dispatch", "marked_but_not_sent"].includes(crash)), `${reads} reads`);
        if (want.run === "succeeded") assert.deepEqual([result().unconfirmed, steps("finished").length, graphRows()], [[], 1, 0]);

        if (crash !== "after_acceptance") return;
        // A third start finds nothing to do and changes nothing.
        assert.deepEqual(await finish(launch()), ['{"writes":0}']);
        assert.deepEqual([service.effects, service.calls], [want.effects, want.calls]);
      });
    }
  });
}
