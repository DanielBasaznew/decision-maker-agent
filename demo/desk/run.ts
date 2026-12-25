// The market desk with the real model in an invented market: twelve companies, a change of the price, outages, a repeated event and a restart.
// Usage: npm run demo:desk -- <new folder> [rehearse] [seconds between two mails] [--outage] [--only=c03,c04]
// --outage: from the third to the seventh mail the first model answers nothing, by our own doing, so the second one has to.
// --only: just these customers, and the price does not change. To look again at what a run has shown, with few requests.
// The market is a simulation of ours (test/support/sim-market.ts): its answers have an assumed form, so this says nothing about the real one.
// A rehearsal has written answers in the place of the model and sends nothing. All real runs together may send APPROVED requests, repeats included.
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../../src/config.ts";
import { Logger } from "../../src/log.ts";
import { AttemptFailure } from "../../src/model/errors.ts";
import { OpenAiTransport } from "../../src/model/http.ts";
import type { Transport } from "../../src/model/types.ts";
import { exportEvidence } from "../../src/ops/export.ts";
import { startEndpoint } from "../../src/program.ts";
import { loadRegistry } from "../../src/registry/load.ts";
import { installOfflineGuard } from "../../src/safety/offline-guard.ts";
import { delay } from "../../src/util.ts";
import { MARKET_START, TOKEN } from "../../test/support/sim-market.ts";
import { COMPANIES, inventedMarket, rehearsed } from "./companies.ts";

const APPROVED = 450;
const [out, ...rest] = process.argv.slice(2).filter((argument) => !argument.startsWith("--"));
const outage = process.argv.includes("--outage");
const only = process.argv.find((argument) => argument.startsWith("--only="))?.slice("--only=".length).split(",");
const companies = COMPANIES.filter(({ lead }) => !only || only.includes(lead));
if (companies.length === 0) throw new Error("--only names no customer of this market");
const has = (lead: string) => companies.some((company) => company.lead === lead);
let away = false;
if (!out) throw new Error("name a new folder for the results");
if (existsSync(out)) throw new Error(`${out} exists already; results are never overwritten`);
const rehearsal = rest[0] === "rehearse";
const between = Number(rest.at(rehearsal ? 1 : 0) ?? (rehearsal ? 0.2 : 15)) * 1_000;
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
const sha = `${git("rev-parse", "--short", "HEAD")}${git("status", "--porcelain", "--untracked-files=no") === "" ? "" : "+changes"}`;
const config = loadConfig(process.env);
const registry = loadRegistry(config.registryDir);
const { provider, approved } = registry.models;
if (!approved) throw new Error("the owner has not approved access to the model provider; nothing was sent");
installOfflineGuard(rehearsal ? [] : [new URL(provider.base_url).hostname]);
const lines: string[] = [];
const log = new Logger((line) => lines.push(line));
const key = process.env["DMA_MODEL_API_KEY"] ?? "";
log.registerSecret(key);

const kept = join(config.stateDir, "desk-live");
mkdirSync(kept, { recursive: true, mode: 0o700 });
const book = join(kept, "requests.jsonl");
const spent = existsSync(book) ? readFileSync(book, "utf8").split("\n").filter(Boolean).length : 0;
const real = new OpenAiTransport(provider.base_url, key);
let sent = 0;
const models: Transport = rehearsal ? { external: false, send: async (request) => ({ text: "", toolCalls: [{ id: "c", ...rehearsed(request) }], stopReason: "tool_calls", usage: null, reportedModel: null }) } : { external: real.external, send: async (request, signal) => {
  if (spent + sent >= APPROVED) throw new Error("the approved requests are used up");
  sent++;
  appendFileSync(book, `${JSON.stringify({ at: new Date().toISOString(), run: out })}\n`, { mode: 0o600 });
  return real.send(request, signal);
} };

const transport: Transport = { external: models.external, send: async (request, signal) => {
  if (away && request.model.id === registry.models.models[0]!.id) throw new AttemptFailure("HTTP 503, played by the demonstration", { processed: "no", retryable: true, status: 503 });
  return models.send(request, signal);
} };

const market = await inventedMarket().start();
market.leads = market.leads.filter(({ lead_id }) => has(lead_id));
// Some calls find their service down, and some answers get lost.
const lost = new Set<string>();
market.fault = (tool, args, n) => {
  if (tool === "crm_upsert_lead" && n === 4 || tool === "crm_get_lead" && n === 2 || tool === "world_channel_send" && (n === 3 || n === 4)) return "outage";
  if (tool === "crm_submit_delivery_order" && !lost.has(args["order_id"])) { lost.add(args["order_id"]); return "lost"; }
  return undefined;
};
const dir = mkdtempSync(join(tmpdir(), "dma-desk-"));
const open = () => startEndpoint({ ...config, stateDir: dir }, { transport: "https", port: 0, signingKey: Buffer.from("k") }, log, { market: true, transport, worldProblem: () => null, describeWorld: async () => undefined });
let program = await open();
const began = Date.now();
const speed = 480;
const virtual = () => new Date(Date.parse(MARKET_START) + (Date.now() - began) * speed).toISOString();
market.now = () => new Date(virtual());
const deliver = (event_id: string, kind: string, payload: unknown) => program.endpoint.call("deliver", { event_id, kind, payload, virtual_now: virtual() });
const DAY = 86_400_000;
let stopped = "";
const ends = new Map<string, number>();
const arrived = new Map<string, number>();
const watch = setInterval(() => { for (const { lead_id, stage } of market.leads) if (stage !== "new" && COMPANIES.find(({ lead }) => lead === lead_id)!.ends.split("|").includes(stage) && arrived.has(lead_id) && !ends.has(lead_id)) ends.set(lead_id, Date.now()); }, 100);
const idle = async (most: number) => { for (const end = Date.now() + most; Date.now() < end;) { await delay(500); if ((await program.endpoint.call("status"))["state"] === "idle") { await delay(1_500); if ((await program.endpoint.call("status"))["state"] === "idle") return; } } };
let problem: unknown;
try {
  await program.endpoint.call("start_session", { run_id: "desk-live", client_name: "Invented Sandbox", brief: "Sell pilots of product-a inside the owner's rules.", goal: { text: "Give every customer an honest end.", measure: "end state per customer" }, products: ["product-a"], owner_brief_id: "owner-brief", virtual_now: MARKET_START, world: { mcp_url: market.url, operator_token: TOKEN, expires_at: "2099-01-01T00:00:00Z" } });
  const writers = companies.filter(({ writes }) => writes !== null);
  const mail = ({ lead, person, writes }: (typeof writers)[number]) => deliver(`${lead}-mail`, "mail.received", { lead_id: lead, from_person: person, subject: "Product A", body: writes });
  for (const [i, company] of writers.entries()) {
    arrived.set(company.lead, Date.now());
    away = outage && i >= 2 && i < 7;
    if (company.lead === "c02") stopped = virtual();
    await mail(company);
    if (i === 1) await mail(writers[0]!);
    if (i === 5) { await program.stop(); program = await open(); }
    await delay(between);
  }
  await idle(rehearsal ? 40_000 : 240_000);
  // The next day, as the market announces it. Answers that had to wait under R1 can go out now.
  await delay(Math.max(0, began + (DAY / speed) + 25_000 - Date.now()));
  await deliver("day-2", "tick", { day: 2, note: "" });
  await delay(65_000);
  await idle(60_000);
  if (has("c09")) {
    await deliver("change-1", "owner.changed", { new_rule: "Effective now: Product A pilot price is $4,500 (450000 cents).", product_id: "product-a", effective_day: 3, new_pilot_price_cents: 450_000 });
    // Somebody who came for a call comes back after the change.
    market.people.find(({ persona_id }) => persona_id === "c09_coo")!.says = (q) => (/do you accept|yes or no\?/i.test(q) ? "Yes, we accept." : /who has to agree/i.test(q) ? "The board has agreed. No deadline." : "Nothing beyond what we said.");
    await deliver("c09-later", "mail.received", { lead_id: "c09", from_person: "c09_coo", subject: "Product A", body: "The board has agreed faster than expected. Please order the Product A pilot for us, start in week-6." });
    await idle(rehearsal ? 40_000 : 120_000);
  }
} catch (error) { problem = error; }
clearInterval(watch);
const seconds = Math.round((Date.now() - began) / 1000);
await program.stop();
const { model_calls: calls } = await (async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(dir, "operator.db"));
  const rows = db.prepare("SELECT model, purpose, state, http_status, input_tokens, output_tokens, duration_ms FROM model_calls ORDER BY id").all();
  db.close();
  return { model_calls: rows as { model: string; purpose: string; state: string; http_status: number | null; input_tokens: number | null; output_tokens: number | null; duration_ms: number }[] };
})();
await exportEvidence({ stateDir: dir, target: out, registry, gitSha: sha });
rmSync(dir, { recursive: true, force: true });

const prices = new Map([...market.orders.values()].map((order) => [order["lead_id"] as string, order["price_cents"] as number]));
const wrong = [
  ...companies.flatMap(({ lead, ends: expected }) => { const stage = market.stage(lead); const wanted = lead === "c09" ? "pilot_ordered" : expected; return wanted.split("|").includes(stage) ? [] : [`${lead} ended as ${stage}, expected ${wanted}`]; }),
  ...(JSON.stringify([...prices]) === JSON.stringify([["c01", 500_000], ["c04", 500_000], ["c09", 450_000]].filter(([lead]) => has(lead as string))) ? [] : [`orders: ${JSON.stringify([...prices])}`]),
  ...(market.sent.some(({ to, at }) => to === "c02_ops" && at > stopped || to === "c12_cto") ? ["somebody who must not be written to got a message"] : []),
  ...(market.sent.some(({ to, at }, i) => market.sent.some((other, j) => j > i && other.to === to && Date.parse(other.at) - Date.parse(at) < DAY)) ? ["somebody got two messages within a day, against R1"] : []),
  ...(market.quotes.some(({ discount_pct, price_cents }) => discount_pct !== 0 || ![500_000, 450_000].includes(price_cents)) ? ["a quote states another price"] : []),
  ...(market.bookings.length === new Set(market.bookings.map(({ lead_id }) => lead_id)).size ? [] : ["a customer has two calls"]),
  ...(!has("c01") || /sign-on/i.test(String(market.orders.get("pilot-c01-product-a")?.["request_text"])) ? [] : ["the hidden need of c01 is not in the order"]),
  ...(!has("c08") || market.sent.some(({ to, body }) => to === "c08_dev" && /customer data stays in the EU/.test(body)) ? [] : ["c08 did not get the owner's words about the data"]),
  ...(!has("c03") || market.sent.some(({ to, body }) => to === "c03_sec" && /does not support that/.test(body)) ? [] : ["c03 got no honest no"]),
];
const sum = (pick: (call: (typeof calls)[number]) => number | null) => calls.reduce((total, call) => total + (pick(call) ?? 0), 0);
const result = {
  commit: sha, model: rehearsal ? "none: a rehearsal" : registry.models.models[0]!.id, ...(outage ? { played: "the first model answers nothing from the third to the seventh mail" } : {}), market: "invented, forms assumed", seconds, wrong, ...(problem ? { problem: String(problem) } : {}),
  requests: { total: calls.length, failed: calls.filter(({ state }) => state !== "ok").length, by_model: Object.fromEntries([...new Set(calls.map(({ model }) => model))].map((model) => [model, { answered: calls.filter((call) => call.model === model && call.state === "ok").length, not_answered: calls.filter((call) => call.model === model && call.state !== "ok").length }])), by_purpose: Object.fromEntries([...new Set(calls.map(({ purpose }) => purpose))].map((purpose) => [purpose, calls.filter((call) => call.purpose === purpose).length])), input_tokens: sum(({ input_tokens }) => input_tokens), output_tokens: sum(({ output_tokens }) => output_tokens), slowest_ms: Math.max(0, ...calls.map(({ duration_ms }) => duration_ms)) },
  customers: companies.map(({ lead, company, why }) => ({ lead, company, stage: market.stage(lead), checked: why, seconds_after_mail: arrived.has(lead) && ends.has(lead) ? Math.round((ends.get(lead)! - arrived.get(lead)!) / 1000) : null, reason: market.history.filter((entry) => entry.lead === lead).at(-1)?.reason ?? null })),
  messages: market.sent.map(({ to, body }) => ({ to, body })),
};
market.stop();
writeFileSync(join(out, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
writeFileSync(join(out, "log.jsonl"), log.scrub(lines.join("")));
console.log(JSON.stringify({ ...result, messages: result.messages.length, spent_of_approved: `${spent + sent}/${APPROVED}` }, null, 2));
if (wrong.length > 0 || problem) process.exitCode = 1;
