// An invented sales conversation, for the tests and for the recorded evidence. No person or company in it is real.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Memory } from "../../src/memory/memory.ts";
import type { MemoryWrite } from "../../src/memory/schema.ts";
import { AgentSession } from "../../src/memory/session.ts";
import { loadRegistry, type Registry } from "../../src/registry/load.ts";
import { actionId } from "../../src/store/actions.ts";
import { Store } from "../../src/store/store.ts";

const DAY = 86_400_000;
const TOPICS = ["our build pipeline", "the staging database", "how releases are reviewed", "the payment integration", "test data", "on-call duty", "the mobile client", "error budgets"];

export class Scenario {
  readonly dir: string;
  readonly path: string;
  now = Date.parse("2027-01-04T08:00:00Z");
  store: Store;
  registry: Registry;
  memory: Memory;
  /** Real time, for jobs, leases and quotas. undefined: the clock of this computer. */
  wall: number | undefined;
  /** Added to this computer's clock. */
  ahead = 0;
  #sequence = 0;

  /** dir: a folder to keep, for example one that several processes use. Without it, a temporary one. */
  constructor(registry = loadRegistry("registries"), dir = mkdtempSync(join(tmpdir(), "dma-memory-"))) {
    this.dir = dir;
    this.path = join(dir, "agent.db");
    this.registry = registry;
    this.store = this.connect();
    this.memory = new Memory(this.store, registry);
    // A kept folder goes on where it stopped.
    const last = this.store.db.get<{ n: number; at: string | null }>("SELECT COUNT(*) AS n, MAX(received_at) AS at FROM inbound_events")!;
    this.#sequence = last.n;
    if (last.at) this.now = Date.parse(last.at) + 3_600_000;
  }

  /** One more connection to the same database, as another process has. The caller closes it. */
  connect(): Store {
    return new Store(this.path, () => new Date(this.now), () => new Date(this.wall ?? Date.now() + this.ahead));
  }

  /** Closes and opens the database, as a restart does. */
  reopen(registry = this.registry): void {
    this.store.close();
    this.registry = registry;
    this.store = this.connect();
    this.memory = new Memory(this.store, registry);
  }

  session(agentId: string, prospect: string | null = "larch-labs"): AgentSession {
    return new AgentSession(this.memory, { agentId, prospect });
  }

  /** An event of any kind. Returns the source that an entry can cite. */
  event(source: string, payload: unknown): { event: { source: string; eventId: string } } {
    const eventId = `e${++this.#sequence}`;
    this.now += 60_000;
    this.store.queue.accept({ source, eventId, kind: "message", payload }, { workflow: "test", maxAttempts: 3 });
    return { event: { source, eventId } };
  }

  /** A message from a prospect, recorded word for word. */
  reply(text: string, person: string | null = "ada", prospect = "larch-labs") {
    const source = this.event("mail", { prospect, person, text });
    const entry = this.memory.recordReply("mail", source.event.eventId);
    return { source, entry };
  }

  owner(text: string) {
    return this.event("owner", { text });
  }

  /** A message of ours that the ledger records as delivered. */
  send(text: string, person: string | null = "ada", prospect = "larch-labs"): { action: string } {
    return this.act("message", { person, text }, prospect);
  }

  act(kind: "message" | "approval_request" | "pilot_order", payload: unknown, prospect = "larch-labs", service = "mail"): { action: string } {
    const { actions, queue } = this.store;
    const key = `act-${++this.#sequence}`;
    const { runId } = queue.accept({ source: "test", eventId: key, kind: "tick", payload: {} }, { workflow: "test", maxAttempts: 3 });
    this.now += 60_000;
    this.store.db.tx(() => {
      const { action_id: id } = actions.record(runId, { kind, scope: prospect, key, service, payload, registryVersions: { owner: "1.0.0" } });
      actions.begin(id, "pending", `lease-${key}`, actions.get(id)!.request_sha256);
      actions.succeeded(id, 1, { externalId: `ext-${key}` }, "confirmed");
    });
    return { action: actionId(kind, prospect, key) };
  }

  commit(key: string, text: string, due: string | null, source: MemoryWrite["source"], more: Partial<MemoryWrite> = {}, status: "open" | "fulfilled" | "cancelled" = "open") {
    return this.session("conversation").write({ kind: "commitment", key, value: { by: "us", text, due, status, product: { id: "delivery-harness", version: "1.0.0" } }, source, confidence: "confirmed", ...more });
  }

  nextDay(days = 1): void { this.now += days * DAY; }

  remove(): void {
    this.store.close();
    rmSync(this.dir, { recursive: true, force: true });
  }

  /** What is known about two prospects after a few days, and what the owner has said. */
  seed(): this {
    const { source } = this.reply("Hi, we are twelve people. We lose about two days a week to flaky releases. Could you tell me more?");
    const research = this.session("research");
    research.write({ kind: "fact", key: "team-size", value: { text: "Twelve people", important: true }, source, confidence: "confirmed" });
    research.write({ kind: "fact", key: "problem", value: { text: "Loses about two days a week to flaky releases", important: true }, source, confidence: "confirmed" });
    research.write({ kind: "question", key: "decider", value: { text: "Who decides about the budget?", priority: "required", status: "open" }, source, confidence: "inferred" });
    this.session("conversation").write({ kind: "preference", key: "channel", person: "ada", value: { text: "short mails in the morning" }, source, confidence: "confirmed" });
    this.session("conversation").write({ kind: "objection", key: "supervision", value: { text: "Worried about running it without supervision", status: "open" }, source, confidence: "confirmed" });
    const promise = this.send("Thank you. We will send you the sandbox checklist by 2027-01-15.");
    this.commit("checklist", "Send the sandbox checklist", "2027-01-15", promise);

    const other = this.reply("Brine here. Our secret project is called Halibut and our budget is $900.", "bo", "brine-works");
    this.session("research", "brine-works").write({ kind: "fact", key: "project", value: { text: "Project Halibut", important: true }, source: other.source, confidence: "confirmed" });
    this.session("conversation", "brine-works").write({ kind: "commitment", key: "halibut-plan", value: { by: "us", text: "Send the Halibut plan", due: "2027-01-05", status: "open", product: null }, source: other.source, confidence: "confirmed" });

    const lead = this.session("lead", null);
    lead.write({ kind: "owner_answer", key: "regulated-industries", value: { question: "May we approach hospitals?", answer: "No, not before the summer." }, source: this.owner("No hospitals before the summer."), confidence: "confirmed" });
    lead.write({ kind: "style_note", key: "tone", value: { text: "No exclamation marks. Sign with the first name." }, source: this.owner("No exclamation marks, please."), confidence: "confirmed" });
    lead.write({ kind: "risk", key: "few-replies", value: { text: "Only two teams have replied so far", status: "open" }, source: this.owner("How many replies?"), confidence: "confirmed" });
    this.session("pilot").write({
      kind: "pilot_specification", key: "pilot", source, confidence: "confirmed",
      value: { product: { id: "delivery-harness", version: "1.0.0" }, scope: "Release checks for one repository", agreed_on: "2027-01-04", missing: ["customer's signature"] },
    });
    this.act("approval_request", { subject: "pilot" }, "larch-labs", "approvals");
    this.act("pilot_order", { product: "delivery-harness" }, "larch-labs", "delivery");
    return this;
  }

  /** The customer agrees to the pilot in a message of their own, and the specification has nothing missing any more. */
  agree(prospect = "larch-labs", product = "delivery-harness", person = "ada") {
    const { source } = this.reply("We agree to the pilot as you described it. Please go ahead.", person, prospect);
    const pilot = this.session("pilot", prospect);
    const old = pilot.read("operational", ["pilot_specification"])[0];
    const value = { product: { id: product, version: this.registry.product(product).version }, scope: "Release checks for one repository", agreed_on: new Date(this.now).toISOString().slice(0, 10), missing: [] };
    pilot.write({ kind: "pilot_specification", key: "pilot", value, source, confidence: "confirmed", ...(old ? { replaces: old.id } : {}) });
    meets(this.memory, product, source, prospect);
    return source.event;
  }

  /** Adds turns about nothing in particular, two a day. */
  chat(turns: number): this {
    for (let i = 0; i < turns; i++) {
      const topic = TOPICS[i % TOPICS.length]!;
      if (i % 2 === 0) this.reply(`Some more background on ${topic}. It grew over several years, three people know it well, and nobody has written it down. Number ${i} on my list, no hurry at all. It is mostly interesting for later, once the basics are clear to everyone here.`);
      else this.send(`Thanks for the details on ${topic}. That helps to understand how your team works today. Note ${i}: nothing is needed from your side now. Most teams of your size describe something similar, so this is a familiar starting point.`);
      if (i % 2 === 1) this.nextDay();
    }
    return this;
  }
}

/** The customer has told us everything that an order of this product needs, and it fits. */
export function meets(memory: Memory, product: string, source: { event: { source: string; eventId: string } }, prospect: string): void {
  const { registry } = memory;
  const known = new Set(memory.entries({ prospect, kinds: ["finding"] }).map(({ key }) => key));
  for (const { fact, fits, weight } of registry.discovery.products.find((entry) => entry.product === product)!.criteria) {
    if (weight === "preferred" || known.has(fact)) continue;
    const answer = "is" in fits ? fits.is : String("at_least" in fits ? 2 * registry.product(product).pricing.pilot.amount : fits.min ?? fits.max);
    memory.write({ kind: "finding", key: fact, value: { answer, quote: `invented answer about ${fact}` }, source, confidence: "confirmed" }, { by: "research", prospect });
    known.add(fact);
  }
}
