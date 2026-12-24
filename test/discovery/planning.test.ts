import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { assembleContext } from "../../src/context/assemble.ts";
import { call, finish, lastResults, offered, say, turnOf } from "../support/agent-bench.ts";
import { AUDIT, DiscoveryBench, GOOD, HARNESS, listing } from "../support/discovery-bench.ts";

let bench: DiscoveryBench;
beforeEach(async () => { bench = new DiscoveryBench(); await bench.provider.start(); });
afterEach(() => bench.close());

const API = "We plan an integration and keep an OpenAPI specification.";
const plan = () => bench.discovery.plan();
const shortlist = () => plan().shortlist.map(({ prospect }) => prospect);
const tasks = () => bench.count("inbound_events", "kind = 'research_task'");
/** Two questions more than the approved strategy has, so that asking several can be tested. */
const moreQuestions = () => {
  bench.change((data) => { data.discovery.owner_questions.unshift(...["excluded-teams", "first-choice"].map((id) => ({ id, question: `What about ${id}?`, needed_before: "first_message" as const }))); });
  bench.scenario.reopen(bench.scenario.registry);
};
const order = (product: string) => bench.scenario.act("pilot_order", { product }, "larch-labs", bench.service.name).action;

describe("which team comes first", () => {
  it("follows the goal: the product that still lacks pilots and qualified teams, then the stronger signals", async () => {
    await bench.found("Bland Works", { text: "We make things." });
    await bench.found("Api House", { text: API });
    await bench.found("Tool Shed", { text: GOOD });
    assert.deepEqual(plan().products.map(({ product, pilots_still_needed, free_places, qualified_teams_wanted }) => [product, pilots_still_needed, free_places, qualified_teams_wanted]), [[HARNESS, 1, 1, 3], [AUDIT, 1, 1, 3]]);
    assert.deepEqual(shortlist(), ["tool-shed", "api-house", "bland-works"]);

    // The first pilot is ordered: its product needs no more, and its only place is taken.
    order(HARNESS);
    assert.deepEqual(plan().products.map(({ product, pilots_still_needed, free_places }) => [product, pilots_still_needed, free_places]), [[AUDIT, 1, 1], [HARNESS, 0, 0]]);
    assert.deepEqual(shortlist(), ["api-house", "tool-shed", "bland-works"]);
    assert.equal(plan().goal.pilots_ordered, 1);
  });

  it("turns to the other product when one has as many qualified teams as it needs", async () => {
    for (const name of ["Ash One", "Ash Two", "Ash Three"]) await bench.researched(name);
    assert.deepEqual(plan().products.map(({ product, qualified_teams }) => [product, qualified_teams]), [[AUDIT, 0], [HARNESS, 3]]);
  });

  it("changes with the owner's goal, without code", async () => {
    await bench.found("Api House", { text: API });
    await bench.found("Tool Shed", { text: GOOD });
    bench.change((data) => { data.owner.goal.target_mix = [{ product: AUDIT, minimum_pilots: 2 }]; });
    bench.scenario.reopen(bench.scenario.registry);
    assert.deepEqual(shortlist(), ["api-house", "tool-shed"]);
  });

  it("puts a team that has answered before a new one, and leaves out those with nothing to read", async () => {
    await bench.found("Fennel Pike", { text: "We make things." });
    bench.lead().delegateResearch("fennel-pike");
    await bench.work();
    await bench.found("Tool Shed");
    assert.deepEqual(shortlist(), ["tool-shed"]);
    bench.scenario.reply("We are 12 engineers.", "ada", "fennel-pike");
    assert.deepEqual(plan().shortlist[0], { prospect: "fennel-pike", why: "there is a new text since it was insufficient" });
  });

  it("does not take a word inside another word for a signal", async () => {
    await bench.found("Rapid Rivers", { text: "Rapid and capital-intensive." });
    assert.match(plan().shortlist[0]!.why, /nothing in its text points to a product/);
  });
});

describe("giving work away", () => {
  it("the same work is given once, whoever asks and however often, also after a restart", async () => {
    await bench.found("Fennel Pike");
    assert.match(bench.lead().delegateResearch("fennel-pike"), /is given to research/);
    assert.match(bench.lead().delegateResearch("fennel-pike"), /already given .* that is open\. Nothing new/);
    bench.scenario.reopen();
    assert.match(bench.lead().delegateResearch("fennel-pike"), /Nothing new/);
    assert.equal(tasks(), 1);
    await bench.work();
    assert.match(bench.lead().delegateResearch("fennel-pike"), /that is done/);
    bench.scenario.reply("One more thing: we are 12.", "ada", "fennel-pike");
    assert.match(bench.lead().delegateResearch("fennel-pike"), /is given to research/);
    assert.equal(tasks(), 2);
  });

  it("stops at the owner's limit, and only takes teams of the shortlist", async () => {
    bench.change((data) => { Object.assign(data.discovery.limits, { open_research_tasks: 2, shortlist: 3 }); });
    bench.scenario.reopen(bench.scenario.registry);
    for (const name of ["Ash One", "Ash Two", "Ash Three", "Ash Four"]) await bench.found(name);
    assert.deepEqual([shortlist().length, plan().not_on_the_shortlist_yet], [3, 1]);
    const late = ["ash-one", "ash-two", "ash-three", "ash-four"].find((id) => !shortlist().includes(id))!;
    assert.throws(() => bench.lead().delegateResearch(late), /not on the shortlist now/);
    assert.throws(() => bench.lead().delegateResearch("nobody"), /there is no team nobody/);
    const [first, second] = shortlist();
    bench.lead().delegateResearch(first!);
    bench.lead().delegateResearch(second!);
    assert.throws(() => bench.lead().delegateResearch(shortlist()[0]!), /2 research tasks are open, which is the limit/);
    assert.equal(tasks(), 2);
  });

  it("the lead plans with IDs and counts, and never with what a team wrote", async () => {
    await bench.researched("Fennel Pike");
    assert.doesNotMatch(JSON.stringify([bench.lead().discoveryPlan(), bench.lead().pipelineSummary()]) + assembleContext(bench.lead(), { instruction: "Plan." }).text, /12 engineers|backlog holds/);
    assert.equal(bench.lead().pipelineSummary().stages.qualified, 1);
    assert.throws(() => bench.scenario.session("lead", "fennel-pike").discoveryPlan(), /only the lead sees all teams, in a task about the business/);
  });
});

describe("lead and research together", () => {
  it("new listings wake the lead once a day, its delegations run, and nothing leaves the house", async () => {
    let result = "";
    bench.provider.script = (body) => {
      if (offered(body).includes("delegate_task")) {
        if (turnOf(body) === 1) return say(call("read_pipeline"));
        if (turnOf(body) === 2) return say(...["tool-shed", "tool-shed", "api-house", "not-there"].map((prospect) => call("delegate_task", { prospect })));
        result = lastResults(body).join("\n");
        return say(finish(["delegate_task"], "Two teams are being researched."));
      }
      return say(turnOf(body) === 1 ? call("record_findings", { findings: [], not_stated: [] }) : finish(["record_findings"]));
    };
    bench.receive(listing("Tool Shed"));
    bench.receive(listing("Api House", { text: API }));
    await bench.work();
    assert.match(result, /tool-shed is given to research[^]*Nothing new was started[^]*api-house is given to research[^]*there is no team not-there/);
    assert.deepEqual([tasks(), bench.count("inbound_events", "event_id LIKE 'new_prospect:%'")], [2, 1]);
    assert.deepEqual(["tool-shed", "api-house"].map((id) => bench.view(id).research), ["done", "done"]);
    assert.deepEqual([bench.count("action_ledger"), bench.service.calls], [0, 0], "no message and no order");
    assert.deepEqual(bench.operator().desk.notices().map(({ detail }) => detail["tool"]), ["delegate_task", "delegate_task", "delegate_task"], "the owner is told what was given away");
  });

  it("a stop of the owner holds new listings and research, and reading still works", async () => {
    bench.receive(listing("Tool Shed"));
    bench.command("stop", { reason: "wait" });
    await bench.work();
    assert.deepEqual([bench.discovery.originals("tool-shed").length, bench.operator().desk.pipeline().plan.goal.teams_found], [0, 1]);
    assert.equal(bench.count("runs", "state = 'queued'"), 1);
  });
});

describe("what only the owner knows", () => {
  const ask = (questions: string[]) => { bench.provider.script = (body) => (turnOf(body) === 1 ? say(call("ask_owner", { questions })) : say(finish())); };
  const states = () => Object.fromEntries(bench.discovery.ownerQuestions().map(({ id, state }) => [id, state]));

  it("is asked in the words of the registry, once, and the answer reaches the lead", async () => {
    moreQuestions();
    ask(["excluded-teams", "first-choice"]);
    const asking = bench.assign("lead");
    await bench.work();
    const [sent] = bench.store.db.all<{ payload_json: string; state: string }>("SELECT payload_json, state FROM action_ledger");
    assert.equal(sent!.state, "succeeded");
    assert.deepEqual(JSON.parse(sent!.payload_json), Object.fromEntries(bench.scenario.registry.discovery.owner_questions.slice(0, 2).map(({ id, question }) => [id, question])));
    assert.deepEqual(states(), { "excluded-teams": "asked", "first-choice": "asked", "unwritten-limits": "open" });
    assert.equal(bench.discovery.ownerQuestions(asking)[0]!.state, "open", "a run that continues after a crash may finish its own question");

    for (const [questions, why] of [[["excluded-teams"], /is asked already/], [["your-password"], /there is no question your-password/]] as const) {
      let told = "";
      bench.provider.script = (body) => { if (turnOf(body) === 1) return say(call("ask_owner", { questions })); told = lastResults(body).join(); return say(finish()); };
      bench.assign("lead");
      await bench.work();
      assert.match(told, why);
    }
    assert.equal(bench.count("action_ledger"), 1);

    assert.equal(bench.command("answer", { question: "excluded-teams", answer: "No schools." }).result, "done");
    assert.equal(bench.command("answer", { question: "excluded-teams", answer: "No schools and no hospitals." }).result, "done");
    assert.equal(states()["excluded-teams"], "answered");
    const { text } = assembleContext(bench.lead(), { instruction: "Plan." });
    assert.match(text, /The owner answered: No schools and no hospitals\./);
    assert.doesNotMatch(text, /No schools\./);
    assert.equal(bench.count("inbound_events", "event_id LIKE 'owner_decision:%'"), 0, "the lead is woken when the work is done");
    await bench.work();
    assert.equal(bench.count("inbound_events", "event_id LIKE 'owner_decision:%'"), 2);
  });

  it("an answer to a question nobody has, or one that states a price, is refused and leaves nothing", () => {
    moreQuestions();
    assert.match(bench.command("answer", { question: "other", answer: "x" }).note, /there is no question other/);
    assert.match(bench.command("answer", { question: "first-choice", answer: "Offer it for $100." }).note, /cannot state an amount/);
    assert.deepEqual([bench.count("inbound_events"), bench.count("memory_entries")], [0, 0]);
  });
});
