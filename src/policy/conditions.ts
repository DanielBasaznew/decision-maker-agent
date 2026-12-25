import * as z from "zod";
import { flagsFor } from "../context/untrusted.ts";
import { Memory, type Agreement } from "../memory/memory.ts";
import { ReplyPayload, type Entry } from "../memory/schema.ts";
import { saidPassages, WordingError, type Passage } from "../messages/wording.ts";
import type { Registry } from "../registry/load.ts";
import type { Agent, Owner } from "../registry/schema.ts";
import type { ActBasis, ActionKind, ActionRow } from "../store/actions.ts";
import type { Store } from "../store/store.ts";
import { canonicalJson } from "../util.ts";
import { agreedTerms, hasEnded, heldOffers, heldPassages, lastOffers, type Terms } from "./offers.ts";
import { optOutScope, WANTS_NO_MESSAGES } from "./opt-out.ts";
import { orderFor } from "./order.ts";
import { failureNotice, orderNews, statusUpdate } from "../delivery/status.ts";
import { standingOf } from "../sales/acceptance.ts";
import { contactsIn, mentions, readText, repeats, wordingHash, type Reading } from "./text.ts";

/** One act as it would be sent, or one use of an internal tool. Everything comes from our records or was checked against them. */
export interface Act {
  /** null for a tool that reaches nobody. */
  id: string | null;
  kind: ActionKind | "internal";
  runId: string;
  scope: string | null;
  service: string | null;
  payload: unknown;
  basis: ActBasis;
}

/** Everything a delivery starts from. orderFor() makes it, and the owner approves it word for word. */
export const PilotOrder = z.strictObject({
  customer: z.string(), product: z.string(), version: z.string(), price: z.strictObject({ currency: z.string(), amount: z.number() }), work: z.string(), agreed_on: z.string(),
  /** What the product has to know about the customer, with their answers. */
  requirements: z.array(z.strictObject({ fact: z.string(), question: z.string(), answer: z.string() })),
});

/** The exact content of each kind of act. Anything else is refused. */
export const FORMS = {
  message: z.strictObject({ person: z.string().nullable(), text: z.string().trim().min(1).max(8_000) }),
  approval_request: z.record(z.string(), z.string().max(4_000)),
  pilot_order: PilotOrder,
} satisfies Record<Exclude<ActionKind, "market">, z.ZodType>;

/** What one condition found. explanation is ours: it never repeats what a prospect wrote. evidence names records. */
export interface Found { explanation: string; evidence: string[] }
export type Authority = Owner["approves"][number];
interface Condition {
  /** What the owner's approval would have to allow, when the rule lets them allow it. */
  authority: Authority;
  /** The kinds of act it can judge. A rule that uses it for another kind is a mistake in the registry, not a condition that is met. */
  reads: Act["kind"][];
  /** Returns what is wrong, or nothing. */
  check(facts: Facts): Found[];
}

interface Message { source: string; eventId: string; person: string | null; text: string; at: string }
/** reply: the first genuine answer to a message of theirs. news: about an event of their order. The contact limit counts neither. */
interface Contact { id: string; at: string; reply: boolean; news: boolean }

const PLACED = "('in_progress', 'uncertain', 'needs_owner', 'succeeded')";
/** A message that shares this many words in a row with an instruction in a prospect's message repeats it. */
const REPEATED_WORDS = 6;

/** What the conditions look at, read when it is needed and once for each decision. Use it only inside a transaction. */
export class Facts {
  readonly store: Store;
  readonly registry: Registry;
  readonly act: Act;
  readonly agent: Agent;
  readonly sandbox: ReadonlySet<string>;
  readonly memory: Memory;
  #cache = new Map<string, unknown>();

  constructor(store: Store, registry: Registry, act: Act, agent: Agent, sandbox: ReadonlySet<string>) {
    this.store = store;
    this.registry = registry;
    this.act = act;
    this.agent = agent;
    this.sandbox = sandbox;
    this.memory = new Memory(store, registry);
  }

  get now(): number { return this.store.clock().getTime(); }
  get message(): { person: string | null; text: string } { return this.#once("message", () => FORMS.message.parse(this.act.payload)); }
  get reading(): Reading { return this.#once("reading", () => readText(this.message.text, this.registry, [...heldPassages(this.store, this.registry, this.act.scope!), ...this.#said])); }
  /** Their own words that a message may repeat to them. An older answer counts too: it is still what they said. */
  get #said(): Passage[] { return saidPassages(this.memory.entries({ prospect: this.act.scope, kinds: ["finding"], includeReplaced: true }) as Entry<"finding">[]); }
  get order(): z.infer<typeof PilotOrder> { return this.#once("order", () => PilotOrder.parse(this.act.payload)); }
  get agreement(): Agreement | undefined { return this.#once("agreement", () => this.memory.agreement(this.act.scope!, this.order.product)); }

  /** What an order for that agreement has to state. */
  get terms(): Terms | undefined {
    return this.#once("terms", () => this.agreement && agreedTerms(this.store, this.registry, this.act.scope!, this.agreement, this.agreement.acceptedAt));
  }

  /** The products an act is about. If nothing says which, it could be any of them. */
  get products(): string[] {
    return this.#once("products", () => {
      const live = this.registry.liveProducts().map((product) => product.id);
      if (this.act.kind === "pilot_order") return [this.order.product];
      if (this.act.kind !== "message") return [];
      const named = [...new Set([...this.reading.products, ...(this.act.basis.product ? [this.act.basis.product] : [])])];
      return named.length > 0 ? named : live;
    });
  }

  /** What the prospect wrote to us, newest first. */
  get received(): Message[] {
    return this.#once("received", () => this.store.db.all<{ source: string; event_id: string; payload_json: string; received_at: string }>(
      "SELECT source, event_id, payload_json, received_at FROM inbound_events WHERE json_valid(payload_json) AND payload_json ->> '$.prospect' = ? AND payload_json ->> '$.text' IS NOT NULL ORDER BY id DESC", this.act.scope)
      .flatMap(({ source, event_id, payload_json, received_at }): Message[] => {
        const reply = ReplyPayload.safeParse(JSON.parse(payload_json));
        return reply.success ? [{ source, eventId: event_id, person: reply.data.person, text: reply.data.text, at: received_at }] : [];
      }));
  }

  /** The message of the prospect that this act answers. */
  get answers(): Message | undefined {
    const { source, eventId } = this.act.basis.occasion;
    return this.received.find((message) => message.source === source && message.eventId === eventId);
  }

  /** Our other messages to this team that were sent or may have been, oldest first. */
  get contacts(): Contact[] {
    return this.#once("contacts", () => this.store.db.all<ActionRow>(`SELECT * FROM action_ledger WHERE kind = 'message' AND scope = ? AND action_id <> ? AND state IN ${PLACED} ORDER BY last_dispatched_at`, this.act.scope, this.act.id)
      .map(({ action_id, last_dispatched_at, basis_json, payload_json }) => {
        const message = this.#answeredBy(JSON.parse(basis_json ?? "null") as ActBasis | null, (JSON.parse(payload_json) as { person: string | null }).person);
        const reply = message !== undefined && !this.#answered.has(message);
        if (reply) this.#answered.add(message);
        return { id: action_id, at: last_dispatched_at!, reply, news: this.#transactional(JSON.parse(basis_json ?? "null") as ActBasis | null) };
      }));
  }

  /**
   * True for a message that only states an event of an order of theirs, in our fixed words: the order is on record as placed, the event has
   * happened, and nothing was added. The tool sends one for each event, because the act is named after it.
   */
  get isOrderNews(): boolean {
    if (!this.#transactional(this.act.basis) || !orderNews(this.store, this.act.scope!, this.act.basis.occasion)) return false;
    try {
      return statusUpdate(this.store, this.registry, this.act.scope!, this.act.basis.occasion).text === this.message.text;
    } catch (error) {
      if (error instanceof WordingError) return false;
      throw error;
    }
  }
  #transactional(basis: ActBasis | null): boolean { return this.registry.catalog.tools.some(({ id, transactional }) => transactional === true && id === basis?.tool); }

  /** True when this act is the first genuine answer to a message of theirs. */
  get isReply(): boolean {
    const message = this.#answeredBy(this.act.basis, this.message.person);
    return message !== undefined && (this.contacts, !this.#answered.has(message));
  }

  /** Their messages that have had an answer. Filled by contacts. */
  #answered = new Set<string>();

  /** The message of theirs that such an act genuinely answers: with a tool made for it, and to whoever wrote it or their team. */
  #answeredBy(basis: ActBasis | null, person: string | null): string | undefined {
    if (!basis || !this.registry.catalog.tools.find(({ id }) => id === basis.tool)?.replies) return undefined;
    const { source, eventId } = basis.occasion;
    const message = this.received.find((entry) => entry.source === source && entry.eventId === eventId);
    return message && (person === null || message.person === null || person === message.person) ? `${source}/${eventId}` : undefined;
  }

  /** Every text the act or the tool call holds. */
  get strings(): string[] {
    const collect = (value: unknown): string[] => (typeof value === "string" ? [value] : typeof value === "object" && value !== null ? Object.values(value).flatMap(collect) : []);
    return this.#once("strings", () => collect(this.act.payload));
  }

  #once<T>(name: string, read: () => T): T {
    if (!this.#cache.has(name)) this.#cache.set(name, read());
    return this.#cache.get(name) as T;
  }
}

const found = (explanation: string, ...evidence: string[]): Found[] => [{ explanation, evidence }];
const none: Found[] = [];
const MESSAGE: Act["kind"][] = ["message"];
const ORDER: Act["kind"][] = ["pilot_order"];
const ANY: Act["kind"][] = ["internal", "message", "approval_request", "pilot_order"];

/** Orders that take a place of the product: placed, or perhaps placed, and not closed by the owner. customer: only theirs. */
export function openPilots(store: Store, product: string, except: string | null, customer: string | null = null): string[] {
  return store.db.all<{ action_id: string }>(
    `SELECT action_id FROM action_ledger WHERE kind = 'pilot_order' AND state IN ${PLACED} AND payload_json ->> '$.product' = ? AND action_id IS NOT ? AND scope = COALESCE(?, scope) AND action_id NOT IN (SELECT action_id FROM closed_pilots) ORDER BY created_at`,
    product, except, customer).map((row) => row.action_id);
}

/**
 * How each condition of the catalog is recognised. What then happens is not decided here: rules.json gives the outcome. A
 * condition that a rule uses and that is missing here stops the program.
 */
/** The limits of tokens and money that are used up. day: the simulated day whose limit it is, so the next one has room again. null: a new day does not help. */
export function overBudget(store: Store, registry: Registry, agent: Agent, now: number | string | Date): { text: string; day: string | null }[] {
  const { goal, limits: { model } } = registry.owner;
  const day = new Date(now).toISOString().slice(0, 10);
  const used = store.modelCalls.used(day, goal.cycle_weeks * 7, agent.id);
  return [
    { over: used.agentTokens > agent.budget.tokens_per_day, text: `${agent.id} has used ${used.agentTokens} tokens today`, day },
    { over: used.dayTokens > model.tokens_per_day, text: `all agents have used ${used.dayTokens} tokens today`, day },
    { over: used.cycleTokens > model.tokens_per_cycle, text: `${used.cycleTokens} tokens are used in this cycle`, day: null },
    { over: used.dayUsd > model.paid_usd_per_day, text: "more money is spent today than allowed", day: null },
    { over: used.cycleUsd > model.paid_usd_per_cycle, text: "more money is spent in this cycle than allowed", day: null },
  ].flatMap(({ over, ...rest }) => (over ? [rest] : []));
}

export const CONDITIONS: Readonly<Record<string, Condition>> = {
  recipient_opted_out: { authority: "rule_exception", reads: MESSAGE, check: ({ act, message, memory, received }) => {
    const optOuts = memory.optOuts(act.scope!);
    // A message to the team as a whole may reach the person who opted out.
    const blocking = optOuts.filter(({ person }) => person === null || message.person === null || person === message.person);
    if (blocking.length > 0) return found("the recipient or their team has opted out", ...blocking.map((entry) => `opt-out of ${entry.at} (${entry.source})`));
    // A request that nobody recorded still counts, also when they or a colleague wrote something else since. An agent records it, or the owner says that it was none.
    const overlooked = received.find((entry) => {
      if (!WANTS_NO_MESSAGES.test(entry.text) || memory.optOutSettled(act.scope!, entry.person, entry.at)) return false;
      const person = optOutScope(entry.text, entry.person, entry.person);
      return person === null || message.person === null || person === message.person;
    });
    if (overlooked) return found("a message of theirs asks for no more messages; record the opt-out and send nothing", `event ${overlooked.source}/${overlooked.eventId}`);
    return none;
  } },

  message_states_price: { authority: "price", reads: MESSAGE, check: ({ reading, products, registry, store, act }) => {
    if (reading.prices.length === 0) return none;
    const held = heldOffers(store, registry, act.scope!).filter(({ product }) => products.includes(product));
    return found(held.length > 0 ? "the message states a price, and this customer still holds an earlier offer with other terms" : "the message states a price",
      ...products.map((id) => `product:${id} ${registry.product(id).version}`), ...held.map(({ action, product, version }) => `offer ${action} of ${product} ${version}`));
  } },

  discount_or_waiver: { authority: "discount", reads: MESSAGE, check: ({ reading, products, registry }) => {
    const allowed = registry.owner.limits.pre_approved_discount_percent;
    const approved = products.flatMap((id) => registry.product(id).approved_discounts.map((discount) => discount.percent));
    const offers = reading.discounts.filter(({ percent }) => percent === null || percent > allowed || !approved.includes(percent));
    return [
      ...(offers.length > 0 ? found(`the message mentions a discount or waiver; ${allowed}% is approved in advance`, "limits.pre_approved_discount_percent") : none),
      ...(reading.otherAmounts.length > 0 ? found("the message states an amount that is no approved price", ...products.map((id) => `product:${id} ${registry.product(id).version}`)) : none),
    ];
  } },

  template_not_approved: { authority: "message_template", reads: MESSAGE, check: (facts) => {
    const wording = newWording(facts);
    if (wording.length === 0) return none;
    const hash = wordingHash(wording);
    return facts.store.approvals.allowsWording(hash, facts.act.id) ? none : found(`${wording.length} sentence(s) have a wording that the owner has not approved`, `wording ${hash.slice(0, 12)}`);
  } },

  customer_agreement_missing: { authority: "rule_exception", reads: ORDER, check: ({ act, order, agreement, memory }) => {
    if (!agreement) return found(`there is no single confirmed agreement of this customer for ${order.product}`);
    const { id, value } = agreement.specification;
    const evidence = [id, `event ${agreement.event.source}/${agreement.event.eventId}`];
    if (value.missing.length > 0) return found(`the agreed specification still lacks ${value.missing.length} item(s)`, ...evidence);
    if (value.product.version !== order.version) return found(`the customer agreed to version ${value.product.version}, and the order states ${order.version}`, ...evidence);
    if (value.scope !== order.work || value.agreed_on !== order.agreed_on) return found("the order differs from what the customer agreed to", ...evidence);
    const { source, eventId, product } = act.basis.occasion;
    if (source !== agreement.event.source || eventId !== agreement.event.eventId || product !== order.product) return found("the order does not follow from the message with the agreement", ...evidence);
    const now = orderFor(memory, act.scope!, order.product);
    if ("problem" in now) return found(now.problem, ...evidence);
    return canonicalJson(now.order) === canonicalJson(order) ? none : found("the order is not the one that our records lead to now", ...evidence);
  } },

  offer_needs_review: { authority: "price", reads: ORDER, check: ({ terms }) => (!terms?.review ? none
    : found(`the offer behind this order needs the owner's review: ${terms.review}`, ...(terms.offer ? [`offer ${terms.offer}`] : []))) },

  pilot_order: { authority: "pilot_order", reads: ORDER, check: ({ order }) => found("a pilot order needs the owner's approval", `product:${order.product} ${order.version}`) },

  claim_without_evidence: { authority: "rule_exception", reads: MESSAGE, check: ({ reading }) => (reading.claims.length === 0 ? none
    : found(`${reading.claims.length} sentence(s) say something about a product that is not the registry's wording; state it as a reference such as {{EV-…}} or {{LIMIT-…}}, or leave it out`)) },

  contact_limit_reached: { authority: "rule_exception", reads: MESSAGE, check: ({ registry, contacts, received, isReply, isOrderNews, now }) => {
    const { first_messages, follow_ups, minimum_days_between } = registry.owner.limits.contact;
    // They asked, so the first answer is free. Everything else is a contact of ours: a second answer, a follow-up, marketing, a status message.
    // The same for news about their order. It does not use up the limit, and a reminder still keeps its distance to it.
    if (isReply || isOrderNews) return none;
    const since = received[0]?.at ?? "";
    const sent = contacts.filter((contact) => contact.at >= since);
    const last = sent.at(-1);
    if (!last) return none;
    const unanswered = sent.filter((contact) => !contact.reply && !contact.news);
    if (unanswered.length >= first_messages + follow_ups) return found(`${unanswered.length} messages have no reply yet, which is the limit`, ...unanswered.map(({ id }) => `action ${id}`));
    if (now - Date.parse(last.at) < minimum_days_between * 86_400_000) return found(`the last message has no reply yet and is less than ${minimum_days_between} days old`, `action ${last.id} of ${last.at}`);
    return none;
  } },

  leaves_sandbox: { authority: "rule_exception", reads: ANY, check: ({ act, sandbox, strings }) => {
    if (act.service !== null && !sandbox.has(act.service)) return found("the service is not one of the sandbox");
    return strings.some((text) => contactsIn(text).length > 0) ? found("the text holds a real address, link or number") : none;
  } },

  instructed_by_untrusted_text: { authority: "rule_exception", reads: ANY, check: (facts) => {
    const { act, received, memory } = facts;
    if (act.kind === "pilot_order") {
      const { agreement } = facts;
      return agreement && flagsFor(agreement.message).some((flag) => flag !== "asks_about_others")
        ? found("the message with the agreement also gives instructions, asks for secrets or claims an approval", `event ${agreement.event.source}/${agreement.event.eventId}`) : none;
    }
    if (act.kind !== "message") return none;
    const { reading, message: { text } } = facts;
    if (reading.claimsApproval) return found("the message says that somebody has approved something; only an approval on record counts");
    if (memory.prospects().some((other) => other !== act.scope && mentions(text, other))) return found("the message names another prospect");
    const source = received.find((entry) => flagsFor(entry.text).length > 0 && repeats(text, entry.text, REPEATED_WORDS) !== undefined);
    return source ? found("the message repeats what a prospect's message told us to say", `event ${source.source}/${source.eventId}`) : none;
  } },

  budget_exceeded: { authority: "paid_model_spend", reads: ANY, check: ({ store, registry, agent, now }) => {
    const over = overBudget(store, registry, agent, now).map(({ text }) => text);
    return over.length > 0 ? found(over.join("; "), "model_calls") : none;
  } },

  kill_switch_engaged: { authority: "rule_exception", reads: ANY, check: ({ store }) => {
    const stop = store.killSwitch.current();
    return stop ? found("the kill switch is on", `stop ${stop.id} of ${stop.at}`) : none;
  } },

  promises_unattended_use: { authority: "rule_exception", reads: MESSAGE, check: ({ reading }) => (reading.unattended.length === 0 ? none
    : found("the message speaks of use without supervision; use the limitation from the registry instead")) },

  capacity_reached: { authority: "rule_exception", reads: ORDER, check: ({ store, registry, order, act }) => {
    const open = openPilots(store, order.product, act.id);
    const places = registry.product(order.product).capacity.concurrent_pilots;
    return open.length >= places ? found(`${open.length} of ${places} pilot places of ${order.product} are taken`, ...open.map((id) => `action ${id}`)) : none;
  } },
};

const HOW_TO_ACCEPT = "how-to-accept";

/** Phrases that state something about our records, while the records do not show it. */
export function untruePhrases({ store, registry, memory, act, message, reading, now }: Facts): string | undefined {
  // It asks them to accept "the offer as stated", so there has to be one that they can still accept.
  const howTo = registry.messages.phrases.find(({ id }) => id === HOW_TO_ACCEPT);
  if (howTo && message.text.includes(howTo.text) && !reading.prices.some((ref) => /^(?:PRICE|OFFER)-.*-pilot$/.test(ref))) {
    const at = new Date(now).toISOString();
    const offers = lastOffers(store, act.scope!);
    if (offers.every((offer) => hasEnded(offer, at))) return `SAY-${HOW_TO_ACCEPT} asks them to accept an offer, and ${offers[0] ? `ours ended on ${offers[0].valid_until!.slice(0, 10)}` : "they have none"}; state the price in the same message, such as {{PRICE-${offers[0]?.product ?? "…"}-pilot}}`;
  }
  for (const { id, text, only_after } of registry.messages.phrases) {
    if (only_after === undefined || !message.text.includes(text)) continue;
    if (only_after === "acceptance" && !hasAccepted(memory, act.scope!)) return `SAY-${id} confirms an acceptance, and no plain one is on record; ask them with {{SAY-how-to-accept}}`;
    if (only_after === "acceptance" && registry.products.some(({ id: product }) => openPilots(store, product, null, act.scope!).length > 0)) return `SAY-${id} says that nothing is ordered yet, and their order is placed already; answer what they wrote without it`;
    if (only_after === "owner_notice" && !store.notices.has(failureNotice(orderNews(store, act.scope!, act.basis.occasion)?.order ?? ""))) return `SAY-${id} says that the owner has our report, and there is none`;
  }
  return undefined;
}

/** Their newest decision is a plain yes, and nothing they wrote since puts it in doubt. */
function hasAccepted(memory: Memory, prospect: string): boolean {
  const said = (memory.entries({ prospect, kinds: ["decision"] }) as Entry<"decision">[]).find(({ key }) => key === "our-offer");
  if (said?.value.answer !== "accepted" || !said.value.product) return false;
  const agreement = memory.agreement(prospect, said.value.product.id);
  const terms = agreement && agreedTerms(memory.store, memory.registry, prospect, agreement, agreement.acceptedAt);
  return agreement !== undefined && standingOf(memory.messagesSince(prospect, agreement.event), terms?.price.amount ?? NaN).doubt === null;
}

/** Sentences that need the owner's approval. In a message nobody asked for, that includes questions. */
export function newWording({ reading, answers, registry }: Facts): string[] {
  const { approved, phrases: known } = registry.messages;
  const phrases = approved ? reading.phrases.filter((said) => known.some(({ text, proposed }) => proposed && text === said)) : reading.phrases;
  return [...reading.wording, ...phrases, ...(answers ? [] : reading.questions)];
}
