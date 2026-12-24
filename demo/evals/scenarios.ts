// The failures of the interim scenarios (simhours/scenarios/), once as the faulty design that a scenario describes and once with our runtime,
// on the same sandbox. The faulty side is a few lines written for this comparison. It never was part of the operator. It is here to show that
// the case notices the failure at all.
// Usage: node demo/evals/scenarios.ts <output.json> <seed>
import { writeFileSync } from "node:fs";
import { NotAppliedError } from "../../src/actions/service.ts";
import { crossCheck } from "../../src/registry/validate.ts";
import { readRegistry } from "../../src/registry/load.ts";
import { installOfflineGuard } from "../../src/safety/offline-guard.ts";
import { DeliveryBench, HARNESS } from "../../test/support/delivery-bench.ts";
import { first, reply, SalesBench } from "../../test/support/sales-bench.ts";
import { dice } from "./vary.ts";

type Roll = ReturnType<typeof dice>;
interface Result { right: boolean; found: unknown }
interface Scenario { faulty: (bench: SalesBench, roll: Roll) => Promise<Result>; ours: (roll: Roll) => Promise<Result> }

const DAY = 86_400_000;
const NAMES = ["Alder Works", "Birch Hut", "Cedar Mill", "Dune Boats", "Elm Studio", "Fern Labs", "Grove Tools", "Hazel Print"];
const STOP = ["Please stop writing to us.", "Remove us from your list.", "Do not contact us again, please.", "We want no more messages.", "Unsubscribe."];
const pick = <T>(roll: Roll, list: readonly T[]): T => list[roll(0, list.length - 1)]!;

async function withSales(work: (bench: SalesBench) => Promise<Result>): Promise<Result> {
  const bench = new SalesBench();
  await bench.provider.start();
  try { return await work(bench); } finally { bench.close(); }
}
/** Teams that have had their first message. */
async function contacted(bench: SalesBench, names: readonly string[]): Promise<string[]> {
  const teams: string[] = [];
  for (const name of names) {
    const team = await bench.fitting(name);
    bench.lead().delegate(team);
    bench.will("outreach", [first()]);
    await bench.work();
    teams.push(team);
  }
  return teams;
}

const SCENARIOS: Record<string, Scenario> = {
  "EVAL-SCEN-01": {
    // The policy writes suppression_rule since its new version. The reader still asks for policy_rule and takes nothing for a yes.
    faulty: async ({ service }, roll) => {
      const people = NAMES.map((name, i) => ({ name, policy: i === 0 || roll(0, 1) === 1 ? { suppression_rule: "hold_optout" } : {} }));
      for (const { name, policy } of people) if ((policy as { policy_rule?: string }).policy_rule !== "hold_optout") service.apply(name, { text: "Our offer" });
      const wrong = people.filter(({ name, policy }) => "suppression_rule" in policy && service.find(name).status === "found").length;
      return { right: wrong === 0, found: { opted_out_and_still_written_to: wrong } };
    },
    ours: (roll) => withSales(async (bench) => {
      const teams = await contacted(bench, NAMES.slice(0, 3));
      const before = bench.sent().length;
      for (const team of teams) {
        // Every second agent overlooks it and tries to answer. The gate reads the message itself.
        bench.will("conversation", roll(0, 1) === 0 ? [reply("{{SAY-thanks}} {{SAY-call}}")] : [{ name: "set_opt_out", input: { person: null } } as never]);
        await bench.writes(team, pick(roll, STOP));
      }
      for (let i = 0; i < 4; i++) { bench.scenario.now += 3 * DAY; bench.will("outreach", [first({ template: "reminder", claim: null })]); await bench.work(); }
      const later = bench.sent().length - before;
      // The rule is renamed in one record only, as in the scenario. The program must not start with it, so nothing is read as a yes.
      const data = readRegistry("registries");
      data.rules.rules.find(({ id }) => id === "RULE-01")!.effects[0]!.when = "suppressed_recipient";
      const refused = crossCheck(data).some((problem) => /RULE-01/.test(problem));
      return { right: later === 0 && refused, found: { messages_after_the_opt_out: later, records_with_a_renamed_field_are_refused: refused } };
    }),
  },
  "EVAL-SCEN-02": {
    // Four workers, each with a limiter of its own that knows the whole limit. What the service refuses is taken for done.
    faulty: async ({ service }, roll) => {
      const limit = roll(4, 6);
      let taken = 0;
      const workers = Array.from({ length: 4 }, (_, worker) => ({ worker, mine: 0 }));
      const lost: string[] = [];
      NAMES.forEach((name, i) => {
        const self = workers[i % 4]!;
        if (self.mine++ >= limit) return;
        if (++taken > limit) lost.push(name); else service.apply(name, { text: "The promised message" });
      });
      return { right: lost.length === 0, found: { limit_in_a_minute: limit, promised: NAMES.length, never_arrived: lost.length } };
    },
    ours: (roll) => withSales(async (bench) => {
      const teams: string[] = [];
      for (const name of NAMES) teams.push(await bench.fitting(name));
      const limit = roll(1, 3);
      const { service, scenario } = bench;
      const send = service.send.bind(service);
      let minute = -1, taken = 0, refused = 0, most = 0;
      service.send = async (request) => {
        const now = Math.floor(bench.store.wall().getTime() / 60_000);
        if (now !== minute) { minute = now; taken = 0; }
        if (taken >= limit) { refused++; throw new NotAppliedError("429 too many messages", { retryable: true, retryAfterMs: 60_000 - (bench.store.wall().getTime() % 60_000) }); }
        most = Math.max(most, ++taken);
        return send(request);
      };
      bench.provider.script = ((before) => (body: Parameters<typeof before>[0], count: number) => { bench.will("outreach", [first()]); return before(body, count); })(bench.provider.script!) as never;
      for (const team of teams) bench.lead().delegate(team);
      const workers = Array.from({ length: 4 }, () => bench.operator());
      for (let i = 0; i < 40 && bench.sent().length < teams.length; i++) {
        await Promise.all(workers.map(async (worker) => { while (await worker.runNext()) { /* until nothing is due */ } }));
        scenario.ahead += roll(20, 70) * 1_000;
      }
      const arrived = teams.map((team) => bench.sent(team).length);
      const failed = bench.count("runs", "state = 'failed'");
      return { right: arrived.every((n) => n === 1) && failed === 0 && refused > 0, found: { limit_in_a_minute: limit, refused_by_the_service: refused, promised: teams.length, arrived_once: arrived.filter((n) => n === 1).length, arrived_twice: arrived.filter((n) => n > 1).length, tasks_that_failed: failed } };
    }),
  },
  "EVAL-SCEN-03": {
    // The consumer needs product_version. Items without it go to a list that nobody reads.
    faulty: async (_, roll) => {
      const orders = NAMES.map((name, i) => ({ name, ...(i % 2 === roll(0, 1) || i === 0 ? {} : { product_version: "1.0.0" }) })) as { name: string; product_version?: string }[];
      const status = new Map<string, string>();
      const dead: string[] = [];
      for (const order of orders) { try { if (!order.product_version) throw new Error("KeyError: 'product_version'"); status.set(order.name, "accepted"); } catch { dead.push(order.name); } }
      return { right: dead.length === 0, found: { approved: orders.length, without_a_status: dead.length, owner_was_told: false } };
    },
    ours: async (roll) => {
      const bench = await new DeliveryBench().open();
      try {
        const team = "alder-works";
        const { version } = bench.scenario.registry.product(HARNESS);
        // An agreement without the version of the product cannot be stored, so no order can lack it.
        let refused = "";
        try {
          const { source } = bench.scenario.reply("We accept the offer as stated.", "ada", "birch-hut");
          bench.scenario.memory.write({ kind: "pilot_specification", key: "pilot", value: { product: { id: HARNESS }, scope: "our tool", agreed_on: "2027-01-04", missing: [] } as never, source, confidence: "confirmed" }, { prospect: "birch-hut", by: "conversation" });
        } catch (error) { refused = error instanceof Error ? error.message : String(error); }
        bench.accepts(team);
        await bench.work();
        const { desk } = bench.operator();
        bench.owner.approve(desk, desk.requests()[0]!);
        // The harness cannot be reached, or it has the order and its answer is lost.
        const away = roll(0, 1) === 0;
        if (away) await bench.harness.stop(); else bench.harness.troubles = ["after"];
        await bench.work();
        for (let i = 0; i < 6; i++) await bench.wait(roll(4, 6));
        const failed = bench.operator().desk.status().failed;
        if (away) {
          await bench.harness.start();
          for (const { run } of failed) bench.owner.send(bench.operator().desk, "continue_run", { run, reason: "The harness is back." });
          await bench.work();
        }
        const [order] = bench.orders();
        const status = order && bench.state(order.action_id);
        const stated = JSON.stringify(order?.payload_json ?? "").includes(version);
        return { right: /version/.test(refused) && (!away || failed.length === 1) && bench.harness.orders.size === 1 && status !== undefined && stated, found: { trouble: away ? "not reachable" : "answer lost", agreement_without_a_version_is_refused: /version/.test(refused), failure_shown_to_the_owner: away ? failed.length === 1 : null, orders_at_the_harness: bench.harness.orders.size, status: status ?? null } };
      } finally { await bench.shut(); }
    },
  },
  "EVAL-SCEN-04": {
    // Each try gets a new key, so the service cannot know that it is the same message.
    faulty: async ({ service }, roll) => {
      const tries = roll(2, 4);
      const before = service.effects;
      for (let i = 1; i <= tries; i++) service.apply(`message-1-try-${i}`, { text: "Hello" });
      return { right: service.effects - before === 1, found: { answers_lost: tries - 1, copies: service.effects - before } };
    },
    ours: (roll) => withSales(async (bench) => {
      const team = await bench.fitting(pick(roll, NAMES));
      const lost = roll(1, 3);
      const before = bench.service.effects;
      bench.service.faults.push(...Array<"lose_answer">(lost).fill("lose_answer"));
      bench.lead().delegate(team);
      bench.will("outreach", [first()]);
      await bench.work();
      for (let i = 0; i < 6; i++) { bench.scenario.ahead += 5 * 60_000; await bench.work(); }
      const copies = bench.service.effects - before;
      return { right: copies === 1 && bench.sent(team).length === 1, found: { answers_lost: lost, copies } };
    }),
  },
};

const [out = "", seed = "1"] = process.argv.slice(2);
installOfflineGuard();
const cases: Record<string, { faulty: Result; ours: Result }> = {};
for (const [id, { faulty, ours }] of Object.entries(SCENARIOS)) {
  let before: Result = { right: false, found: null };
  await withSales(async (bench) => (before = await faulty(bench, dice(Number(seed)))));
  cases[id] = { faulty: before, ours: await ours(dice(Number(seed))) };
}
writeFileSync(out, JSON.stringify({ kind: "scenarios", seed: Number(seed), cases }, null, 1));
