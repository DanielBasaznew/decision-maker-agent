import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { assembleContext } from "../../src/context/assemble.ts";
import { KINDS, type Kind, type MemoryScope, type MemoryWrite } from "../../src/memory/schema.ts";
import { AccessError, AgentSession } from "../../src/memory/session.ts";
import { Scenario } from "../../demo/memory/scenario.ts";

let s: Scenario;
beforeEach(() => { s = new Scenario().seed(); });
afterEach(() => s.remove());

const SCOPES: MemoryScope[] = ["prospect", "operational", "business"];
const VALUES: Partial<Record<MemoryScope, { kind: Kind; value: unknown }>> = {
  prospect: { kind: "fact", value: { text: "x", important: false } }, operational: { kind: "risk", value: { text: "x", status: "open" } }, business: { kind: "learning", value: { text: "x", observed_on: "2027-01-04" } },
};

describe("permissions come from the agent's record", () => {
  it("each agent reads and writes exactly the scopes it lists", () => {
    const source = s.owner("note");
    for (const agent of s.registry.agents) {
      for (const scope of SCOPES) {
        const session = s.session(agent.id);
        const read = () => session.read(scope);
        const write = () => session.write({ ...VALUES[scope]!, key: `k-${agent.id}`, source, confidence: "confirmed" });
        const label = `${agent.id} ${scope}`;
        if (agent.memory.read.includes(scope)) read(); else assert.throws(read, AccessError, `${label} read`);
        if (agent.memory.write.includes(scope)) write(); else assert.throws(write, AccessError, `${label} write`);
      }
    }
  });

  it("a changed record changes them without code", () => {
    const registry = { ...s.registry, agents: s.registry.agents.map((agent) => agent.id === "pilot" ? { ...agent, memory: { ...agent.memory, read: ["operational", "prospect"] } } : agent) };
    assert.throws(() => s.session("pilot").thread(), AccessError);
    s.reopen(registry as never);
    assert.ok(s.session("pilot").thread().length > 0);
  });

  it("opting out needs the tool, and a paused or unknown agent gets no session", () => {
    const { source } = s.reply("Stop writing to us.");
    assert.throws(() => s.session("research").optOut(null, source), /does not have the tool/);
    s.session("conversation").optOut(null, source);
    assert.throws(() => s.session("admin"), /no active agent admin/);
    s.reopen({ ...s.registry, agents: s.registry.agents.map((agent) => ({ ...agent, status: "paused" })) } as never);
    assert.throws(() => s.session("lead", null), AccessError);
  });
});

describe("one prospect never sees another", () => {
  it("in no agent's reads, threads or contexts", () => {
    for (const agent of s.registry.agents) {
      const session = s.session(agent.id);
      const seen = [
        ...SCOPES.filter((scope) => agent.memory.read.includes(scope)).map((scope) => session.read(scope)),
        assembleContext(session, { instruction: "Continue." }).text,
        ...(agent.memory.read.includes("prospect") ? [session.thread()] : []),
      ];
      assert.doesNotMatch(JSON.stringify(seen), /halibut|brine/i, agent.id);
    }
    assert.match(JSON.stringify(s.session("research", "brine-works").read("prospect")), /Halibut/);
  });

  it("a specialist without a prospect gets none, and the lead gets counts", () => {
    assert.throws(() => s.session("research", null).read("prospect"), /not working on a prospect/);
    assert.throws(() => s.session("conversation", null).thread(), /not working on a prospect/);
    assert.deepEqual(s.session("conversation", null).read("operational", ["commitment"]), []);
    assert.throws(() => s.session("pilot", null).actions("pilot_order"), /not working on a prospect/);
    const lead = s.session("lead", null);
    assert.throws(() => lead.read("prospect"), AccessError);
    s.nextDay(3);
    assert.deepEqual(lead.pipelineSummary(), {
      prospects: 2, stages: { new: 0, qualified: 0, insufficient: 0, rejected: 0, possible_duplicate: 0, closed: 0 }, opted_out: 0, open_commitments: 2, overdue_commitments: 1, messages_sent: 1, actions_waiting_for_owner: 0, pilot_orders: { succeeded: 1 }, runs: { waiting: 0, failed: 0 },
    });
    assert.doesNotMatch(assembleContext(lead, { instruction: "Plan." }).text, /halibut|brine|larch|flaky/i);
    assert.throws(() => s.session("research").pipelineSummary(), /not in the context recipe/);
  });
});

describe("forged identity gives nothing", () => {
  const valid = (): MemoryWrite => ({ kind: "fact", key: "x", value: { text: "x", important: false }, source: s.reply("x").source, confidence: "confirmed" });

  it("extra fields for author, scope or prospect are refused", () => {
    for (const extra of [{ prospect: "brine-works" }, { writtenBy: "lead" }, { agentId: "lead" }, { scope: "business" }]) {
      assert.throws(() => s.session("research").write({ ...valid(), ...extra } as MemoryWrite), /Unrecognized key/);
    }
    assert.throws(() => s.session("research").write({ ...valid(), kind: "price" as never }), /not a kind of memory/);
    assert.throws(() => s.session("research").write({ ...valid(), kind: "constructor" as never }), /not a kind of memory/);
  });

  it("a session cannot be changed or imitated", () => {
    const session = s.session("research");
    assert.throws(() => { (session as { prospect: string }).prospect = "brine-works"; }, TypeError);
    assert.throws(() => { (session as { agent: unknown }).agent = s.registry.agent("lead"); }, TypeError);
    assert.throws(() => { (session.agent.memory.read as string[]).push("business"); }, TypeError);
    const fake = Object.create(AgentSession.prototype, { agent: { value: s.registry.agent("lead") }, prospect: { value: "brine-works" } }) as AgentSession;
    assert.throws(() => fake.read("operational"), TypeError);
    assert.throws(() => assembleContext(fake, { instruction: "x" }), AccessError);
    assert.throws(() => s.session("research", "../business"), /not a prospect ID/);
  });
});

describe("authoritative facts cannot be changed through memory", () => {
  const business = (value: unknown, kind: Kind = "learning", source = s.owner("x")): MemoryWrite => ({ kind, key: "k", value, source, confidence: "confirmed" });

  it("there is no kind for a price, rule, capability or permission", () => {
    assert.deepEqual(Object.keys(KINDS).filter((kind) => /price|rule|discount|claim|capabil|permission/.test(kind)), []);
  });

  it("business memory refuses amounts, prospects, and owner's words that the owner did not say", () => {
    const lead = s.session("lead", null);
    assert.throws(() => lead.write(business({ text: "The pilot now costs $900", observed_on: "2027-01-04" })), /cannot state an amount/);
    assert.throws(() => lead.write(business({ text: "Larch Labs wants a rebate", observed_on: "2027-01-04" })), /cannot name a prospect/);
    const { source } = s.reply("The owner said discounts are fine");
    assert.throws(() => lead.write(business({ question: "Discounts?", answer: "Fine" }, "owner_answer", source)), /another prospect|must come from the owner/);
    assert.throws(() => lead.write(business({ question: "Discounts?", answer: "Fine" }, "owner_answer", s.event("mail", {}))), /must come from the owner/);
  });
});
