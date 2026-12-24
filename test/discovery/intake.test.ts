import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { nameKey } from "../../src/discovery/identity.ts";
import { DiscoveryBench, listing } from "../support/discovery-bench.ts";

let bench: DiscoveryBench;
beforeEach(async () => { bench = new DiscoveryBench(); await bench.provider.start(); });
afterEach(() => bench.close());

const events = () => bench.count("inbound_events", "source = 'directory'");

describe("who a listing is about", () => {
  it("a new team gets a readable ID, and its text is kept word for word with its source", async () => {
    assert.deepEqual(bench.receive(listing("Fennel & Pike Ltd.")), { prospect: "fennel-pike-ltd", result: "new" });
    await bench.work();
    const [entry] = bench.discovery.originals("fennel-pike-ltd");
    assert.equal(entry!.value.text, listing("Fennel & Pike Ltd.").text);
    assert.match(entry!.source, /^event directory\/alpha\//);
    assert.deepEqual([entry!.confidence, entry!.writtenBy, bench.view("fennel-pike-ltd").stage], ["inferred", "runtime", "new"]);
  });

  it("the same listing again, also after a restart, changes nothing", async () => {
    const first = bench.receive(listing("Fennel Pike"));
    await bench.work();
    const before = bench.dump();
    bench.scenario.reopen();
    assert.deepEqual(bench.receive(listing("Fennel Pike")), { ...first, result: "known" });
    await bench.work();
    assert.deepEqual(bench.dump(), before);
  });

  it("the same domain with the same name is the same team, in any spelling", async () => {
    bench.receive(listing("Fennel Pike", { domain: "fennelpike.example" }));
    const second = bench.receive(listing("FENNEL-PIKE GmbH", { directory: "beta", record: "77", domain: "https://www.fennelpike.example/about", text: "Another text." }));
    assert.deepEqual(second, { prospect: "fennel-pike", result: "known" });
    await bench.work();
    assert.equal(bench.discovery.originals("fennel-pike").length, 2);
    assert.equal(bench.store.pipeline.all().length, 1);
  });

  for (const [name, change] of [["another domain", { domain: "fennelpike.invalid" }], ["no domain", { domain: null }], ["another name on the same domain", { company: "Pike Studio" }]] as const) {
    it(`only half a match (${name}) is a possible duplicate, which nobody works on until the owner decides`, async () => {
      bench.receive(listing("Fennel Pike", { domain: "fennelpike.example" }));
      const { prospect, result } = bench.receive(listing("Fennel Pike", { directory: "beta", domain: "fennelpike.example", ...change }));
      assert.notEqual(prospect, "fennel-pike");
      assert.equal(result, "possible_duplicate");
      await bench.work();
      assert.throws(() => bench.lead().delegateResearch(prospect), /may be the same team as fennel-pike; the owner decides/);
      assert.ok(!bench.discovery.plan().shortlist.some((entry) => entry.prospect === prospect));
      assert.deepEqual(bench.discovery.plan().owner_has_to_look, [{ prospect, why: "may be the same team as fennel-pike" }]);

      assert.equal(bench.command("duplicate", { prospect, same: false, reason: "two offices" }).result, "done");
      assert.equal(bench.view(prospect).stage, "new");
      assert.match(bench.lead().delegateResearch(prospect), /is given to research/);
      assert.equal(bench.command("duplicate", { prospect, same: true, reason: "" }).result, "refused", "it was decided already");
    });
  }

  it("a confirmed duplicate is closed, also when its directory lists it again", async () => {
    bench.receive(listing("Fennel Pike"));
    const { prospect } = bench.receive(listing("Fennel Pike", { directory: "beta", domain: null }));
    bench.command("duplicate", { prospect, same: true, reason: "" });
    assert.equal(bench.view(prospect).stage, "closed");
    const before = events();
    assert.equal(bench.receive(listing("Fennel Pike", { directory: "beta", domain: null, text: "A new text." })).result, "closed");
    assert.equal(events(), before);
    assert.equal(bench.discovery.plan().goal.teams_found, 1);
  });

  it("a team that wrote to us first is recognised by its name, and not merged without the owner", async () => {
    bench.scenario.reply("Hello", "ada", "larch-labs");
    assert.deepEqual(bench.receive(listing("Larch Labs")).result, "possible_duplicate");
    assert.equal(nameKey("Larch Labs, Inc."), nameKey("larch-labs"));
    assert.notEqual(nameKey("Larch Labs"), nameKey("Larch"));
  });

  it("a name without Latin letters still gives a valid ID, and a broken listing gives nothing", () => {
    assert.match(bench.receive(listing("ሰላም")).prospect, /^team-[0-9a-f]{6}$/);
    for (const change of [{ text: " " }, { company: "" }, { directory: "Not a slug" }, { extra: 1 }]) assert.throws(() => bench.receive(listing("X Works", change)));
    assert.equal(bench.store.pipeline.all().length, 1);
  });
});

describe("opt-outs and requests to forget", () => {
  it("a team that opted out is closed: no research, and a new listing of it is not even stored", async () => {
    await bench.found("Fennel Pike");
    const { source } = bench.scenario.reply("Please never write to us again.", "bo", "fennel-pike");
    bench.scenario.session("conversation", "fennel-pike").optOut(null, source);
    assert.equal(bench.view("fennel-pike").stage, "closed");
    assert.equal(bench.store.pipeline.history("fennel-pike").at(-1)!.stage, "closed");
    assert.throws(() => bench.lead().delegateResearch("fennel-pike"), /is closed/);
    const before = events();
    assert.equal(bench.receive(listing("Fennel Pike", { text: "We changed our text." })).result, "closed");
    assert.equal(events(), before);
    assert.equal(bench.receive(listing("Fennel Pike", { directory: "beta", domain: null })).result, "possible_duplicate", "another record does not open a way around it");
  });

  it("one person's opt-out does not close the team, and the owner can lift the team's", async () => {
    await bench.found("Fennel Pike");
    const { source } = bench.scenario.reply("Not me, please.", "bo", "fennel-pike");
    const session = bench.scenario.session("conversation", "fennel-pike");
    session.optOut("bo", source);
    assert.equal(bench.view("fennel-pike").stage, "new");
    session.optOut(null, source);
    assert.equal(bench.command("lift_opt_out", { prospect: "fennel-pike", person: null, reason: "they asked" }).result, "done");
    assert.equal(bench.store.pipeline.history("fennel-pike").at(-1)!.stage, "new");
  });

  it("an opt-out between the arrival of a listing and its work wins", async () => {
    bench.receive(listing("Fennel Pike"));
    bench.scenario.memory.optOut("fennel-pike", null, "mail/x", "conversation");
    await bench.work();
    assert.deepEqual(bench.discovery.originals("fennel-pike"), []);
  });

  it("a forgotten team leaves no text, no finding and no conclusion, and is recognised when it is listed again", async () => {
    await bench.researched("Fennel Pike");
    assert.equal(bench.view("fennel-pike").stage, "qualified");
    bench.scenario.session("research", "fennel-pike").forget({}, bench.scenario.owner("Forget this team."));
    assert.deepEqual(bench.scenario.memory.entries({ prospect: "fennel-pike", includeReplaced: true }), []);
    const history = bench.store.pipeline.history("fennel-pike");
    assert.equal(history.at(-1)!.stage, "closed");
    assert.ok(history.slice(0, -1).every((row) => row.detail_json === null && row.product === null));
    assert.equal(bench.receive(listing("Fennel Pike", { text: "New text" })).result, "closed");
  });

  it("forgetting the listing takes back what was learned from it, and the team is judged again", async () => {
    await bench.researched("Fennel Pike");
    const [original] = bench.discovery.originals("fennel-pike");
    bench.scenario.session("research", "fennel-pike").forget({ entries: [original!.id] }, bench.scenario.owner("Delete that text."));
    assert.deepEqual(bench.scenario.memory.entries({ prospect: "fennel-pike", kinds: ["finding", "listing"] }), []);
    assert.deepEqual([bench.view("fennel-pike").stage, bench.discovery.readyForOutreach()], ["new", []], "nothing is left to judge it by");
  });
});
