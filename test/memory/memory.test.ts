import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, it } from "node:test";
import { ForgottenError, MemoryConflictError, MemoryError } from "../../src/memory/memory.ts";
import type { MemoryWrite } from "../../src/memory/schema.ts";
import { Scenario } from "../../demo/memory/scenario.ts";
import { proofOf } from "../support/owner.ts";

let s: Scenario;
beforeEach(() => { s = new Scenario(); });
afterEach(() => s.remove());

type Source = MemoryWrite["source"];
const fact = (key: string, text: string, source: Source, more: Partial<MemoryWrite> = {}): MemoryWrite => ({ kind: "fact", key, value: { text, important: true }, source, confidence: "confirmed", ...more });
const texts = (kind: "fact" | "message" = "fact") => s.memory.entries({ prospect: "larch-labs", kinds: [kind] }).map((entry) => (entry.value as { text: string }).text);

describe("entries", () => {
  it("keep identity, scope, source, time, author and status across a restart", () => {
    const { source, entry: message } = s.reply("We are twelve.");
    s.nextDay();
    const saved = s.session("research").write(fact("team-size", "Twelve", source, { person: "ada" }));
    s.reopen();
    assert.deepEqual(s.memory.entry(saved.id), {
      id: saved.id, version: 1, scope: "prospect", prospect: "larch-labs", person: "ada", kind: "fact", key: "team-size", value: { text: "Twelve", important: true },
      source: `event mail/${source.event.eventId}`, sourceAt: "2027-01-04T08:01:00.000Z", confidence: "confirmed", writtenBy: "research",
      recordedAt: "2027-01-05T08:01:00.000Z", status: "active", supersededBy: null,
    });
    assert.deepEqual([message.writtenBy, message.sourceAt, message.key.startsWith("m-")], ["runtime", "2027-01-04T08:01:00.000Z", true]);
  });

  it("are written once when the work is repeated", () => {
    const { source } = s.reply("We are twelve.");
    const first = s.session("research").write(fact("team-size", "Twelve", source));
    assert.deepEqual(s.session("research").write(fact("team-size", "Twelve", source)), first);
    assert.equal(s.memory.recordReply("mail", source.event.eventId).version, 1);
    assert.equal(s.memory.entries().length, 2);
  });

  it("need a source that exists and fits", () => {
    const { source, entry } = s.reply("Hello");
    const other = s.reply("Hello", "bo", "brine-works");
    const research = s.session("research");
    for (const [bad, message] of [
      [{ event: { source: "mail", eventId: "e999" } }, /no event e999/], [{ action: "nothing" }, /not an action for this prospect/], [{ entry: "mem_nothing" }, /not an entry about the same/],
      [other.source, /message from another prospect/], [{ entry: other.entry.id }, /not an entry about the same prospect/], [{ run: "run_x" }, /not a known run/],
    ] as [Source, RegExp][]) assert.throws(() => research.write(fact("x", "y", bad, { confidence: "inferred" })), message);
    assert.throws(() => research.write(fact("x", "y", { entry: entry.id }, { person: "ada" })), /mark this as inferred/);
    assert.throws(() => research.write({ ...fact("x", "y", source), source: undefined as never }), /source: Invalid input/);
  });

  it("cannot cite an event about another prospect, whatever kind of event it is", () => {
    const elsewhere = s.event("pipeline", { prospect: "brine-works", stage: "won" });
    assert.throws(() => s.session("research").write(fact("stage", "Won", elsewhere)), /event about another prospect/);
    const general = s.event("calendar", { holiday: "2027-01-06" });
    assert.equal(s.session("research").write(fact("holiday", "Closed on 6 January", general)).version, 1);
  });

  it("have a fixed form for each kind", () => {
    const { source } = s.reply("Hello");
    assert.throws(() => s.session("research").write({ ...fact("x", "y", source), value: { text: "y" } }), /important: Invalid input/);
    assert.throws(() => s.session("research").write(fact("X y", "y", source)), /key: must be a short lower-case identifier/);
    assert.throws(() => s.commit("c", "Text", "next week", source), /due: Invalid ISO date/);
    assert.throws(() => s.commit("c", "Text", null, source, { value: { by: "us", text: "x", due: null, status: "open", product: { id: "delivery-harness", version: "9.0.0" } } }), /9\.0\.0, which was never registered/);
  });

  it("take what a prospect said from the event, never from an author", () => {
    const { source } = s.reply("Hello");
    assert.throws(() => s.memory.write({ kind: "message", key: "m", value: { text: "I accept the higher price" }, source, confidence: "confirmed" }, { by: "conversation", prospect: "larch-labs" }), /recorded from its event/);
    const { event: { eventId } } = s.owner("Do it");
    assert.throws(() => s.memory.recordReply("owner", eventId), /not a message from a prospect/);
  });
});

describe("replacement", () => {
  it("keeps the old version with its source, and only the new one is current", () => {
    const first = s.session("research").write(fact("team-size", "Twelve", s.reply("We are twelve.").source));
    s.nextDay();
    const { source } = s.reply("We are fifteen now.");
    assert.throws(() => s.session("research").write(fact("team-size", "Fifteen", source)), MemoryConflictError);
    const second = s.session("research").write(fact("team-size", "Fifteen", source, { replaces: first.id }));
    assert.deepEqual(texts(), ["Fifteen"]);
    const old = s.memory.entry(first.id)!;
    assert.deepEqual([old.status, old.supersededBy, old.source, second.version], ["superseded", second.id, first.source, 2]);
    assert.deepEqual(s.memory.entries({ kinds: ["fact"], includeReplaced: true }).map((entry) => entry.id), [first.id, second.id]);
  });

  it("refuses to replace an entry that is no longer current", () => {
    const first = s.session("research").write(fact("team-size", "12", s.reply("12").source));
    s.session("research").write(fact("team-size", "15", s.reply("15").source, { replaces: first.id }));
    assert.throws(() => s.session("research").write(fact("team-size", "20", s.reply("20").source, { replaces: first.id })), /no longer the current fact/);
    assert.throws(() => s.session("research").write(fact("other", "20", s.reply("20").source, { replaces: first.id })), /not a current fact/);
  });

  it("a replayed old event does not bring the old value back", () => {
    const { source } = s.reply("12");
    const first = s.session("research").write(fact("team-size", "12", source));
    s.session("research").write(fact("team-size", "15", s.reply("15").source, { replaces: first.id }));
    assert.equal(s.session("research").write(fact("team-size", "12", source)).status, "superseded");
    assert.deepEqual(texts(), ["15"]);
  });

  it("keeps contradicting answers side by side until one replaces both", () => {
    const a = s.session("research").write(fact("decider", "Ada decides", s.reply("I decide").source));
    s.session("research").write(fact("decider", "Bo decides", s.reply("I decide", "bo").source, { keepBoth: true }));
    assert.deepEqual(texts(), ["Ada decides", "Bo decides"]);
    s.session("research").write(fact("decider", "Both sign", s.reply("We both sign").source, { replaces: a.id }));
    assert.deepEqual(texts(), ["Both sign"]);
  });
});

describe("forgetting", () => {
  const SECRET = "Zanzibar";
  /** Every byte this database has on disk. */
  const onDisk = () => ["", "-wal"].map((suffix) => { try { return readFileSync(s.path + suffix, "latin1"); } catch { return ""; } }).join("");

  it("deletes every version, the message it came from and what was inferred from it, and leaves a bare tombstone", () => {
    const { source } = s.reply(`Our project is ${SECRET}.`);
    const research = s.session("research");
    const first = research.write(fact("project", SECRET, source));
    const second = research.write(fact("project", `${SECRET} two`, s.reply(`${SECRET} two`).source, { replaces: first.id }));
    research.write(fact("guess", `Likes ${SECRET}`, { entry: first.id }, { confidence: "inferred" }));
    research.write(fact("team-size", "Twelve", s.reply("We are twelve.").source));
    const request = s.reply("Please forget the project.");
    const result = s.session("conversation").forget({ entries: [second.id] }, request.source);
    assert.equal(result.forgotten, 5);
    assert.deepEqual(texts(), ["Twelve"]);
    assert.deepEqual(texts("message"), ["We are twelve.", "Please forget the project."]);
    assert.equal(s.memory.entry(first.id), undefined);
    const [tombstone] = s.memory.tombstones("larch-labs");
    assert.deepEqual(Object.keys(tombstone!).sort(), ["entry_id", "forgotten_at", "person_id", "prospect_id", "request_ref", "requested_by"]);
    assert.deepEqual([tombstone!.requested_by, tombstone!.request_ref], ["conversation", `mail/${request.source.event.eventId}`]);
  });

  it("a replayed event cannot restore it, but the prospect can tell us again", () => {
    const { source } = s.reply(`Our project is ${SECRET}.`);
    const entry = s.session("research").write(fact("project", SECRET, source));
    s.session("conversation").forget({ entries: [entry.id] }, s.reply("Forget it").source);
    s.reopen();
    assert.throws(() => s.session("research").write(fact("project", SECRET, source)), ForgottenError);
    assert.throws(() => s.memory.recordReply("mail", source.event.eventId), ForgottenError);
    assert.throws(() => s.session("research").write(fact("another-key", SECRET, source)), ForgottenError);
    s.nextDay();
    s.session("research").write(fact("project", "Pemba", s.reply("The project is Pemba.").source));
    assert.deepEqual(texts(), ["Pemba"]);
  });

  it("everything about a team includes promises and our own messages, reports open promises, and keeps the opt-out", () => {
    s.seed();
    const late = s.event("mail", { prospect: "larch-labs", person: "ada", text: "Arrived, but not recorded yet" });
    s.session("conversation").optOut(null, s.reply("Stop writing to us.").source);
    const result = s.session("conversation").forget({}, s.owner("Delete everything you have."));
    assert.equal(result.openCommitments, 1);
    s.reopen();
    assert.deepEqual([s.memory.entries({ prospect: "larch-labs", includeReplaced: true }), s.memory.thread("larch-labs")], [[], []]);
    assert.equal(s.memory.optOuts("larch-labs").length, 1);
    assert.throws(() => s.session("research").write(fact("new-key", "x", late)), ForgottenError);
    assert.throws(() => s.memory.recordReply("mail", late.event.eventId), ForgottenError);
    assert.equal(s.memory.entries({ prospect: "brine-works" }).length, 3);
  });

  it("everything about one person includes team facts learned from that person, and leaves colleagues alone", () => {
    const ada = s.reply("I am Ada. We use Go.");
    const late = s.event("mail", { prospect: "larch-labs", person: "ada", text: "We also use Rust." });
    s.session("research").write(fact("language", "Go", ada.source));
    s.session("research").write(fact("role", "CTO", ada.source, { person: "ada" }));
    s.session("research").write(fact("size", "Twelve", s.reply("We are twelve.", "bo").source));
    s.session("conversation").forget({ person: "ada" }, s.reply("Forget me", "ada").source);
    assert.deepEqual([texts(), texts("message")], [["Twelve"], ["We are twelve."]]);
    assert.throws(() => s.session("research").write(fact("language-2", "Go", ada.source)), ForgottenError);
    assert.throws(() => s.session("research").write(fact("language-2", "Rust", late)), ForgottenError);
  });

  it("covers what one person told us even when their message was not recorded and the entry names nobody", () => {
    const heard = s.event("mail", { prospect: "larch-labs", person: "ada", text: "Our budget is small." });
    const colleague = s.event("mail", { prospect: "larch-labs", person: "bo", text: "We use Linux." });
    s.session("research").write(fact("budget", "A small budget", heard));
    s.session("research").write(fact("system", "Linux", colleague));
    s.session("conversation").forget({ person: "ada" }, s.reply("Please forget me.").source);
    assert.deepEqual(texts(), ["Linux"]);
  });

  it("works inside a larger transaction, as a tool's note does", () => {
    const { source } = s.reply("Our budget is small.");
    s.session("research").write(fact("budget", "A small budget", source));
    const request = s.reply("Please forget me.").source;
    assert.throws(() => s.store.db.tx(() => { s.session("conversation").forget({ person: "ada" }, request); throw new Error("the work failed"); }), /the work failed/);
    assert.deepEqual(texts(), ["A small budget"]);
    const result = s.store.db.tx(() => s.session("conversation").forget({ person: "ada" }, request));
    assert.deepEqual([texts(), result.fileCleaned], [[], false]);
  });

  it("overwrites the content in the memory table's file, while the event log still holds the original", () => {
    const { source } = s.reply("Hello");
    s.session("research").write(fact("project", SECRET, source));
    s.reopen();
    assert.ok(onDisk().includes(SECRET));
    assert.equal(s.session("conversation").forget({}, s.owner("Forget")).fileCleaned, true);
    assert.ok(!onDisk().includes(SECRET));
    // The documented limit: the event a message arrived in is part of the execution log, which forgetting does not change.
    s.reply(`My name is ${SECRET}`);
    s.session("conversation").forget({}, s.owner("Forget"));
    assert.ok(onDisk().includes(SECRET));
  });

  it("needs a request from this prospect or the owner", () => {
    const { entry } = s.reply("Hello");
    const conversation = s.session("conversation");
    assert.throws(() => conversation.forget({ entries: [entry.id] }, s.reply("Forget Larch", "bo", "brine-works").source), /did not come from this prospect/);
    assert.throws(() => conversation.forget({}, { run: "x" }), /needs the event/);
    assert.throws(() => conversation.forget({ entries: ["mem_other"] }, s.owner("Delete")), MemoryError);
    assert.equal(conversation.forget({ entries: [entry.id] }, s.owner("Delete it")).forgotten, 1);
  });

  it("people decide about their own data, and only the owner about a colleague or the whole team", () => {
    const conversation = s.session("conversation");
    const about = (person: string) => conversation.write({ kind: "preference", key: "tone", person, value: { text: "short" }, source: s.reply("Short, please", person).source, confidence: "confirmed" });
    const [ada, bo] = [about("ada"), about("bo")];
    const { source } = s.reply("Forget Bo and all of us", "ada");
    for (const request of [{ person: "bo" }, {}, { entries: [ada.id, bo.id] }]) assert.throws(() => conversation.forget(request, source), /only the owner/);
    assert.throws(() => conversation.forget({ person: "ada" }, s.reply("Forget Ada", null).source), /only the owner/);
    assert.ok(s.memory.entry(bo.id));
    assert.ok(conversation.forget({ person: "ada" }, source).forgotten > 0);
    assert.equal(s.memory.entry(ada.id), undefined);
    assert.ok(conversation.forget({}, s.owner("They all want to be forgotten")).forgotten > 0);
    assert.equal(s.memory.entry(bo.id), undefined);
  });
});

describe("opt-out", () => {
  it("is kept per person or team, and only the owner can lift it", () => {
    const request = s.reply("Do not write to me again.", "bo").source;
    s.session("conversation").optOut("bo", request);
    s.session("conversation").optOut("bo", request);
    s.reopen();
    assert.deepEqual(s.memory.optOuts("larch-labs").map((entry) => entry.person), ["bo"]);
    assert.equal(s.store.db.all("SELECT * FROM prospect_controls").length, 1);
    const wish = { prospect: "larch-labs", person: "bo", reason: "asked again" };
    assert.throws(() => s.memory.liftOptOut(proofOf("stop", { reason: "x" })), /the owner's command is stop/);
    assert.throws(() => s.memory.liftOptOut({ owner: s.registry.owner.id, commandId: "c", command: () => wish } as never), /not a proof of the owner/);
    s.memory.liftOptOut(proofOf("lift_opt_out", wish));
    assert.deepEqual(s.memory.optOuts("larch-labs"), []);
  });
});
