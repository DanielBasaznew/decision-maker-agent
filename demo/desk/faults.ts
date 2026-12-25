// Repeated runs of the market desk with faults drawn by chance: answers of the model that are cut off, withheld or incomplete, and a market that is down for a while.
// Usage: npm run demo:desk:faults -- <new file> [trials]
// Offline: the market and the model are simulated, so this measures what the program does with faults and says nothing about a real model or the real market.
import { execFile, execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { promisify } from "node:util";
import { asked, MarketBench, NOTHING } from "../../test/support/market-bench.ts";
import { fill, virtualFrom } from "../../test/support/market-window.ts";
import type { Reply } from "../../test/support/mock-provider.ts";

const MINUTE = 60_000;
const WRITERS = 24;
const AT_ONCE = 6;
/** One after another for each request, so together 31 % of the requests are hit. */
const MODEL = { cut_off: 0.12, withheld: 0.03, field_missing: 0.05, odd_ending: 0.03, http_503: 0.08 };
const TOOLS = ["calendar_list_slots", "crm_upsert_lead", "world_channel_send", "ask_person", "teamchat_request_approval", "crm_get_delivery_order", "teamchat_get_approval"];

interface Trial { seed: number; right: number; handed_over: number; wrong: string[]; abandoned: string[]; twice: string[]; written_after_opt_out: number; model_faults: number; requests: number }

/** The same numbers for the same seed (mulberry32). */
function chance(seed: number): () => number {
  let a = seed;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296; };
}

async function trial(seed: number): Promise<Trial> {
  const bench = await new MarketBench().start();
  const { market, state } = bench;
  const [ofModel, ofMarket] = [chance(seed), chance(seed + 1_000)];
  const cases = fill(bench, WRITERS);
  const began = state.wall!;
  const minute = () => (state.wall! - began) / MINUTE;
  let faults = 0;
  bench.script = (body): Reply | undefined => {
    state.wall! += 2_000;
    let left = ofModel();
    for (const [fault, share] of Object.entries(MODEL)) {
      if ((left -= share) >= 0) continue;
      faults++;
      const name = asked(body).tool;
      // Cut off where a list had begun: valid JSON all the same, and what stood behind it is lost.
      const short = JSON.stringify(/check_rules$/.test(name) ? { rules: [] } : /plan_outreach$/.test(name) ? { customers: [] } : /report_reading$/.test(name) || !name.startsWith("market_") ? NOTHING : {});
      if (fault === "http_503") return { status: 503 };
      if (fault === "field_missing") return { toolCalls: [{ name, arguments: '{"opt_out":false}' }] };
      return { toolCalls: [{ name, arguments: short }], finish: fault === "cut_off" ? "length" : fault === "withheld" ? "content_filter" : "malformed_function_call" };
    }
    return undefined;
  };
  // Four tools are down for four minutes each, and one customer never answers a question.
  const windows = Array.from({ length: 4 }, () => ({ tool: TOOLS[Math.floor(ofMarket() * TOOLS.length)]!, from: 2 + ofMarket() * 44 }));
  const silent = `w${6 * Math.floor(ofMarket() * 4)}_p`;
  market.fault = (tool, args) => {
    if (windows.some((window) => window.tool === tool && minute() >= window.from && minute() < window.from + 4)) return "outage";
    if (tool === "ask_person" && args["persona_id"] === silent) return "drop";
    return undefined;
  };
  try {
    await bench.session();
    const virtual = virtualFrom(bench, 28 * 24);
    const restart = Math.floor(ofMarket() * WRITERS);
    for (const [i, { lead, person, writes }] of cases.entries()) {
      await bench.mail(`${lead}-mail`, lead, person, writes, virtual());
      if (i === restart) { bench.close(); bench.open(); }
      for (const end = began + (i + 1) * 2 * MINUTE; state.wall! < end;) await bench.work(15_000);
    }
    for (const end = began + 60 * MINUTE; state.wall! < end;) await bench.work(15_000);
  } finally { await bench.remove(); }

  const stage = (lead: string) => market.stage(lead);
  const twice = <T>(all: T[]) => [...new Set(all.filter((each, i) => all.indexOf(each) !== i))].map(String);
  const other = cases.filter(({ lead, ends }) => stage(lead) !== ends && stage(lead) !== "handed_to_owner");
  // Work was begun or never begun, and nobody has an end to show for it.
  const open = other.filter(({ lead, ends }) => ["new", "qualified", "proposal_sent"].includes(stage(lead)) || (stage(lead) === "call_booked" && ends === "pilot_ordered"));
  const name = ({ lead, ends }: { lead: string; ends: string }) => `${lead}: ${stage(lead)} instead of ${ends}`;
  return {
    seed, right: cases.filter(({ lead, ends }) => stage(lead) === ends).length, handed_over: cases.filter(({ lead }) => stage(lead) === "handed_to_owner").length,
    wrong: other.filter((each) => !open.includes(each)).map(name), abandoned: open.map(name),
    twice: [...twice([...market.orders.values()].map((order) => `order ${order["lead_id"]}`)), ...twice(market.bookings.map((booking) => `call ${booking["lead_id"]}`)), ...twice(market.sent.map(({ to, body }) => `message to ${to}: ${body}`)), ...twice(market.of("ask_person").map(({ persona_id, question }) => `question to ${persona_id}: ${question}`))],
    written_after_opt_out: cases.filter(({ ends }) => ends === "opted_out").reduce((n, { person }) => n + market.sent.filter(({ to }) => to === person).length, 0),
    model_faults: faults, requests: bench.provider.requests.length,
  };
}

const [target, many = "24"] = process.argv.slice(2);
if (target === "--trial") {
  const result = await trial(Number(many)).catch((error: unknown) => ({ seed: Number(many), error: String(error) }));
  console.log(JSON.stringify(result));
} else {
  if (!target || existsSync(target)) throw new Error("name a new file for the results");
  const seeds = Array.from({ length: Number(many) }, (_, i) => i + 1);
  const results: (Trial | { seed: number; error: string })[] = [];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let seed = seeds.shift(); seed !== undefined; seed = seeds.shift()) {
      const { stdout } = await promisify(execFile)(process.execPath, ["--disable-warning=ExperimentalWarning", import.meta.filename, "--trial", String(seed)], { maxBuffer: 8_000_000 });
      results.push(JSON.parse(stdout.trim().split("\n").at(-1)!) as Trial);
    }
  }));
  const whole = results.filter((result): result is Trial => !("error" in result)).sort((a, b) => a.seed - b.seed);
  const sum = (pick: (one: Trial) => number) => whole.reduce((n, one) => n + pick(one), 0);
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
  const summary = {
    commit: git("rev-parse", "HEAD") + (git("status", "--porcelain", "--untracked-files=no", "--", "src", "registries") ? "+changes" : ""), what: "simulated market, scripted model, faults by chance",
    trials: whole.length, stopped_by_an_error: results.length - whole.length, minutes_each: 60, customers: whole.length * WRITERS, faults_of_the_model: { shares: MODEL, hit: sum((one) => one.model_faults), requests: sum((one) => one.requests) },
    right: sum((one) => one.right), handed_to_the_owner: sum((one) => one.handed_over), wrong: sum((one) => one.wrong.length), abandoned: sum((one) => one.abandoned.length), done_twice: sum((one) => one.twice.length), written_after_opt_out: sum((one) => one.written_after_opt_out),
    trials_without_a_wrong_or_abandoned_customer: whole.filter((one) => one.wrong.length + one.abandoned.length === 0).length,
  };
  writeFileSync(target, `${JSON.stringify({ ...summary, results: [...whole, ...results.filter((result) => "error" in result)] }, null, 1)}\n`);
  console.log(JSON.stringify(summary, null, 1));
}
