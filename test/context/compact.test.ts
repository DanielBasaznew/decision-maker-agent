import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { assembleContext } from "../../src/context/assemble.ts";
import { RECENT_TURNS, shorten, signalsIn } from "../../src/context/compact.ts";
import type { Turn } from "../../src/memory/schema.ts";
import { Scenario } from "../../demo/memory/scenario.ts";

let s: Scenario;
beforeEach(() => { s = new Scenario().seed(); });
afterEach(() => s.remove());

const TASK = { instruction: "Answer the last message.", productId: "delivery-harness" };
const conversation = () => assembleContext(s.session("conversation"), TASK);
const turn = (text: string): Turn => ({ id: "t1", direction: "received", person: "ada", text, at: "2027-01-04T08:00:00.000Z" });

describe("shortening a turn", () => {
  it("keeps sentences that may carry an obligation, a date or an opt-out word for word", () => {
    const item = shorten(turn("It was a nice talk. We will send the logs by 2027-02-01. The weather is good. Please don’t contact Bo."));
    assert.equal(item.text, "[t1] 2027-01-04, received, ada: (shortened) We will send the logs by 2027-02-01. […] Please don’t contact Bo.");
    assert.deepEqual([item.ref, item.shortened, item.priority], ["t1", true, 2]);
  });

  it("keeps the start of any other turn as a hint", () => {
    assert.match(shorten(turn(`Short. ${"x".repeat(500)}`)).text, /\(shortened\) Short\. \[…\]$/);
    assert.match(shorten(turn("Only this.")).text, /\(shortened\) Only this\.$/);
    assert.match(shorten(turn("word ".repeat(100))).text, /\(shortened\) (word ){23}word \[…\]$/);
  });

  it("recognises the ways people say these things", () => {
    for (const text of ["Unsubscribe me", "please stop emailing us", "Don't write to me", "don’t message us", "Remove me from your list", "we want to opt out"]) assert.ok(signalsIn(text).includes("opt_out"), text);
    for (const text of ["Take us off your list", "Never call our office", "No more emails, please"]) assert.ok(signalsIn(text).includes("opt_out"), text);
    for (const text of ["We accept the pilot", "Deal, let us start", "Approved", "It must run on Linux", "We are not interested any more", "Our budget is 1500 dollars", "At most $2,000", "Only with 10% off"]) assert.notDeepEqual(signalsIn(text), [], text);
    for (const text of ["We'll send it", "I’ll call", "We agreed on that", "I will get back to you"]) assert.ok(signalsIn(text).includes("promise"), text);
    for (const text of ["by Friday", "2027-02-01", "next week"]) assert.ok(signalsIn(text).includes("date"), text);
    assert.deepEqual(signalsIn("We have a build server."), []);
  });
});

describe("a long conversation", () => {
  it("stays word for word while there is room", () => {
    s.chat(6);
    const { compaction } = conversation();
    assert.deepEqual([compaction.applied, compaction.turns, compaction.verbatim, compaction.shortened], [false, 8, 8, 0]);
  });

  it("becomes much smaller, and keeps every obligation, term, question, important fact and opt-out", () => {
    const talk = s.session("conversation");
    const promises: string[] = [];
    for (let round = 0; round < 10; round++) {
      s.chat(40);
      const text = `Send report number ${round}`;
      s.commit(`report-${round}`, text, `2027-06-0${(round % 9) + 1}`, s.send(`We will ${text.toLowerCase()} by 2027-06-0${(round % 9) + 1}.`));
      promises.push(text);
    }
    talk.write({ kind: "question", key: "security-review", value: { text: "Do we need a security review?", priority: "required", status: "open" }, source: s.reply("Do we need a review?").source, confidence: "confirmed" });
    talk.optOut("bo", s.reply("Please do not write to me.", "bo").source);
    s.chat(20);
    const result = conversation();
    assert.equal(result.compaction.turns, 434);
    assert.equal(result.compaction.applied, true);
    assert.equal(result.compaction.verbatim, RECENT_TURNS);
    assert.ok(result.size.estimatedTokens <= result.size.budgetTokens && result.compaction.before.estimatedTokens > 40_000, JSON.stringify(result.compaction));
    assert.equal(result.compaction.verbatim + result.compaction.shortened + result.compaction.leftOut, 434);
    for (const text of [...promises, "Send the sandbox checklist", "terms of delivery-harness 1.0.0", "due 2027-06-01", "Twelve people", "OPTED OUT: bo"]) assert.ok(result.text.includes(text), text);
    assert.match(assembleContext(s.session("research"), TASK).text, /Do we need a security review\?/);
    assert.match(assembleContext(s.session("pilot"), TASK).text, /customer's signature/);
  });

  it("loses nothing more when it is compacted again and again", () => {
    const commitments = () => conversation().sections.find(({ source }) => source === "commitments")!;
    s.chat(100);
    const before = commitments();
    for (let i = 0; i < 15; i++) {
      s.chat(10);
      s.reopen();
      assert.deepEqual(commitments(), before);
      assert.deepEqual(conversation(), conversation());
    }
    // A shortened turn is made from the original each time, never from an earlier summary.
    const early = s.memory.thread("larch-labs")[1]!;
    assert.match(conversation().text, new RegExp(`\\[${early.id}\\][^\\n]*\\(shortened\\) We will send you the sandbox checklist by 2027-01-15\\.`));
  });

  it("drops a promise only when a source says it is settled", () => {
    const [open] = s.session("conversation").read("operational", ["commitment"]);
    s.commit("checklist", "Send the sandbox checklist", "2027-01-15", s.send("Here is the checklist."), { replaces: open!.id }, "fulfilled");
    s.chat(400);
    const result = conversation();
    const section = result.sections.find(({ source }) => source === "commitments")!;
    assert.ok(section.excluded.length + section.included.length === 1);
    assert.doesNotMatch(result.text, /We promised \(open/);
  });

  it("does not bring back forgotten turns, also not in shortened form", () => {
    const { entry } = s.reply("Our secret word is Zanzibar and we will tell nobody.");
    s.chat(60);
    assert.match(conversation().text, /Zanzibar/);
    s.session("conversation").forget({ entries: [entry.id] }, s.reply("Please forget our word.").source);
    assert.doesNotMatch(conversation().text, /Zanzibar/);
  });

  it("warns about an opt-out that nobody recorded and an obligation that no longer fits", () => {
    const { entry } = s.reply("Please stop writing to us.");
    assert.ok(conversation().warnings.includes(`${entry.id}: reads like an opt-out, but none is recorded`));
    s.session("conversation").optOut(null, s.reply("Stop").source);
    assert.ok(!conversation().warnings.some((warning) => warning.includes("reads like an opt-out")));
    for (let i = 0; i < 200; i++) s.reply(`We will look at part ${i} of the long list that you sent to us by 2027-03-01, and then we can talk about it again.`);
    assert.ok(conversation().warnings.some((warning) => warning.endsWith("may hold an obligation and was left out; record it as a commitment")));
  });
});
