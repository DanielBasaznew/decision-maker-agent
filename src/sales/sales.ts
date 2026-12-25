import { Discovery, eventOf, type Plan, type TeamView } from "../discovery/discovery.ts";
import { ordersToLookAt } from "../delivery/attention.ts";
import type { TaskPayload } from "../executor/agent-run.ts";
import { answerTask, MESSAGE_WORKFLOW } from "../jobs/market.ts";
import { AGENT_WORKFLOW } from "../jobs/worker.ts";
import { MemoryError, type Memory } from "../memory/memory.ts";
import type { Entry } from "../memory/schema.ts";
import { claimsOf, composeMessage, type Choices, type MessageOptions } from "../messages/templates.ts";
import { saidPassages, TIME_SLOT } from "../messages/wording.ts";
import { OwnerProof } from "../owner/boundary.ts";
import { openPilots } from "../policy/conditions.ts";
import { agreedTerms, hasEnded } from "../policy/offers.ts";
import type { Registry } from "../registry/load.ts";
import type { Agent } from "../registry/schema.ts";
import type { ActBasis, ActionRow } from "../store/actions.ts";
import { forecastPlan, type ForecastPlan } from "../schedule/progress.ts";
import { standingOf, stands, whyNotAccepted } from "./acceptance.ts";
import { calls, contactWith, type Contact, type ContactState } from "./contact.ts";
import { callText, whyNotThatTime } from "./calls.ts";

/** This does not follow from what they wrote, or is not possible now. The agent is told why. */
export class SalesError extends MemoryError {}

interface EventRef { source: string; eventId: string }

/** An offer that a customer accepted, for the step that orders pilots. Nothing here orders anything. */
export interface AcceptedOffer {
  prospect: string;
  product: string;
  version: string;
  price: { currency: string; amount: number } | null;
  /** In the customer's words. */
  scope: string;
  agreed_on: string;
  message: string;
  /** What has to be known before an order. */
  missing: string[];
  /** Why the owner has to look at the terms, for example an expired offer. */
  owner_review: string | null;
  /** True when only the order and the owner's approval of it are left. */
  ready: boolean;
}

/** The plan of the lead, with what may be written and where the conversations stand. */
export interface SalesPlan extends Plan {
  /** Teams that may get their first message now, in the order to write to them. */
  outreach: { prospect: string; product: string }[];
  conversations: Partial<Record<ContactState, number>>;
  accepted_offers: { prospect: string; product: string; ready_for_the_pilot: boolean }[];
  /** Orders that a channel has, and how they stand. */
  orders: { prospect: string; product: string; state: string }[];
  forecast: ForecastPlan | null;
}

const NO_SCOPE = "not stated yet";
/** Phrases of messages.json after which we do not write unasked. */
const ENDS_THE_TALK = ["no-fit", "declined"];
/** A no in their own words. It only holds back a reminder; what they decided is still what the agent records. */
const NOT_FOR_THEM = /\b(?:not (?:for us|(?:really )?(?:what|something) we(?:'re| are)? (?:need|want|look\w*))|not interested|no interest|no,? thank(?:s| you)|we(?:'ll| will)? pass(?: on (?:this|it))?[.!]|decided (?:against|not to)|(?:gone|went|going) with (?:another|someone|somebody))/i;
const SCOPE_MISSING = "What should the pilot cover?";
const ROLE = /\b(?:cto|ceo|coo|founder|owner|head|lead(?:er|s)?|director|manager|architect|principal|engineers?|developers?|decid\w+|in charge|responsible)\b/i;

/**
 * What happens between the first message and an accepted offer. Code decides what may be written next, what counts as a yes and
 * what is still missing; an agent chooses among that and points at the words it relies on. Reached only through AgentSession,
 * the owner's desk and the follow-up workflow.
 */
export class Sales {
  readonly #memory: Memory;
  readonly #discovery: Discovery;

  constructor(memory: Memory) { this.#memory = memory; this.#discovery = new Discovery(memory); }

  get #store() { return this.#memory.store; }
  get #registry() { return this.#memory.registry; }

  // ---- All teams ---------------------------------------------------------------------------------

  plan(): SalesPlan {
    const plan = this.#discovery.plan();
    const teams = this.#store.pipeline.all().map(({ prospect_id }) => prospect_id);
    const conversations: SalesPlan["conversations"] = {};
    for (const team of teams) { const { state } = contactWith(this.#memory, team); conversations[state] = (conversations[state] ?? 0) + 1; }
    const today = this.#store.clock().toISOString().slice(0, 10);
    const late = (this.#memory.entries({ kinds: ["commitment"] }) as Entry<"commitment">[]).filter(({ value }) => value.by === "us" && value.status === "open" && value.due !== null && value.due < today);
    return {
      ...plan,
      outreach: this.#discovery.readyForOutreach().filter(({ prospect }) => this.#mayBeFirst(prospect)).slice(0, this.#registry.discovery.limits.shortlist).map(({ prospect, product }) => ({ prospect, product })),
      conversations,
      accepted_offers: this.accepted().map(({ prospect, product, ready }) => ({ prospect, product, ready_for_the_pilot: ready })),
      orders: this.#store.deliveries.all().map(({ prospect_id, product, state }) => ({ prospect: prospect_id, product, state })),
      forecast: forecastPlan(this.#memory),
      owner_has_to_look: [...late.map(({ prospect, value }) => ({ prospect: prospect!, why: `a promise of ours was due on ${value.due}` })), ...ordersToLookAt(this.#store).map(({ prospect, why }) => ({ prospect, why })), ...teams.flatMap((team) => { const why = this.#unfinished(team)?.why; return why ? [{ prospect: team, why }] : []; }), ...plan.owner_has_to_look],
    };
  }

  /** Gives one team to the agent that has to work on it next: to research while it has unread texts, and then to the one that writes first messages. */
  delegate(prospect: string): string {
    const known = this.#store.pipeline.get(prospect) !== undefined;
    const view = known ? this.#discovery.view(prospect) : undefined;
    if (view?.stage !== "qualified" || view.research === "none") return this.#discovery.delegate(prospect);
    const contact = contactWith(this.#memory, prospect);
    const why = this.whyNoOutreach(prospect, view, contact);
    if (why) throw new SalesError(why);
    if (contact.state !== "not_contacted") return `${prospect} has a first message already. Reminders are planned by the runtime. Nothing new was started.`;
    if (forecastPlan(this.#memory)?.needed) throw new SalesError("record the forecast for this week first, with record_forecast; then give this team away");
    const { duplicate } = this.#store.queue.accept({ source: "runtime", eventId: firstTask(prospect), kind: "agent_task", payload: this.#firstMessage(prospect) }, { workflow: AGENT_WORKFLOW, maxAttempts: 5 });
    return duplicate ? `${prospect} was given to outreach before. Nothing new was started.` : `${prospect} is given to outreach.`;
  }

  #firstMessage(prospect: string): TaskPayload {
    return { agent: writerFor(this.#registry, "task_assigned").id, trigger: "task_assigned", prospect, instruction: "Send the first message to this team: once, with the template for it, and with the observation that best shows why we write to them." };
  }

  /** The last message of a customer that nothing has been sent after. Whoever wants no more messages waits for none. */
  owedAnswer(prospect: string): Entry<"message"> | undefined {
    if (!contactWith(this.#memory, prospect).theirTurn) return undefined;
    const last = (this.#memory.entries({ prospect, kinds: ["message"] }) as Entry<"message">[]).at(-1)!;
    return this.#memory.optOuts(prospect).some(({ person }) => person === null || person === last.person) ? undefined : last;
  }

  /**
   * A task that has ended without the message it was for: the owner did not answer in time, or the agent found no wording that is
   * allowed. The runtime does not repeat it by itself, because the same would happen again. The owner sees it and can start it again.
   */
  #unfinished(prospect: string): { why: string; task: TaskPayload } | undefined {
    // A planned reminder or a look at an order is queued for days and answers nobody.
    if (this.#store.db.get("SELECT 1 FROM runs WHERE prospect_id = ? AND workflow IN (?, ?) AND state IN ('queued', 'running', 'waiting', 'failed')", prospect, AGENT_WORKFLOW, MESSAGE_WORKFLOW)) return undefined;
    if (this.#discovery.view(prospect).stage === "closed") return undefined;
    const contact = contactWith(this.#memory, prospect);
    if (contact.theirTurn) {
      const last = this.owedAnswer(prospect);
      return last && { why: `their message of ${last.sourceAt.slice(0, 10)} has no answer, and nobody works on it`, task: answerTask(this.#registry, prospect, eventOf(last)) };
    }
    const given = this.#store.db.get("SELECT 1 FROM inbound_events WHERE source = 'runtime' AND event_id = ?", firstTask(prospect));
    if (!given || contact.state !== "not_contacted" || this.whyNoOutreach(prospect, undefined, contact) !== undefined) return undefined;
    return { why: "the task to write to them ended without a message", task: this.#firstMessage(prospect) };
  }

  /** The owner wants an unfinished task done after all. It is a new task: every act in it is judged, and asked for, again. */
  startAgain(proof: OwnerProof): void {
    const { prospect } = OwnerProof.read(proof, "start_again");
    const unfinished = this.#store.pipeline.get(prospect) || this.#memory.prospects().includes(prospect) ? this.#unfinished(prospect) : undefined;
    if (!unfinished) throw new Error(`no task for ${prospect} has ended without its message`);
    this.#store.queue.accept({ source: "runtime", eventId: `again:${proof.commandId}`, kind: "agent_task", payload: unfinished.task }, { workflow: AGENT_WORKFLOW, maxAttempts: 5 });
  }

  #mayBeFirst(prospect: string): boolean {
    const contact = contactWith(this.#memory, prospect);
    return contact.state === "not_contacted" && this.whyNoOutreach(prospect, undefined, contact) === undefined
      && !this.#store.db.get("SELECT 1 FROM inbound_events WHERE source = 'runtime' AND event_id = ?", firstTask(prospect));
  }

  // ---- Messages nobody asked for -----------------------------------------------------------------

  /** Why such a message may not be written now, or undefined. The policy gate still judges the message itself. */
  whyNoOutreach(prospect: string, { stage, sameAs }: TeamView = this.#discovery.view(prospect), contact: Contact = contactWith(this.#memory, prospect)): string | undefined {
    if (stage === "closed") return `${prospect} does not want messages, or was closed`;
    if (stage === "possible_duplicate") return `${prospect} may be the same team as ${sameAs}; the owner decides that first`;
    if (stage === "new") return `nobody has read what we have about ${prospect} yet`;
    if (stage === "rejected") return `${prospect} fits none of our products`;
    // Whoever accepted and still owes us an answer may be reminded of it.
    if (contact.state === "agreed" && this.accepted(prospect).every(({ missing }) => missing.length === 0)) return `${prospect} has accepted an offer, and nothing is missing from them`;
    if (contact.state === "declined" || contact.state === "call_booked") return `${prospect} has ${contact.state === "declined" ? "said no" : "a call booked"}, so there is no reason to write unasked`;
    const over = this.#over(prospect);
    if (over) return `${prospect}: ${over}, so there is no reason to write unasked`;
    if (contact.left === 0) return `${prospect} has not answered ${contact.unanswered} messages, which is the limit`;
    if (contact.theirTurn) return `${prospect} has written to us and waits for an answer, not for a reminder`;
    const open = this.#discovery.ownerQuestions().filter(({ needed_before, state }) => needed_before === "first_message" && state !== "answered");
    if (open.length > 0) return `the owner has not answered ${open.map(({ id }) => id).join(", ")} yet, which is needed before the first message to anybody`;
    return undefined;
  }

  /** Their last message or our answer to it ended the talk, also when the agent did not record a no. A missed reminder costs less than one after that. */
  #over(prospect: string): string | undefined {
    const last = (this.#memory.entries({ prospect, kinds: ["message"] }) as Entry<"message">[]).at(-1);
    if (last && NOT_FOR_THEM.test(last.value.text.replace(/[‘’`]/g, "'"))) return "they wrote that this is not for them";
    const ends = this.#registry.messages.phrases.filter(({ id }) => ENDS_THE_TALK.includes(id)).map(({ text }) => text);
    const said = this.#memory.actions("message", prospect).some(({ state, last_dispatched_at, payload_json }) => state === "succeeded" && (last === undefined || last_dispatched_at! >= last.sourceAt) && ends.some((text) => String((JSON.parse(payload_json) as { text?: string }).text).includes(text)));
    return said ? "we told them that we do not fit or will not write again" : undefined;
  }

  /** What may be chosen for the next such message. exceptRun: a run that continues must see the state from before its own message. */
  messageOptions(prospect: string, exceptRun?: string): MessageOptions {
    const view = this.#discovery.view(prospect, undefined, true);
    const contact = contactWith(this.#memory, prospect, exceptRun);
    const why = this.whyNoOutreach(prospect, view, contact);
    if (why) throw new SalesError(why);
    const use = contact.state === "not_contacted" ? (view.stage === "qualified" ? "first_message" : "question") : contact.left === 1 ? "last_follow_up" : "follow_up";
    const product = view.products[0] === undefined ? null : this.#registry.product(view.products[0]);
    return {
      use, product, templates: this.#registry.messages.templates.filter((template) => template.use === use),
      observations: saidPassages(this.#sure(prospect)).map(({ ref }) => ref.replace("SAID-", "")),
      claims: product ? claimsOf(this.#registry, product).map(({ ref }) => ref) : [],
      questions: this.#discovery.facts(prospect, product?.id).filter(({ state }) => state !== "known").map(({ id }) => id),
    };
  }

  /** The next message, made from a template and passages of the records. */
  compose(prospect: string, choices: Choices, exceptRun: string): { text: string; evidence: string[]; person: string | null; use: MessageOptions["use"] } {
    const options = this.messageOptions(prospect, exceptRun);
    const last = (this.#memory.entries({ prospect, kinds: ["message"] })).at(-1);
    // The profile shows each fact with the ID of its entry, and an agent may name it by that.
    const observation = this.#sure(prospect).find(({ id }) => id === choices.observation)?.key ?? choices.observation;
    const message = composeMessage(this.#registry, options, { ...choices, observation }, this.#sure(prospect));
    const sent = this.#memory.actions("message", prospect).some(({ run_id, state, payload_json }) => run_id !== exceptRun && state !== "failed" && (JSON.parse(payload_json) as { text?: string }).text === message.text);
    if (sent) throw new SalesError("exactly this message was sent to them before; choose another observation or question");
    return { ...message, person: last?.person ?? null, use: options.use };
  }

  // ---- What they said ----------------------------------------------------------------------------

  /**
   * Records what a message of theirs means for our offer. An acceptance is checked by code and becomes a pilot specification: the
   * offer they had received, the scope in their words, and what is still missing. It orders nothing.
   */
  recordDecision(prospect: string, by: string, event: EventRef, { answer, product, quote, scope }: { answer: "accepted" | "declined" | "interested"; product: string | null; quote: string; scope: string | null }, also: readonly EventRef[] = []): string {
    const task = this.#message(prospect, event);
    const { text, at, event: said } = this.#saidIn(prospect, event, quote, also);
    if (!stands(quote, text)) throw new SalesError("the quote does not stand word for word in their message");
    event = said;
    const decide = (version: { id: string; version: string } | null) => this.#replace("decision", "our-offer", { answer, product: version, quote: quote.trim() }, event, by, prospect);
    if (answer !== "accepted") {
      const known = product === null ? null : this.#registry.liveProducts().find(({ id }) => id === product);
      if (known === undefined) throw new SalesError(`there is no product ${product}`);
      decide(known && { id: known.id, version: known.version });
      if (answer === "declined") this.#withdraw(prospect, event, by);
      return answer === "declined" ? "Recorded that they said no. Nobody will write to them unasked." : "Recorded as interest. This is no acceptance, and nothing can be ordered with it.";
    }
    const newer = this.#memory.entries({ prospect, kinds: ["message"] }).some(({ sourceAt }) => sourceAt > task.at);
    if (newer) throw new SalesError("they have written again since; what they want now stands in that message");
    if (this.#discovery.view(prospect).stage === "closed") throw new SalesError("this team is closed");
    const received = this.#store.offers.communicated(prospect).filter(({ made_at }) => made_at <= at);
    const offered = [...new Set(received.map((offer) => offer.product))];
    if (offered.length === 0) throw new SalesError("they had received no offer with a price before this message, so there is nothing they could accept; record it as interest");
    if (product === null || !offered.includes(product)) throw new SalesError(`they had received an offer of ${offered.join(" and ")}, and of nothing else`);
    const names = (id: string) => [id, this.#registry.product(id).name].some((name) => text.toLowerCase().includes(name.toLowerCase()));
    if (offered.length > 1 && !names(product)) throw new SalesError("they have offers of several products, and the message does not name the one they accept; ask which");
    const offer = received.find((entry) => entry.product === product)!;
    const { amount } = offer.pricing.pilot;
    const fit = this.#discovery.view(prospect, undefined, false, { [product]: amount }).fits.find((entry) => entry.product === product);
    const against = fit?.checks.filter(({ result, preferred }) => result === "failed" && !preferred).map(({ criterion }) => criterion) ?? [];
    if (against.length > 0) throw new SalesError(`the product does not fit this team: ${against.join("; ")}. Tell them, and refer it to the owner`);
    const doubt = at < task.at ? standingOf(this.#memory.messagesSince(prospect, event), amount).doubt : null;
    const why = [...whyNotAccepted(text, quote, amount), ...(doubt === null ? [] : [`what they wrote after it puts it in doubt ("${doubt}")`])];
    if (why.length > 0) throw new SalesError(`this is no plain acceptance: ${why.join("; ")}. Record it as interest, and ask them with {{SAY-how-to-accept}}`);
    // The owner allows a new offer at the registered price of today, and a new yes to that (DEC-20). Also when the price is still the same:
    // the new offer holds for its full time, so a price change before the order cannot spoil what they accepted.
    if (hasEnded(offer, at)) throw new SalesError(`that offer had ended on ${offer.valid_until!.slice(0, 10)}, so it cannot be accepted any more. Record it as interest, and answer with a new offer: {{PRICE-${product}-pilot}} and {{SAY-how-to-accept}}. The owner approves the price before it is sent`);
    // Saying yes twice is one yes. The first message stays the origin of the order, so there cannot be a second one.
    const before = this.accepted(prospect).find((entry) => entry.product === product && entry.version === offer.version && entry.owner_review === null);
    if (before && !this.#closed(before)) decide({ id: product, version: offer.version });
    if (before && !this.#closed(before)) return `They had accepted this offer before, and that counts once. ${scope === null || this.#ordered(prospect, product) ? this.#report(prospect, product) : this.addScope(prospect, by, scope)}`;
    const words = scope === null ? NO_SCOPE : this.#theirWords(prospect, scope);
    const version = { id: product, version: offer.version };
    decide(version);
    this.#replace("pilot_specification", specKey(product), { product: version, scope: words, agreed_on: at.slice(0, 10), missing: this.#missing(prospect, product, words, amount) }, event, by, prospect);
    return this.#report(prospect, product);
  }

  /** Adds the scope to an acceptance on record, in words the customer has written since. */
  addScope(prospect: string, by: string, scope: string): string {
    const spec = this.#specifications(prospect).find((entry) => !withdrawn(entry));
    if (!spec) throw new SalesError("they have not accepted an offer yet");
    if (this.#ordered(prospect, spec.value.product.id)) throw new SalesError("their pilot is ordered already, so a change of its content is for the owner; refer it to them");
    this.#rewrite(spec, { ...spec.value, scope: this.#theirWords(prospect, scope) }, by);
    return this.#report(prospect, spec.value.product.id);
  }

  /** Works out again what an accepted offer still lacks, after something new was learned. */
  refresh(prospect: string): void {
    for (const spec of this.#specifications(prospect)) if (!withdrawn(spec)) this.#rewrite(spec, spec.value, "runtime");
  }

  /** Every accepted offer, for the step that orders pilots and for the owner. */
  accepted(prospect?: string): AcceptedOffer[] {
    const specs = this.#memory.entries({ ...(prospect ? { prospect } : {}), kinds: ["pilot_specification"] }) as Entry<"pilot_specification">[];
    return specs.filter((spec) => !withdrawn(spec)).flatMap(({ prospect: team, value }) => {
      const agreement = this.#memory.agreement(team!, value.product.id);
      if (!agreement) return [];
      const terms = agreedTerms(this.#store, this.#registry, team!, agreement, agreement.acceptedAt);
      const { source, eventId } = agreement.event;
      const ordered = this.#orderOf(team!, value.product.id, agreement.event) !== undefined;
      return [{
        prospect: team!, product: value.product.id, version: value.product.version, price: terms?.price ?? null, scope: value.scope, agreed_on: value.agreed_on, message: `${source}/${eventId}`,
        missing: value.missing, owner_review: terms ? terms.review : "the terms they accepted are not on record", ready: value.missing.length === 0 && terms !== undefined && !ordered && this.#discovery.view(team!).stage !== "closed",
      }];
    });
  }

  /** The facts that their accepted offers still lack before an order. */
  missingFacts(prospect: string): string[] {
    const asks = this.accepted(prospect).filter(({ product }) => !this.#ordered(prospect, product)).flatMap(({ missing }) => missing);
    return this.#registry.discovery.facts.filter(({ ask }) => asks.includes(ask)).map(({ id }) => id);
  }

  /** A promise with its date. One of theirs has to stand in their message; one of ours is what we tell them. A later entry with the same key replaces it. */
  recordCommitment(prospect: string, by: string, event: EventRef, { key, who, text, due, status }: { key: string; who: "us" | "them"; text: string; due: string | null; status: "open" | "fulfilled" | "cancelled" }, also: readonly EventRef[] = []): string {
    const message = this.#saidIn(prospect, event, text, also);
    event = message.event;
    const old = (this.#memory.entries({ prospect, kinds: ["commitment"] }) as Entry<"commitment">[]).find((entry) => entry.key === key);
    if (status !== "open" && !old) throw new SalesError(`there is no promise ${key} on record`);
    if (status === "open" && who === "them" && !stands(text, message.text)) throw new SalesError("a promise of theirs has to be in their words; quote them");
    const value = status === "open" ? { by: who, text, due, status, product: null } : { ...old!.value, status };
    this.#memory.write({ kind: "commitment", key, value, source: { event }, confidence: "confirmed", ...(old ? { replaces: old.id } : {}) }, { by, prospect });
    return `The promise is ${status === "open" ? `recorded${due ? ` for ${due}` : " without a date"}` : status}.`;
  }

  // ---- Calls -------------------------------------------------------------------------------------

  /** Checks a call against the message that asks for it. Returns the confirmation and what our records keep. */
  planCall(prospect: string, event: EventRef, { start, quote, role }: { start: string; quote: string; role: string | null }, exceptRun: string, also: readonly EventRef[] = []): { text: string; person: string | null; evidence: string[] } {
    const { text, person } = this.#saidIn(prospect, event, quote, also);
    if (!stands(quote, text)) throw new SalesError("the quote does not stand word for word in their message");
    const { products } = this.#discovery.view(prospect);
    if (products.length === 0) throw new SalesError("we do not know yet that a product fits this team, so there is no call to book; ask what is missing first");
    const taken = calls(this.#memory).filter(({ action }) => this.#store.actions.get(action)!.run_id !== exceptRun).map((call) => call.start);
    const why = whyNotThatTime(start, quote, this.#store.clock(), taken);
    if (why) throw new SalesError(why);
    const who = role !== null && ROLE.test(role) ? this.#theirWords(prospect, role) : null;
    const phrase = this.#registry.messages.phrases.find((entry) => entry.text.includes(TIME_SLOT));
    if (!phrase) throw new SalesError("no phrase confirms a call");
    return { text: phrase.text.replace(TIME_SLOT, callText(start)), person, evidence: [`SAY-${phrase.id}`, `call:${new Date(start).toISOString()}`, ...(who ? [`role:${who}`] : [])] };
  }

  // ---- Inside ------------------------------------------------------------------------------------

  /** The order that follows from this message with the agreement, unless the service refused it. */
  #orderOf(prospect: string, product: string, { source, eventId }: EventRef): ActionRow | undefined {
    return this.#memory.actions("pilot_order", prospect).find(({ basis_json, state }) => {
      const occasion = (JSON.parse(basis_json ?? "null") as ActBasis | null)?.occasion;
      return state !== "failed" && occasion?.source === source && occasion.eventId === eventId && occasion.product === product;
    });
  }
  /** A pilot of this product is on its way to them, or may be. */
  #ordered(prospect: string, product: string): boolean { return openPilots(this.#store, product, null, prospect).length > 0; }
  /** The pilot they accepted then is finished, so a new yes is about a new one. */
  #closed({ prospect, product, message }: AcceptedOffer): boolean {
    const [source, ...rest] = message.split("/");
    const order = this.#orderOf(prospect, product, { source: source!, eventId: rest.join("/") });
    return order !== undefined && order.state === "succeeded" && !openPilots(this.#store, product, null, prospect).includes(order.action_id);
  }

  /** One finding for each fact. Where two answers stand side by side, neither is good enough to tell them. */
  #sure(prospect: string): Entry<"finding">[] {
    const all = this.#memory.entries({ prospect, kinds: ["finding"] }) as Entry<"finding">[];
    return all.filter(({ key }) => all.filter((entry) => entry.key === key).length === 1);
  }
  #specifications(prospect: string): Entry<"pilot_specification">[] { return this.#memory.entries({ prospect, kinds: ["pilot_specification"] }) as Entry<"pilot_specification">[]; }

  #message(prospect: string, { source, eventId }: EventRef): { text: string; person: string | null; at: string } {
    const entry = (this.#memory.entries({ prospect, kinds: ["message"] }) as Entry<"message">[]).find((message) => message.source === `event ${source}/${eventId}`);
    if (!entry) throw new SalesError("this task is not about a message of theirs");
    return { text: entry.value.text, person: entry.person, at: entry.sourceAt };
  }

  /** The message with these words: the one of the task, or an earlier one that the task answers as well. Without the words anywhere, the first. */
  #saidIn(prospect: string, event: EventRef, quote: string, also: readonly EventRef[]): { text: string; person: string | null; at: string; event: EventRef } {
    const all = [event, ...also.toReversed()].map((ref) => ({ ...this.#message(prospect, ref), event: { source: ref.source, eventId: ref.eventId } }));
    return all.find(({ text }) => stands(quote, text)) ?? all[0]!;
  }

  #theirWords(prospect: string, quote: string): string {
    const messages = this.#memory.entries({ prospect, kinds: ["message"] }) as Entry<"message">[];
    if (!messages.some(({ value }) => stands(quote, value.text))) throw new SalesError("those words stand in no message of theirs");
    return quote.trim();
  }

  /** What an order needs and nobody has told us. */
  #missing(prospect: string, product: string, scope: string, price: number | undefined): string[] {
    const fit = this.#discovery.view(prospect, undefined, true, price === undefined ? {} : { [product]: price }).fits.find((entry) => entry.product === product);
    const open = new Set(fit?.checks.filter(({ result, preferred }) => result !== "met" && !preferred).map(({ fact }) => fact));
    return [...(scope === NO_SCOPE ? [SCOPE_MISSING] : []), ...this.#registry.discovery.facts.filter(({ id }) => open.has(id)).map(({ ask }) => ask)];
  }

  #rewrite(spec: Entry<"pilot_specification">, value: Entry<"pilot_specification">["value"], by: string): void {
    const agreement = this.#memory.agreement(spec.prospect!, value.product.id);
    const terms = agreement && agreedTerms(this.#store, this.#registry, spec.prospect!, agreement, agreement.acceptedAt);
    const missing = this.#missing(spec.prospect!, value.product.id, value.scope, terms?.price.amount);
    if (value.scope === spec.value.scope && JSON.stringify(missing) === JSON.stringify(spec.value.missing)) return;
    this.#replace("pilot_specification", spec.key, { ...value, missing }, eventOf(spec), by, spec.prospect!);
  }

  /** They have changed their mind, so what they agreed to before counts for nothing. */
  #withdraw(prospect: string, event: EventRef, by: string): void {
    for (const spec of this.#specifications(prospect)) this.#replace("pilot_specification", spec.key, { ...spec.value, missing: [WITHDRAWN] }, event, by, prospect);
  }

  #replace(kind: "decision" | "pilot_specification", key: string, value: unknown, event: EventRef, by: string, prospect: string): void {
    const old = this.#memory.entries({ prospect, kinds: [kind] }).find((entry) => entry.key === key);
    this.#memory.write({ kind, key, value, source: { event }, confidence: "confirmed", ...(old ? { replaces: old.id } : {}) }, { by, prospect });
  }

  #report(prospect: string, product: string): string {
    const { missing, owner_review, ready } = this.accepted(prospect).find((entry) => entry.product === product)!;
    return `The acceptance is recorded. Nothing is ordered.${owner_review ? " The owner has to review the terms first." : ""} ${ready ? "Nothing is missing for the pilot." : `Still missing: ${missing.join(" ") || "the terms"}`}`;
  }
}

/** The agent that does a kind of work: the one with this trigger and tool. Which one that is stands in the registry. Without a tool: the one that writes unasked. */
export function writerFor(registry: Registry, trigger: string, needed: string = WRITING_TOOL): Agent {
  const [agent, ...others] = registry.agents.filter(({ status, tools, triggers }) => status === "active" && triggers.includes(trigger) && tools.some(({ tool }) => tool === needed));
  if (!agent || others.length > 0) throw new SalesError(`exactly one active agent that is started by ${trigger} needs the tool ${needed}`);
  return agent;
}

const WRITING_TOOL = "send_message";
const firstTask = (prospect: string) => `outreach:${prospect}`;
const WITHDRAWN = "They have withdrawn. Only a new acceptance counts.";
const withdrawn = ({ value }: Entry<"pilot_specification">) => value.missing.includes(WITHDRAWN);
const specKey = (product: string) => `pilot-${product}`;
