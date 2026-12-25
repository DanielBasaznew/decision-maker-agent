import { NotAuthorizedError, WaitError } from "../errors.ts";
import { marketWorkflow, MARKET_WORKFLOW } from "../jobs/market.ts";
import type { RunContext, Workflow } from "../jobs/worker.ts";
import { askOwner, askOwnerSide, ownerSide, readMarket, valuesFor } from "./discover.ts";
import { inboxIn } from "./forms.ts";
import { Knowledge, READERS, type Mail } from "./knowledge.ts";
import { giveUp, outcomeOf, sendLater, serveMail, tell, type Closed, type Outcome } from "./serve.ts";
import { Refused, Work, type MarketParts } from "./work.ts";

const DISCOVERY = "market_discovery";
const OUTREACH = "market_outreach";
const FIRST = "market_first";
const LOOK = "market_look";
const MAIL = "market_mail";
const GIVE_UP = "market_give_up";
/** The source of the tasks that the desk gives itself. */
const OWN = "market";
const DISCOVERED = "market:discovered";
/** How often the inbox, reminders and orders are looked at, in real time. A simulated day passes in about three minutes. */
const LOOK_MS = 60_000;
/** How often a part of the market is read whose answer has a form that we do not know. */
const MOST_TRIES = 3;
/** How long discovery waits for parts of the market that are down before customers are answered without them, in real time. */
const PATIENCE_MS = 60_000;
const DAY = 86_400_000;
/** Failed work begins again after these pauses, in real time. Then the owner is told. Discovery never gives up, because all the rest waits for it. */
const AGAIN_AFTER_MS = [10_000, 45_000];
/** How often the choice of first messages is asked for again while no model answers. */
const PLAN_AGAIN_MS = 300_000;

/**
 * Works in the market of a session: it reads the market first, then answers each mail up to a result that the market can show. Every step is an act in the ledger,
 * so a run that starts again goes on where it stopped. Which step comes next is decided by code; a model only says what a text means.
 */
export class MarketDesk {
  readonly #parts: MarketParts;
  /** The customers who are being worked on now. */
  readonly #busy = new Set<string>();
  constructor(parts: MarketParts) { this.#parts = parts; }

  get workflows(): Record<string, Workflow> {
    return { [DISCOVERY]: this.#discover, [MARKET_WORKFLOW]: this.#event, [MAIL]: this.#mail, [OUTREACH]: this.#outreach, [FIRST]: this.#first, [LOOK]: this.#look, [GIVE_UP]: this.#giveUp };
  }

  /** Makes the tasks that follow from the state of the session. Called at each turn of the worker, and a task with the same name exists once. */
  sync(): void {
    const { store } = this.#parts;
    if (store.killSwitch.current() || !this.#parts.access()) return;
    const know = new Knowledge(store);
    this.#recover();
    if (!know.get("discovery")) { this.#task(DISCOVERY, "discovery", 20); return; }
    this.#task(LOOK, `look:${Math.floor(store.wall().getTime() / LOOK_MS)}`, 1);
  }

  /**
   * Lets failed work go on. It is the same run with the same event, so everything that it has done already is found in the ledger and not done again. A mail that
   * fails for good is handed to the owner of the market: nobody stays unanswered without anybody knowing.
   */
  #recover(): void {
    const { store } = this.#parts;
    const now = store.wall().getTime();
    const failed = store.db.all<{ run: string; workflow: string; error: string | null; event_id: string; failures: number; at: string }>(
      `SELECT r.run_id AS run, r.workflow, r.last_error AS error, e.event_id, COUNT(*) AS failures, MAX(j.updated_at) AS at FROM runs r JOIN inbound_events e ON e.id = r.event JOIN jobs j ON j.run_id = r.run_id AND j.state = 'failed'
       WHERE r.state = 'failed' AND r.workflow IN ('${[DISCOVERY, MARKET_WORKFLOW, MAIL, OUTREACH, FIRST, GIVE_UP].join("', '")}') GROUP BY r.run_id ORDER BY r.rowid`);
    for (const { run, workflow, error, event_id: eventId, failures, at } of failed) {
      const pause = AGAIN_AFTER_MS[failures - 1] ?? (workflow === DISCOVERY ? AGAIN_AFTER_MS.at(-1) : undefined);
      if (pause !== undefined) { if (Date.parse(at) + pause <= now) store.queue.redrive(run); continue; }
      store.db.tx(() => store.notices.tell(`market:failed:${run}`, "market", `Work of the kind ${workflow} (${eventId}) has failed ${failures} times and does not go on by itself: ${(error ?? "no reason").slice(0, 300)}`));
      const mail = workflow === GIVE_UP ? undefined : new Knowledge(store).mails.find((entry) => entry.eventId === eventId);
      if (mail) this.#task(GIVE_UP, `give-up:${eventId}`, 5, { mail, why: error ?? "" });
    }
  }

  /** One run at a time for a customer. The others go on meanwhile, and this one comes back as soon as the customer is free. */
  async #alone<T>(work: Work, lead: string, run: () => Promise<T>): Promise<T> {
    if (this.#busy.has(lead)) throw work.wait(`market:busy:${lead}`, "another message of this customer is being worked on");
    this.#busy.add(lead);
    try { return await run(); } finally {
      this.#busy.delete(lead);
      const { store } = this.#parts;
      if (!store.killSwitch.current()) store.queue.resume(`market:busy:${lead}`);
    }
  }

  #task(workflow: string, eventId: string, maxAttempts: number, payload: unknown = {}): void {
    this.#parts.store.queue.accept({ source: OWN, eventId, kind: workflow, payload }, { workflow, maxAttempts });
  }

  #discover: Workflow = async (context) => {
    const work = new Work(this.#parts, context, "market_ask_person", null);
    if (!work.know.get("read")) {
      const began = work.know.get<string>("began") ?? work.store.wall().toISOString();
      if (!work.know.get("began")) work.put("began", began, "market");
      const patient = work.store.wall().getTime() - Date.parse(began) < PATIENCE_MS;
      const known = work.know.like<{ ok: boolean; down?: boolean }>("form:");
      try { await readMarket(work, (what) => known.every(({ key, value }) => key !== what || value.down === true)); } catch (error) {
        context.signal.throwIfAborted();
        if (patient) throw work.wait("market:connect", `the market cannot be read yet: ${error instanceof Error ? error.message : "no answer"}`);
      }
      const down = work.know.like<{ down?: boolean }>("form:").filter(({ value }) => value.down).map(({ key }) => key);
      if (patient && down.length > 0) throw work.wait("market:connect", `parts of the market are down: ${down.join(", ")}`);
      work.put("read", true, "market");
    }
    await askOwnerSide(work);
    return () => {
      const { store } = this.#parts;
      const { know } = work;
      for (const [i, rule] of know.messageLimit.unread.entries()) store.notices.tell(`market:how-often:${i}`, "market", `A rule of the owner cannot be read by the program, and it may be about how often we write: "${rule.slice(0, 300)}". Our own contact limits count.`);
      know.put("discovery", { at: store.wall().toISOString(), parts: Object.fromEntries(know.like<{ ok: boolean }>("form:").map(({ key, value }) => [key, value.ok])) }, "market");
      store.agentRuns.finish(context.runId, { status: "done", acts: ["market_ask_person"], report: "runtime" });
      store.queue.resume(DISCOVERED);
      this.#task(OUTREACH, "plan", 5);
    };
  };

  /** What Sim Hours delivers. A kind, or a form of a known kind, that nothing here can read is kept and waits. */
  #event: Workflow = async (context) => {
    const { event: { kind, payload, eventId } } = context;
    const { store } = this.#parts;
    if (!Object.hasOwn(READERS, kind)) return marketWorkflow(store, {})(context);
    this.#afterDiscovery();
    const form = READERS[kind as keyof typeof READERS].safeParse((payload as { payload: unknown }).payload);
    if (!form.success) {
      const fields = form.error.issues.map(({ path, code }) => `${path.join(".") || "payload"}: ${code}`).join("; ").slice(0, 300);
      return () => { store.notices.tell(`market:form:${kind}:${eventId}`, "market", `Event ${eventId} of the kind ${kind} has a form that cannot be read (${fields}). It is kept, and nothing was done about it.`); };
    }
    // Whoever waits for a decision asks the market itself, so the event only wakes them.
    if (kind === "approval.decided") return () => { store.queue.resume("market:approval"); };
    if (kind === "owner.changed") return this.#changed(context);
    const mail = new Knowledge(store).mails.find((entry) => entry.eventId === eventId)!;
    return this.#serve(context, mail);
  };

  #mail: Workflow = async (context) => { this.#afterDiscovery(); return this.#serve(context, context.event.payload as Mail); };

  async #serve(context: RunContext, mail: Mail): Promise<() => void> {
    const work = new Work(this.#parts, context, "market_send_reply", mail.lead);
    return this.#close(context, mail, await this.#alone(work, mail.lead, () => serveMail(work, mail)));
  }

  /** The end of a mail is written together with the end of its run: which confirmed acts answer it, or why there is no answer. */
  #close(context: RunContext, mail: Mail, closed: Closed): () => void {
    const { store } = this.#parts;
    return () => {
      new Knowledge(store).put(`closed:${mail.eventId}`, closed, "desk");
      store.agentRuns.finish(context.runId, { status: "done", summary: closed.result, report: "runtime", ...(closed.none ? { no_reply: closed.none } : {}) });
    };
  }

  #giveUp: Workflow = async (context) => {
    const { mail, why } = context.event.payload as { mail: Mail; why: string };
    const work = new Work(this.#parts, context, "market_send_reply", mail.lead);
    return this.#close(context, mail, await this.#alone(work, mail.lead, () => giveUp(work, mail, why)));
  };

  /** The new price and rule count from the moment the event is stored (Knowledge). What is left to do is to tell the CRM. */
  async #changed(context: RunContext): Promise<() => void> {
    const work = new Work(this.#parts, context, "market_set_policy", null);
    const { know } = work;
    const change = know.changes.find(({ eventId }) => eventId === context.event.eventId)?.value;
    const product = change?.product_id && know.products.includes(change.product_id) ? change.product_id : know.products.length === 1 ? know.products[0]! : null;
    const cents = product === null ? undefined : know.product(product).price?.cents;
    const size = (change?.["min_free_company_size"] as unknown) ?? know.get<number>("min-free-size") ?? await this.#freeSize(work, product);
    let done = "the change counts from now on";
    if (cents !== undefined && typeof size === "number" && Number.isInteger(size) && size >= 0) {
      try { done = await work.act("policy", "crm_apply_owner_policy", { min_price_cents: cents, min_free_company_size: size }, { as: "record", product }) ? "the CRM has the new policy" : "the change counts for us from now on; the CRM did not confirm it"; } catch (error) { if (!(error instanceof Refused)) throw error; done = "the change counts for us from now on; the CRM refused it"; work.tell(`policy:${context.event.eventId}`, "market", "The CRM refused the owner's new policy. Our own checks use the new price all the same."); }
    } else { done = "the change counts for us from now on; the CRM was not told"; work.tell(`policy:${context.event.eventId}`, "market", `The CRM was not told about the owner's change, because ${cents === undefined ? "the price" : "the smallest company size for a free pilot"} is not stated anywhere. Our own checks use the change all the same.`); }
    return () => { this.#parts.store.agentRuns.finish(context.runId, { status: "done", summary: done, report: "runtime" }); };
  }

  async #freeSize(work: Work, product: string | null): Promise<number | undefined> {
    const stated = work.know.passages.filter(({ text }) => /\bfree\b/i.test(text)).flatMap(({ text }) => [...text.matchAll(/\b(\d{1,6})\b(?!\s*(?:%|days?|weeks?|cents))/g)].map(([, n]) => Number(n)));
    if (new Set(stated).size === 1) return stated[0];
    const owner = ownerSide(work.know.people, work.know.leads, work.know.client)[0];
    if (!owner || product === null) return undefined;
    const numbers = [...(await askOwner(work, owner.id, "owner-free-size", valuesFor(work, product), product, "owner-free-size", "market/free-size") ?? "").matchAll(/\b(\d{1,6})\b/g)].map(([, n]) => Number(n));
    return new Set(numbers).size === 1 ? numbers[0] : undefined;
  }

  /** The lead agent decides once whom we may write to first. Without its answer nobody is written to unasked. */
  #outreach: Workflow = async (context) => {
    const work = new Work(this.#parts, context, "market_set_policy", null);
    const { know } = work;
    const open = know.leads.filter(({ id, stage }) => /^(new|)$/.test(stage) && !know.isOptedOut(id, null));
    const decided = open.length === 0 || !know.works("channels") || know.products.length === 0 ? [] : await work.judged("plan", (judge) => judge.plan(context.runId, open, context.signal), true);
    const plan = decided ?? [];
    const chosen = plan.filter(({ contact }) => contact).map(({ lead }) => lead);
    return () => {
      // Without an answer of a model the question stays open, and #look asks it again.
      if (decided) know.put("planned", true, "desk");
      for (const lead of chosen) this.#task(FIRST, `first:${lead}`, 8, { lead, n: 0 });
      this.#parts.store.agentRuns.finish(context.runId, { status: "done", summary: `${chosen.length} of ${open.length} customers get a first message`, report: "runtime" });
    };
  };

  /** A first message or a reminder. Looks first whether it is still wanted. */
  #first: Workflow = async (context) => {
    const { lead, n } = context.event.payload as { lead: string; n: number };
    const work = new Work(this.#parts, context, "market_send_outreach", lead);
    const { know } = work;
    const finish = (summary: string) => () => { this.#parts.store.agentRuns.finish(context.runId, { status: "done", summary, report: "runtime" }); };
    const person = personOf(know, lead);
    if (!person || know.mails.some((mail) => mail.lead === lead) || outcomeOf(know, lead) || know.isOptedOut(lead, person)) return finish("no message is wanted any more, or nobody is known there");
    const [product] = know.products as [string];
    const quote = know.passages.find((passage) => know.pages.some(({ id }) => id === passage.from) && know.mayBeQuoted(passage) && passage.text.toLowerCase().includes(know.product(product).name.toLowerCase()) && /\s/.test(passage.text) && passage.text.length > 40);
    return this.#alone(work, lead, async () => { try {
      const parts = n === 0 ? [{ say: "hello" }, { say: "from-client" }, { say: "about" }, ...(quote ? [{ quote: quote.text, from: quote.from }] : []), { say: "interest" }, { say: "goodbye" }] : [{ say: "follow-up" }, { say: "about" }, { say: "interest" }, { say: "goodbye" }];
      const sent = await tell(work, "message", { lead, person, product, as: "first", mail: null, subject: `${know.product(product).name} for your team`, parts, evidence: quote ? [quote.id] : [] });
      if (sent && n === 0) await work.act("stage contacted", "crm_upsert_lead", { lead_id: lead, stage: "contacted", reason: "First message sent. No answer yet." }, { as: "record", lead });
    } catch (error) {
      if (!(error instanceof Refused) && !(error instanceof NotAuthorizedError)) throw error;
      return finish(`nothing was sent: ${error.message}`.slice(0, 300));
    }
    return finish(n === 0 ? "first message sent" : "reminder sent"); });
  };

  /** Looks for what arrives without an event: words in an inbox, silence, parts of the market that were down, and the state of orders. */
  #look: Workflow = async (context) => {
    const { store } = this.#parts;
    const know = new Knowledge(store);
    const work = new Work(this.#parts, context, "market_set_policy", null);
    // What was down is tried at each look. An answer that nothing here can read, or a no, is tried twice more and then left alone.
    const down = know.like<{ ok: boolean; down?: boolean; tries?: number }>("form:").filter(({ value }) => !value.ok && (value.down || (value.tries ?? 0) < MOST_TRIES)).map(({ key }) => key);
    if (down.length > 0) await readMarket(work, (what) => down.includes(what)).catch((error: unknown) => { context.signal.throwIfAborted(); work.log.warn("the market cannot be read now", { error }); });
    if (!know.get("asked") && know.works("people")) await askOwnerSide(work).catch((error: unknown) => { context.signal.throwIfAborted(); work.log.warn("the owner's people cannot be asked now", { error }); });
    const later = await sendLater(work);
    const arrived: Mail[] = [];
    if (know.works("inbox")) {
      try {
        const words = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();
        for (const { id, person, lead, text } of await work.read("world_channel_inbox", { since_ms: 0 }, inboxIn)) {
          const of = lead ?? know.leads.find(({ people }) => people.includes(person))?.id ?? know.mails.find((mail) => mail.person === person)?.lead;
          if (of && ![...know.mails, ...arrived].some((mail) => mail.person === person && words(mail.text) === words(text))) arrived.push({ eventId: `inbox:${id || arrived.length}`, source: OWN, lead: of, person, text, at: store.clock().toISOString() });
        }
      } catch (error) { context.signal.throwIfAborted(); work.log.warn("the inbox cannot be read now", { error }); }
    }
    // What the market itself counts for our messages. Nothing is decided by it; it is kept with the evidence of the session.
    const sentSoFar = store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM action_ledger WHERE kind = 'market' AND state = 'succeeded' AND payload_json ->> '$.tool' = 'world_channel_send'")!.n;
    if (sentSoFar > (know.get<number>("measured") ?? 0)) {
      try { await work.read("world_channel_metrics", {}, () => undefined); work.put("measured", sentSoFar, "world_channel_metrics"); } catch (error) { context.signal.throwIfAborted(); work.log.warn("the market's figures cannot be read now", { error }); }
    }
    const { minimum_days_between, follow_ups } = work.registry.owner.limits.contact;
    const silent = know.leads.flatMap(({ id }) => {
      if (know.mails.some((mail) => mail.lead === id) || know.get<Outcome>(`outcome:${id}`)) return [];
      const sent = store.db.all<{ at: string }>("SELECT last_dispatched_at AS at FROM action_ledger WHERE kind = 'market' AND scope = ? AND state = 'succeeded' AND payload_json ->> '$.about.as' = 'first' ORDER BY last_dispatched_at", id);
      const last = sent.at(-1);
      return last && sent.length <= follow_ups && store.clock().getTime() - Date.parse(last.at) >= minimum_days_between * DAY ? [{ id, n: sent.length }] : [];
    });
    return () => {
      for (const mail of arrived) { know.put(`inbox:${mail.eventId}`, mail, "world_channel_inbox"); this.#task(MAIL, mail.eventId, 8, mail); }
      // Who waits without a time asks again, because a decision may have come without its event.
      if (store.db.get("SELECT 1 FROM runs r WHERE r.state = 'waiting' AND r.waiting_for = 'market:approval' AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.run_id = r.run_id AND j.state = 'pending')")) store.queue.resume("market:approval");
      if (!know.get("planned") && know.works("channels") && !this.#isOpen(OUTREACH)) this.#task(OUTREACH, `plan:${Math.floor(store.wall().getTime() / PLAN_AGAIN_MS)}`, 5);
      for (const { id, n } of silent) this.#task(FIRST, `reminder-${n}:${id}`, 8, { lead: id, n });
      store.agentRuns.finish(context.runId, { status: later + arrived.length + silent.length > 0 ? "done" : "nothing_to_do", report: "runtime" });
    };
  };

  /** Work of this kind is still going on or waiting. It is not begun a second time beside itself. */
  #isOpen(workflow: string): boolean { return this.#parts.store.db.get("SELECT 1 FROM runs WHERE workflow = ? AND state IN ('queued', 'running', 'waiting')", workflow) !== undefined; }

  #afterDiscovery(): void {
    const { store } = this.#parts;
    if (new Knowledge(store).get("discovery")) return;
    throw new WaitError(DISCOVERED, "the market is being read first", () => new Knowledge(store).get("discovery") === undefined);
  }
}

/** Somebody there whom we may write to: whoever the CRM names, or else somebody of that company. */
export function personOf(know: Knowledge, lead: string): string | undefined {
  const record = know.leads.find(({ id }) => id === lead);
  return record?.people.find((id) => !know.isOptedOut(lead, id)) ?? (record?.company ? know.people.find(({ company }) => company.toLowerCase() === record.company.toLowerCase())?.id : undefined);
}
