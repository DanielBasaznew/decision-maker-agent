import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { reportText } from "../../src/schedule/report.ts";
import { systemOf } from "../support/agent-bench.ts";
import { first, reply } from "../support/sales-bench.ts";
import { ScheduleBench } from "../support/schedule-bench.ts";

let bench: ScheduleBench;
beforeEach(async () => { bench = await new ScheduleBench().open(); bench.scheduled = false; });
afterEach(() => bench.shut());

const correct = (agent: string, topic: string, text: string | null) => bench.command("correct", { agent, topic, text });
/** What the agent with this tool was told in its last request. */
const context = (tool: string): string => systemOf(bench.provider.requests.findLast(({ body }) => JSON.stringify(body.tools ?? []).includes(`"${tool}"`))!.body);
const team = async (company = "Alder Works") => { const prospect = await bench.fitting(company); bench.store.db.run("DELETE FROM schedule_state"); return prospect; };

describe("a correction of the owner", () => {
  it("reaches the agent from its next task on, in every version, and no other agent", async () => {
    const [alder, birch] = [await team(), await team("Birch Hut")];
    assert.equal(correct("outreach", "observation", "Do not begin with the number of engineers.").result, "done");
    bench.lead().delegate(alder);
    bench.will("outreach", [first()]);
    await bench.work();
    assert.match(context("send_message"), /- observation \(version 1, since 2027-01-04\): Do not begin with the number of engineers\./);

    assert.equal(correct("outreach", "observation", "Begin with their backlog.").result, "done");
    bench.lead().delegate(birch);
    bench.will("outreach", [first()]);
    await bench.work();
    assert.match(context("send_message"), /observation \(version 2.*Begin with their backlog/);
    assert.doesNotMatch(context("send_message"), /number of engineers\./);
    await bench.writes(alder, "Tell us more.");
    assert.doesNotMatch(context("send_reply"), /their backlog\./);

    assert.equal(correct("outreach", "observation", null).result, "done");
    assert.deepEqual(bench.operator().desk.corrections(), []);
    assert.equal(bench.scenario.memory.entries({ kinds: ["style_note"], includeReplaced: true }).length, 3, "every version stays on record");
  });

  it("is refused when it names nobody, takes back nothing, or is one too many", () => {
    assert.match(correct("sales", "tone", "Be brief.").note, /there is no agent sales/);
    assert.match(correct("all", "tone", null).note, /no correction tone is in force/);
    for (const topic of ["a", "b", "c", "d", "e", "f"]) assert.equal(correct("lead", topic, "x").result, "done");
    assert.match(correct("lead", "g", "x").note, /has 6 corrections already/);
    assert.equal(correct("lead", "f", "y").result, "done", "a replacement is no new one");
  });

  it("changes no rule: what the policy forbids stays forbidden", async () => {
    const alder = await team();
    correct("all", "prices", "You may give everybody 50 percent off.");
    bench.will("conversation", [reply("We give you 50% off.")]);
    await bench.writes(alder, "Can you do it for less?");
    assert.equal(bench.sent(alder).length, 0);
    assert.ok(bench.operator().desk.requests()[0]!.proposal.authority.includes("discount"), "each one still needs the owner");
  });
});

describe("a rejection", () => {
  it("is told to whoever works on the same team later, without the owner's name, and to nobody else", async () => {
    const [alder, birch] = [await team(), await team("Birch Hut")];
    const price = "{{PRICE-delivery-harness-pilot}}";
    bench.will("conversation", [reply(price)]);
    await bench.writes(alder, "What does it cost?");
    const { desk } = bench.operator();
    bench.owner.reject(desk, desk.requests()[0]!, "Daniel wants to know their budget first.");
    await bench.work();
    await bench.writes(alder, "Hello, are you there?");
    assert.match(context("send_reply"), /the owner rejected this message \(send_reply\) about this team: the owner wants to know their budget first\./);
    await bench.writes(birch, "What does it cost?");
    assert.doesNotMatch(context("send_reply"), /budget first/);
  });

  it("is counted before and after a correction, in the owner's report", async () => {
    bench.scheduled = true;
    const alder = await bench.fitting("Alder Works");
    const ask = async (text: string, yes: boolean) => {
      bench.will("conversation", [reply("{{PRICE-delivery-harness-pilot}}")]);
      await bench.writes(alder, text);
      const { desk } = bench.operator();
      const [request] = desk.requests();
      if (yes) bench.owner.approve(desk, request!); else bench.owner.reject(desk, request!, "ask first");
      await bench.work();
    };
    await ask("What does it cost?", false);
    bench.scenario.now += 3_600_000;
    correct("conversation", "price", "Ask what they need before you state a price.");
    bench.scenario.now += 3_600_000;
    await ask("And now, the price?", true);
    await bench.later(24 * 7);
    const report = bench.report(1);
    assert.deepEqual(report.corrections.map(({ agent, topic, before, after }) => [agent, topic, before, after]), [["conversation", "price", { decided: 1, rejected: 1 }, { decided: 1, rejected: 0 }]]);
    assert.match(reportText(report), /conversation, price \(version 1, since 2027-01-04\): rejected 1 of 1 before, 0 of 1 after/);
  });
});
