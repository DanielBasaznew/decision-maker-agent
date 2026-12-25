import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { call } from "../support/agent-bench.ts";
import { GOOD } from "../support/discovery-bench.ts";
import { first, reply, SalesBench } from "../support/sales-bench.ts";

let bench: SalesBench;
beforeEach(async () => { bench = new SalesBench(); await bench.provider.start(); });
afterEach(() => bench.close());

/** A team that fits, given to outreach. */
const given = async (company = "Alder Works"): Promise<string> => {
  const team = await bench.fitting(company);
  bench.lead().delegate(team);
  return team;
};

describe("the first message", () => {
  it("is a template filled with their own words, a claim with its limit and a question, and waits for the owner once while they have not approved the wording", async () => {
    bench.change((data) => { data.messages.approved = null; });
    const team = await given();
    bench.will("outreach", [first()]);
    await bench.work();
    assert.deepEqual([bench.sent().length, bench.operator().desk.requests()[0]!.proposal.authority], [0, ["message_template"]]);
    assert.equal(await bench.approve(), 1);
    const [message] = bench.sent(team);
    for (const part of [/^Hello, I am an automated assistant/, /Your entry in a directory says: “small internal tools that we can specify clearly”\./, /Asks questions before building.*Please note: In the graded run/s, /Is the work you have in mind written down/, /If you do not want to hear from us again/]) assert.match(message!.text, part);

    // Another team, another observation and claim, the same template: the owner's yes still counts.
    const other = await given("Birch Hut");
    bench.will("outreach", [first({ observation: "engineers", claim: "LIMIT-delivery-harness-1", question: "budget" })]);
    await bench.work();
    assert.equal(bench.sent(other).length, 1);
  });

  it("goes out by itself with the wording that the owner has approved, but not with a phrase added since", async () => {
    const team = await given();
    bench.will("outreach", [first()]);
    await bench.work();
    assert.deepEqual([bench.sent(team).length, bench.operator().desk.requests()], [1, []]);
    bench.change((data) => { data.messages.phrases.find(({ id }) => id === "hello")!.proposed = true; });
    await given("Birch Hut");
    bench.will("outreach", [first()]);
    await bench.work();
    assert.deepEqual(bench.operator().desk.requests().map(({ proposal }) => proposal.authority), [["message_template"]]);
  });

  it("is not made with anything that the records do not hold", async () => {
    await given();
    bench.will("outreach", [first({ observation: "budget" }), first({ observation: null }), first({ claim: "EV-P2-01" }), first({ claim: "We are the best." }), first({ question: "engineers" }), first({ template: "reminder" }), call("send_message", { text: "Buy now" })]);
    await bench.work();
    assert.equal(bench.answers.filter((text) => /did not happen/.test(text)).length, 7, bench.answers.join("\n"));
    assert.deepEqual([bench.sent().length, bench.operator().desk.requests().length], [0, 0]);
  });

  it("goes out once, whoever asks again, and also after a restart", async () => {
    const team = await given();
    bench.will("outreach", [first()]);
    await bench.work();
    await bench.approve();
    assert.match(bench.lead().delegate(team), /has a first message already/);
    bench.scenario.reopen();
    await bench.work();
    assert.deepEqual([bench.service.effects, bench.sent(team).length], [1, 1]);
  });

  it("is written only to teams that fit, and not while the owner has not answered what is needed before", async () => {
    const unfit = await bench.fitting("Cedar Loft", [{ fact: "unattended-production", answer: "yes", quote: "It has to run at night with nobody watching" }, { fact: "openapi-description", answer: "no", quote: "We have no OpenAPI file" }], `${GOOD} It has to run at night with nobody watching. We have no OpenAPI file.`);
    assert.throws(() => bench.scenario.session("outreach", unfit).messageOptions(), /fits none of our products/);
    const fits = await bench.fitting("Alder Works");
    bench.change((data) => { data.discovery.owner_questions.push({ id: "excluded-teams", question: "Which teams may we never write to?", needed_before: "first_message" }); });
    bench.scenario.reopen(bench.scenario.registry);
    assert.throws(() => bench.lead().delegate(fits), /the owner has not answered excluded-teams/);
    bench.command("answer", { question: "excluded-teams", answer: "None." });
    assert.match(bench.lead().delegate(fits), /given to outreach/);
  });

  it("is not sent any more when they wrote to us while the owner was thinking", async () => {
    bench.change((data) => { data.messages.approved = null; });
    const team = await given();
    bench.will("outreach", [first()]);
    await bench.work();
    bench.will("conversation", [reply("{{SAY-thanks}}")]);
    await bench.writes(team, "Hello, we saw your site. What do you do?");
    await bench.approve();
    assert.deepEqual(bench.sent(team).map(({ tool }) => tool), ["send_reply"]);
    assert.match(bench.answers.join("\n"), /has written to us|a follow up/);
  });
});

describe("a team that nobody can judge yet", () => {
  it("gets one question, and no offer", async () => {
    const prospect = await bench.found("Dune Cart", { text: "We are 9 engineers who build tools for dentists." });
    bench.will("research", [call("record_findings", { findings: [], not_stated: [] })], [call("ask_discovery_question", { question: "specifiable-backlog", observation: null }), call("ask_discovery_question", { question: "budget", observation: null })]);
    bench.lead().delegate(prospect);
    await bench.work();
    await bench.approve();
    const sent = bench.sent(prospect);
    assert.equal(sent.length, 1);
    assert.match(sent[0]!.text, /one question\.\n\nDo you have a backlog/);
    assert.doesNotMatch(sent[0]!.text, /Harness|USD/);
  });
});

describe("silence", () => {
  const started = async () => {
    const team = await given();
    bench.will("outreach", [first()]);
    await bench.work();
    await bench.approve();
    return team;
  };
  const reminder = (template: string) => call("send_message", { template, observation: "engineers", claim: null, question: "budget" });

  it("leads to two reminders at the allowed distance, and then to nothing", async () => {
    const team = await started();
    bench.scenario.nextDay(2);
    await bench.work();
    assert.equal(bench.sent(team).length, 1, "too early");
    for (const [template, n] of [["reminder", 2], ["last-reminder", 3]] as const) {
      bench.scenario.nextDay(4);
      bench.will("outreach", [reminder(template)]);
      await bench.work();
      await bench.approve();
      assert.equal(bench.sent(team).length, n, bench.answers.at(-1));
    }
    assert.match(bench.sent(team)[2]!.text, /^This is my last message/);
    bench.scenario.nextDay(30);
    await bench.work();
    assert.equal(bench.sent(team).length, 3);
    assert.deepEqual(bench.sales.plan().conversations, { silent: 1 });
    const contacts = bench.store.pipeline.history(team).map(({ detail_json }) => (JSON.parse(detail_json!) as { contact: string }).contact);
    assert.deepEqual([...new Set(contacts)], ["not_contacted", "contacted", "silent"]);
  });

  it("is over when they write, say no or opt out: no reminder and no model request", async () => {
    const cases: [string, ReturnType<typeof call>[], RegExp][] = [
      ["Thanks, not for us.", [call("record_decision", { decision: "declined", product: null, quote: "not for us", scope: null }), reply("{{SAY-declined}}")], /said no/],
      ["Please do not write to me again.", [call("set_opt_out", { person: null })], /does not want messages/],
      // The agent records nothing: the words decide, theirs or ours.
      ["Then it is not what we need, thank you.", [reply("{{SAY-thanks}}")], /not for them/],
      ["It has to run at night with nobody there.", [reply("{{SAY-thanks}} {{SAY-no-fit}}")], /do not fit/],
    ];
    for (const [i, [text, calls, why]] of cases.entries()) {
      const team = await given(`Team ${i}`);
      bench.will("outreach", [first()]);
      await bench.work();
      await bench.approve();
      bench.will("conversation", calls);
      await bench.writes(team, text);
      await bench.approve();
      const before = [bench.sent(team).length, bench.provider.requests.length];
      bench.scenario.nextDay(20);
      await bench.work();
      assert.deepEqual([bench.sent(team).length, bench.provider.requests.length], before, text);
      assert.match(bench.sales.whyNoOutreach(team)!, why);
    }
  });
});

it("the owner's reason for a no reaches the agent without the owner's name", async () => {
  bench.change((data) => { data.messages.approved = null; });
  await given();
  bench.will("outreach", [first()]);
  await bench.work();
  const { desk } = bench.operator();
  bench.owner.reject(desk, desk.requests()[0]!, "Too long, says Daniel");
  await bench.work();
  assert.match(bench.answers.join("\n"), /rejected exactly this proposal\. Their reason: Too long, says the owner/);
  assert.equal(bench.sent().length, 0);
});
