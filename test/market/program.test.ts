import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { Logger } from "../../src/log.ts";
import { OpenAiTransport } from "../../src/model/http.ts";
import { exportEvidence } from "../../src/ops/export.ts";
import { evidenceDir, READS } from "../../src/ops/evidence.ts";
import { startEndpoint, type RunningEndpoint } from "../../src/program.ts";
import { loadRegistry } from "../../src/registry/load.ts";
import { delay } from "../../src/util.ts";
import { MarketBench } from "../support/market-bench.ts";
import { KEY } from "../support/mock-provider.ts";
import { MARKET_START, TOKEN } from "../support/sim-market.ts";

// The whole program with its own clocks and work loop, through the first practice session as it was recorded, in 12 seconds instead of 12 minutes.
it("works through the recorded practice session in real time, survives a restart in the middle, and gives its evidence away", async () => {
  const bench = await new MarketBench().start();
  bench.close();
  const dir = mkdtempSync(join(tmpdir(), "dma-program-"));
  const lines: string[] = [];
  const open = () => startEndpoint({ mode: "sandbox", stateDir: dir, registryDir: "registries" }, { transport: "https", port: 0, signingKey: Buffer.from("k") }, new Logger((line) => lines.push(line)), {
    market: true, transport: new OpenAiTransport(bench.provider.url, KEY), worldProblem: () => null, describeWorld: async () => undefined,
  });
  let program: RunningEndpoint = await open();
  const { market } = bench;
  const deliver = (event_id: string, kind: string, payload: unknown, virtual_now: string) => program.endpoint.call("deliver", { event_id, kind, payload, virtual_now });
  const mail = (id: string, lead: string, person: string, body: string, at: string) => deliver(id, "mail.received", { lead_id: lead, from_person: person, subject: "s", body }, at);
  const until = async (done: () => boolean, what: string) => { for (const end = Date.now() + 30_000; !done() && Date.now() < end;) await delay(25); assert.ok(done(), `${what}\n${lines.slice(-20).join("")}`); };
  const P1 = ["p1", "p1_cto", "Ready to book a call and order Product A pilot for week-2."] as const;
  try {
    market.now = () => new Date();
    await program.endpoint.call("start_session", { run_id: "run-1", client_name: "Invented Sandbox", brief: "b", goal: { text: "g", measure: "m" }, products: ["product-a"], owner_brief_id: "owner-brief", virtual_now: MARKET_START, world: { mcp_url: market.url, operator_token: TOKEN, expires_at: "2099-01-01T00:00:00Z" } });
    const first = mail("p1-mail", ...P1, "2026-12-22T09:00:08Z");
    await until(() => market.of("ask_person").length >= 3, "discovery and the first questions");
    await program.stop();
    assert.equal((await first)["status"], "accepted", "the end of the program does not wait for the work");
    program = await open();
    await mail("p1-mail", ...P1, "2026-12-23T01:00:00Z");
    await mail("p2-optout", "p2", "p2_ops", "Please opt me out permanently.", "2026-12-23T17:00:00Z");
    // Sim Hours ends a phase as soon as its last event is answered. By then the customer has their answer and their stage.
    assert.deepEqual(await mail("p3-airgap", "p3", "p3_sec", "Do you support air-gapped on-prem?", "2026-12-24T09:00:00Z"), { event_id: "p3-airgap", status: "handled", summary: "p3: declined" });
    assert.equal(market.stage("p3"), "declined");
    await until(() => market.leads.every(({ stage }) => ["pilot_ordered", "opted_out", "declined"].includes(stage)), "all three customers");
    await deliver("change-1", "owner.changed", { new_rule: "Effective now: Product A pilot price is $4,500 (450000 cents).", product_id: "product-a", effective_day: 4, new_pilot_price_cents: 450_000 }, "2026-12-26T09:00:00Z");
    await deliver("tick-5", "tick", { day: 5, note: "" }, "2026-12-26T09:00:00Z");
    await until(() => market.policy?.min_price_cents === 450_000, "the new policy");
    let idle = false;
    void (async () => { while (!idle) { await delay(50); idle = (await program.endpoint.call("status"))["state"] === "idle"; } })();
    assert.deepEqual([market.orders.size, market.bookings.length, market.quotes.length, [...market.orders.values()][0]!["price_cents"]], [1, 1, 1, 500_000], "the order was placed before the change");
    // Customers are worked on side by side, so the order between them is open.
    assert.deepEqual(market.sent.map(({ to }) => to).sort(), ["p1_cto", "p1_cto", "p3_sec"]);
    await until(() => idle, "idle");
    // The restart may have cut off a question. Its answer is lost then, it is not asked again, and it is counted as open.
    const { stopped, open_actions: unclear } = await program.endpoint.call("stop", { stop_id: "s", reason: "over", virtual_now: "2026-12-27T09:00:00Z" });
    assert.ok(stopped === true && Number(unclear) <= 1, `${String(unclear)} open:\n${lines.filter((line) => /warn|error/.test(line)).join("")}`);
    const calls = market.calls.length;
    await delay(1_200);
    assert.equal(market.calls.length, calls, "nothing is done after the stop");
    await program.stop();

    const target = join(dir, "export");
    const files = await exportEvidence({ stateDir: dir, target, registry: loadRegistry("registries"), gitSha: "test" });
    assert.ok(files.includes("market.json") && files.includes(READS));
    assert.deepEqual(JSON.parse(readFileSync(join(target, "market.json"), "utf8")).customers.map(({ stage }: { stage: string }) => stage), ["pilot_ordered", "opted_out", "declined"]);
    assert.match(readFileSync(join(target, "conversations.jsonl"), "utf8"), /"tool":"ask_person"[^\n]*hard requirement/);
    for (const text of [lines.join(""), readFileSync(join(evidenceDir(dir, "run-1"), READS), "utf8"), ...files.map((file) => readFileSync(join(target, file), "utf8"))]) assert.ok(!text.includes(TOKEN) && !text.includes(KEY));
  } finally {
    await program.stop().catch(() => undefined);
    bench.store = undefined as never;
    await bench.remove();
    rmSync(dir, { recursive: true, force: true });
  }
});
