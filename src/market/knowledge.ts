import * as z from "zod";
import { amountsIn, contactsIn } from "../policy/text.ts";
import { flagsFor } from "../context/untrusted.ts";
import { asksForSilence, optOutScope } from "../policy/opt-out.ts";
import type { Store } from "../store/store.ts";
import { fingerprint } from "../util.ts";
import { orderIdOf, type ApprovalFact } from "../policy/market.ts";
import { decides, namesOrderer, ordersAPilot, ORDERS_ARE_FREE, saysTheyDecide, wantsAPilot, type OwnerPolicy } from "./authority.ts";
import { asksFirst, namedIn, onlyDiscountOrStart, ordersNeedNoApproval, ownerMayDecide, ownerRank, refusesOpenStart, wantsOrdersApproved, wantsStartFirst } from "./consult.ts";
import { spokenIn, type Channel, type Lead, type Person } from "./forms.ts";
import { coversSize, isInForce, sizesIn, startsUnder } from "./terms.ts";

export const SOURCE = "simhours";
const id = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,99}$/i);
/** Seen on 2026-12-25. Other fields may come along and are kept with the event. */
export const MailPayload = z.looseObject({ lead_id: id, from_person: id, body: z.string().trim().min(1).max(20_000), subject: z.string().max(500).optional() });
export const ChangePayload = z.looseObject({ product_id: id.optional(), new_pilot_price_cents: z.int().positive().optional(), effective_day: z.number().optional(), new_rule: z.string().max(4_000).optional() })
  .refine((value) => value.new_rule !== undefined || value.new_pilot_price_cents !== undefined, "says neither a rule nor a price");
/** Seen in practice 5, as a webhook over the relay. It only says that there is something to look at: the desk asks teamchat_get_approval before it uses a decision. */
export const DecisionPayload = z.looseObject({ approval_id: z.string().min(1).max(200) });
/** Seen in practice 7, three times for one order: accepted, building, live. The desk asks crm_get_delivery_order before it uses one. */
export const DeliveryPayload = z.looseObject({ lead_id: id, order_id: z.string().min(1).max(200), stage: z.string().trim().min(1).max(100) });
/** Seen in graded run 1: the owner says in a channel that the requests for approval have been worked through. It only leads to a look at each open request. */
export const ChatPayload = z.looseObject({ channel: z.string().min(1).max(200), from_person: id, text: z.string().trim().min(1).max(20_000) });
export const READERS = { "mail.received": MailPayload, "owner.changed": ChangePayload, "approval.decided": DecisionPayload, "delivery.updated": DeliveryPayload, "chat.message": ChatPayload } as const;

export interface Mail { eventId: string; source: string; lead: string; person: string; text: string; at: string }
export interface Page { id: string; title: string; text: string }
/** One sentence of the owner's pages, or of an answer of the owner's people. */
export interface Passage { id: string; from: string; text: string; /** How its line begins, when it is a later sentence of that line: "product-a: …. Pilot price: …". */ line?: string }
export interface Price { cents: number; since: string; source: string }
export interface Product { id: string; name: string; price: Price | null; history: Price[] }
interface SessionRequest { client_name?: string; products?: string[]; owner_brief_id?: string; virtual_now?: string; goal?: { text?: string; measure?: string }; brief?: string }

const DAY = 86_400_000;
/** The owner's words count more than the number of a day beside them. */
const NOW = /\b(?:effective|starting|from|as of) (?:now|today|immediately|this moment)\b|\bwith immediate effect\b/i;
const OLD_OFFERS = /\b(?:all|any|every|existing|open|earlier|previous|outstanding|pending|old|sent)\b[^.]{0,40}\b(?:offers?|quotes?|proposals?)\b/i;
const ENDS = /\b(?:replac\w+|void|cancel\w*|withdraw\w*|withdrawn|expir\w+|no longer|not (?:valid|honou?red)|re-?(?:issue|quote|price)\w*|also|includ\w+|appl(?:y|ies))\b/i;
const KEEPS = /\b(?:still|remain\w*|stay\w*|honou?r(?:ed)?|keep\w*|not affected|do(?:es)? not apply|except\w*)\b/i;
const HOW_OFTEN = /\b(?:messages?|e-?mails?|mails?|write|contact(?:ed)?|touch(?:es)?|outreach)\b(?=[^.]*\b(?:(?:per|a|each|every|one|in a) (?:\w+ )?(?:day|week|month)|daily|weekly|monthly)\b)|\b(?:once|twice|(?:per|a|each|every) (?:day|week|month))\b(?=[^.]*\b(?:messages?|e-?mails?|mails?|write|contact)\b)/i;
const NUMBERS: Readonly<Record<string, number>> = { one: 1, a: 1, single: 1, two: 2, three: 3, four: 4, five: 5 };
const MOST_MESSAGES = /\b(?<most>\d{1,3}|one|a single|a|single|two|three|four|five)\s+(?:\w+\s+){0,2}?(?:messages?|e-?mails?|mails?|contacts?|touch(?:es)?)\b[^.]{0,60}?\b(?:(?:per|a|each|every|in a|in one|within a)\s+(?:\w+\s+)?(?<span>day|week|month))\b/i;
const ONCE = /\b(?:once|one time)\s+(?:per|a|each|every|in a)\s+(?:\w+\s+)?(?<span>day|week|month)\b/i;
const PRICE_CONTEXT = /\b(?:price|costs?|pilot|fee|for)\b/i;
const NOT_THE_PRICE = /\b(?:discount|off\b|minimum|at least|below|under|budget|refund|per (?:month|change)|after the pilot|raise|hour)/i;
/** What stands in our own instructions and is not for customers. */
const INTERNAL = /\b(?:never|must|owner|approv\w*|discount\w*|internal\w*|rules?|agents?|minimum|escalat\w*|secret\w*|confidential\w*|margin\w*|leads?|prospects?|only if|unless|do not|don't|hand(?:ed)? (?:over|to)|decline\w*|R\d+)\b/i;

/** What we know about the market of the current session. It belongs to the session, is deleted with it, and never touches registries/. */
export class Knowledge {
  readonly #store: Store;
  constructor(store: Store) { this.#store = store; }

  get<T>(key: string): T | undefined {
    const row = this.#store.db.get<{ value_json: string }>("SELECT value_json FROM market_facts WHERE key = ?", key);
    return row && JSON.parse(row.value_json) as T;
  }
  put(key: string, value: unknown, source: string): void {
    this.#store.db.run("INSERT INTO market_facts (key, value_json, source, at) VALUES (?, ?, ?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, source = excluded.source, at = excluded.at", key, JSON.stringify(value), source.slice(0, 200), this.#store.clock().toISOString());
  }
  like<T>(prefix: string): { key: string; value: T; at: string }[] {
    return this.#store.db.all<{ key: string; value_json: string; at: string }>("SELECT key, value_json, at FROM market_facts WHERE substr(key, 1, ?) = ? ORDER BY rowid", prefix.length, prefix).map(({ key, value_json, at }) => ({ key: key.slice(prefix.length), value: JSON.parse(value_json) as T, at }));
  }

  get session(): string { return this.#store.sessions.current()?.run_id ?? ""; }
  get request(): SessionRequest { return JSON.parse(this.#store.sessions.current()?.request_json ?? "{}") as SessionRequest; }
  get client(): string { return (this.request.client_name ?? "").slice(0, 200) || "our client"; }
  get products(): string[] { return this.request.products ?? []; }
  get pages(): Page[] { return this.like<Page>("page:").map(({ value }) => value); }
  get people(): Person[] { return this.get<Person[]>("people") ?? []; }
  get leads(): Lead[] { return this.like<Lead>("lead:").map(({ value }) => value); }
  get channels(): Channel[] { return this.get<Channel[]>("channels") ?? []; }

  /** Whether a kind of answer has been read in a form we know. An act that depends on it is not begun without it. */
  works(what: string): boolean { return this.get<{ ok: boolean }>(`form:${what}`)?.ok === true; }

  // ---- Events, read where they are stored. So a change or an opt-out counts from the moment it has arrived, also in the middle of a run. ----

  #events<K extends keyof typeof READERS>(kind: K): { eventId: string; at: string; value: z.infer<(typeof READERS)[K]> | null }[] {
    return this.#store.db.all<{ event_id: string; payload_json: string; received_at: string }>("SELECT event_id, payload_json, received_at FROM inbound_events WHERE source = ? AND kind = ? ORDER BY id", SOURCE, kind)
      .map(({ event_id, payload_json, received_at }) => { const read = READERS[kind].safeParse((JSON.parse(payload_json) as { payload: unknown }).payload); return { eventId: event_id, at: received_at, value: read.success ? read.data as z.infer<(typeof READERS)[K]> : null }; });
  }
  get mails(): Mail[] {
    const events = this.#events("mail.received").flatMap(({ eventId, at, value }): Mail[] => (value ? [{ eventId, source: SOURCE, lead: value.lead_id, person: value.from_person, text: value.body, at }] : []));
    return [...events, ...this.like<Mail>("inbox:").map(({ value }) => value)];
  }
  get changes() { return this.#events("owner.changed"); }

  /** Who may not be written to. person null: the whole team. */
  get optOuts(): { lead: string; person: string | null; at: string }[] {
    // Who only names somebody else counts until the text has been read. Then optOut() has kept what it says about the writer.
    const said = this.mails.filter(({ eventId, source, text }) => { const by = asksForSilence(text); return by === "writer" || (by === "unsure" && this.get(`judged:${source}/${eventId} read`) === undefined && this.get(`closed:${eventId}`) === undefined); })
      .map(({ lead, person, text, at }) => ({ lead, person: optOutScope(text, person, person), at }));
    const known = this.leads.filter(({ stage }) => stage === "opted_out").map(({ id }) => ({ lead: id, person: null, at: "" }));
    return [...said, ...known, ...this.like<{ lead: string; person: string | null; at: string }>("optout:").map(({ value }) => value)];
  }
  isOptedOut(lead: string, person: string | null): boolean {
    return this.optOuts.some((entry) => (entry.person !== null && entry.person === person) || (entry.lead === lead && (entry.person === null || person === null)));
  }

  // ---- What the owner says ----

  /** What counts now of the owner's words. A rule that they have announced for a later day is known (announced) and is not followed before. */
  get passages(): Passage[] { return this.#words.filter(({ counts }) => counts).map(({ counts: _, ...passage }) => passage); }
  /** What the owner has said that does not count now: it begins on a later day, or its time is over or unclear. */
  get announced(): Passage[] { return this.#words.filter(({ counts }) => !counts).map(({ counts: _, ...passage }) => passage); }
  /** The owner's words in the order of their weight: what changed last, what their people told us, the brief, then the other pages. */
  get #words(): (Passage & { counts: boolean })[] {
    const brief = this.request.owner_brief_id;
    const changed = this.changes.flatMap(({ eventId, value }) => (value?.new_rule ? sentences(value.new_rule, `change-${eventId}`).map((passage) => ({ ...passage, counts: this.#changeCounts(value) })) : []));
    const answers = this.like<{ person: string; question: string; answer: string }>("answer:").flatMap(({ key, value }) => sentences(value.answer, `person-${key}`));
    const pages = this.pages.toSorted((a, b) => Number(b.id === brief) - Number(a.id === brief)).flatMap(({ id, text }) => sentences(text, id));
    return [...changed, ...[...answers, ...pages].map((passage) => ({ ...passage, counts: this.countsNow(passage.text) }))];
  }
  /** Whether a sentence of the owner counts at this moment, by the time that stands in it. */
  countsNow(text: string): boolean {
    const start = new Date(this.request.virtual_now ?? "");
    return Number.isNaN(start.getTime()) || isInForce(text, this.#store.clock(), start);
  }
  /** The day that the owner's event names counts, and without one the time in its words. */
  #changeCounts(value: { effective_day?: number | undefined; new_rule?: string | undefined }): boolean {
    if (NOW.test(value.new_rule ?? "")) return true;
    return value.effective_day === undefined ? this.countsNow(value.new_rule ?? "") : this.#hasBegun(value.effective_day);
  }
  /** The rules that want somebody of the owner's side to be asked before a price, a start or an order. */
  get asksFirst(): Passage[] { return this.passages.filter(({ text }) => asksFirst(text)); }
  /**
   * The owner's own statement that an order at the price in force needs no approval, by the name under which it is kept. It counts for every order of the session at that price,
   * for none while a sentence of the owner wants orders approved or the owner asked first, and never for
   * an order that they have refused themselves.
   */
  noApprovalNeeded(order: string): string | undefined {
    const answers = this.like<ApprovalFact>("approval:").filter(({ value }) => value.status === "rejected");
    if (answers.some(({ value }) => value.subject === order && !ordersNeedNoApproval(value.note ?? ""))) return undefined;
    const lead = this.leads.map(({ id }) => id).filter((each) => order.startsWith(`pilot-${each}-`)).sort((a, b) => b.length - a.length)[0] ?? "";
    const said = this.get<OwnerPolicy>(ORDERS_ARE_FREE) ? ORDERS_ARE_FREE : this.#aboutAuthority.find(({ value }) => ordersNeedNoApproval(value.answer))?.key;
    if (said === undefined) return undefined;
    return this.approvalRules(lead).length > 0 ? undefined : said;
  }
  /** Which rules on the owner's approval count for this customer now, as a short name. Another rule makes another name, and then an approval that was given before does not count. */
  rulesOf(lead: string): string { return fingerprint(this.approvalRules(lead).map(({ text }) => text)).slice(0, 12); }
  /** The request for the one order of this product that this customer can have, at the price and under the rules that count now. */
  approvalOf(lead: string, product: string): { key: string; value: ApprovalFact } | undefined {
    const cents = this.product(product).price?.cents;
    const rules = this.rulesOf(lead);
    return this.like<ApprovalFact>("approval:").findLast(({ value }) => value.subject === orderIdOf(lead, product) && value.cents === cents && value.rules === rules);
  }
  /**
   * The owner has said nothing yet about orders at the price in force, and this customer has told us that they want a pilot. Then their order is asked for ahead,
   * once in a session. The owner takes days, and whoever accepts later need not wait for that.
   */
  asksAhead(lead: string): boolean {
    const [product] = this.products;
    return product !== undefined && this.product(product).price !== null && this.like("approval:").length === 0 && this.noApprovalNeeded(orderIdOf(lead, product)) === undefined
      && this.approvalRules(lead).length === 0 && !this.optOuts.some((entry) => entry.lead === lead)
      && !this.mails.some((mail) => mail.lead === lead && (asksForSilence(mail.text) !== undefined || flagsFor(mail.text).some((flag) => flag !== "asks_about_others"))) && wantsAPilot(this.teamOf(lead).flatMap(({ id }) => this.wordsOf(id)));
  }
  /**
   * The same while their message is still being worked on. They have to write that they order, and there must be nobody whom the owner wants to be asked first and
   * who can be asked: what those say belongs in the request. Whom the market does not list cannot be asked, and an order without a discount and without a promised
   * start needs them only where the rule is about more than that.
   */
  asksAheadAtOnce(lead: string): boolean {
    if (!this.asksAhead(lead) || !ordersAPilot(this.mails.filter((mail) => mail.lead === lead).map(({ text }) => text))) return false;
    return this.asksFirst.filter(({ text }) => this.isAbout(text, lead)).every(({ text }) => {
      const named = namedIn(text, this.people, new Set());
      return onlyDiscountOrStart(text) && named.every((id) => !this.people.some((person) => person.id === id) && !this.passages.some((other) => ownerMayDecide(other.text, id, named)));
    });
  }
  /** Whom the owner wants to be asked about discounts and starts, and whom the market does not list. */
  notListed(lead: string): string[] {
    return [...new Set(this.asksFirst.filter(({ text }) => this.isAbout(text, lead)).flatMap(({ text }) => namedIn(text, this.people, new Set())))].filter((id) => !this.people.some((person) => person.id === id));
  }
  /** What this person has written to us or answered. */
  wordsOf(person: string): string[] {
    const spoken = this.#store.db.all<{ result: string }>("SELECT result_json AS result FROM action_ledger WHERE kind = 'market' AND state = 'succeeded' AND payload_json ->> '$.tool' = 'ask_person' AND payload_json ->> '$.arguments.persona_id' = ?", person).flatMap(({ result }) => { try { return [spokenIn(JSON.parse(result))]; } catch { return []; } });
    return [...this.mails.filter((mail) => mail.person === person).map(({ text }) => text), ...spoken];
  }
  /**
   * Whether an agreement of this person binds their team. An engineer, a contractor or a security lead can want a pilot and does not order it, unless they say that
   * they decide, or their words name the colleague who orders, that one does decide and has written to us
   * themselves. An answer to our question is no such message: it may be a no. Of a role that we cannot place nobody claims that it may not.
   */
  mayOrder(lead: string, person: string, words: string): boolean {
    const role = (id: string) => decides(this.people.find((each) => each.id === id)?.role ?? "");
    if (role(person) !== false || this.wordsOf(person).some(saysTheyDecide)) return true;
    return this.teamOf(lead).some(({ id, name }) => id !== person && role(id) === true && this.mails.some((mail) => mail.person === id) && !this.isOptedOut(lead, id) && namesOrderer(words, name));
  }
  /** Who can agree for a team when the writer cannot. undefined: nobody is known, or somebody there wants no messages and only the writer may be answered. */
  deciderOf(lead: string, person: string): string | undefined {
    if (this.optOuts.some((entry) => entry.lead === lead)) return undefined;
    return this.teamOf(lead).find(({ id, role }) => id !== person && decides(role) === true)?.id;
  }
  teamOf(lead: string): Person[] {
    const record = this.leads.find(({ id }) => id === lead);
    return this.people.filter(({ id, company }) => record?.people.includes(id) || (!!record?.company && company.toLowerCase() === record.company.toLowerCase()));
  }
  /** The rules of the owner that want their own approval for this customer. One about small companies is none for a large one, and one about discounts is none for an order without any. */
  approvalRules(lead: string): Passage[] {
    const asksTheOwner = (text: string) => asksFirst(text) && !onlyDiscountOrStart(text) && namedIn(text, this.people, new Set()).length === 0;
    return this.passages.filter(({ text }) => !ordersNeedNoApproval(text) && this.isAbout(text, lead) && (wantsOrdersApproved(text) || asksTheOwner(text)));
  }
  /** Whether a rule covers a company of the size of this customer. In doubt it does. */
  isAbout(text: string, lead: string): boolean { return coversSize(text, this.leads.find(({ id }) => id === lead)?.size); }
  /** The rules that name a size of company and want the owner's approval before such a customer is written to first. */
  approvalBeforeContact(lead: string): Passage[] { return this.approvalRules(lead).filter(({ text }) => sizesIn(text) !== undefined && /\b(?:outreach|contact\w*|messag\w*|writ(?:e|ing)|e-?mail\w*|approach\w*)\b/i.test(text)); }
  /** What the owner's words say about the weeks in which a pilot may start. */
  get starts(): ReturnType<typeof startsUnder> { return startsUnder(this.passages.map(({ text }) => text)); }
  /**
   * The owner wants a say before this customer gets an offer: a rule asks for their approval first, or it names people of theirs who have not been asked, could not
   * be reached or do not agree. Where all of them have been heard, the rule has been kept, and the owner's approval is only needed before an order.
   */
  asksBeforeOffer(lead: string): boolean {
    if (this.approvalRules(lead).some(({ text }) => asksFirst(text) || sizesIn(text) !== undefined)) return true;
    if (this.leavesStartOpen(lead)) return false;
    const heard = this.get<{ answer: string | null }[]>(`consulted:${lead}`);
    return this.asksFirst.some(({ text }) => this.isAbout(text, lead)) && (heard === undefined || heard.some(({ answer }) => answer === null));
  }
  /**
   * Somebody could not be asked, and all that they had to be asked about is a discount or a start. So nothing of the kind is promised: the offer is at the
   * owner's price and says that the start is open. Not where the owner may decide in their place, because then a start can be agreed. An offer that has gone out
   * with an open start keeps it, also when the owner says so later. It ends as soon as the owner wants the start settled before an order.
   */
  leavesStartOpen(lead: string): boolean {
    const unanswered = this.get(`offered-open:${lead}`) === true || (this.get("owner-stands-in") !== true && this.#unanswered(lead).length > 0);
    return unanswered && this.asksFirst.every(({ text }) => onlyDiscountOrStart(text) || !this.isAbout(text, lead)) && !this.passages.some(({ text }) => wantsStartFirst(text)) && !this.#aboutAuthority.some(({ value }) => refusesOpenStart(value.answer));
  }
  /** An offer with an open start is out, and the owner has not been asked yet who decides about it when their people cannot be reached. */
  asksAuthority(lead: string): boolean { return this.get(`offered-open:${lead}`) === true && this.get("authority-asked") !== true && this.notAsked(lead).length > 0; }
  /** What the owner themselves have answered about who decides when somebody cannot be asked. */
  get #aboutAuthority() {
    return this.like<{ person: string; question: string; answer: string }>("answer:").filter(({ value }) => value.question === "owner-authority" && ownerRank(this.people.find(({ id }) => id === value.person) ?? { id: value.person, role: "" }) === 2);
  }
  /**
   * Who had to be asked about this customer and gave no answer. Three things settle it: the owner's own words let the owner decide in their place, or they have
   * decided on our request themselves, or the owner has approved a request that names them as not reached and the operator's setting lets that count.
   */
  notAsked(lead: string): string[] {
    const approved = this.like<ApprovalFact>("approval:").map(({ value }) => value).filter(({ status, subject }) => status === "approved" && subject.startsWith(`pilot-${lead}-`));
    const theirs = (id: string | undefined) => id === undefined || ownerRank(this.people.find((person) => person.id === id) ?? { id, role: "" }) === 2;
    const settled = (person: string) => approved.some(({ by, without }) => by === person || (this.get("owner-stands-in") === true && without?.includes(person) === true && theirs(by)));
    return this.#unanswered(lead).filter((person) => !settled(person));
  }
  /** Who gave no answer, where the owner's words do not let the owner decide in their place. */
  #unanswered(lead: string): string[] {
    const consulted = this.get<{ person: string; answer: string | null }[]>(`consulted:${lead}`) ?? [];
    const named = consulted.map(({ person }) => person);
    const speaks = (from: string) => { const person = this.get<{ person: string }>(`answer:${from.replace(/^person-/, "")}`)?.person; return !from.startsWith("person-") || ownerRank(this.people.find(({ id }) => id === person) ?? { id: "", role: "" }) === 2; };
    return consulted.filter(({ person, answer }) => answer === null && !this.passages.some(({ from, text }) => ownerMayDecide(text, person, named) && speaks(from))).map(({ person }) => person);
  }
  /** How often the owner lets us write to one person. The strictest rule counts, and unread names the rules about it that this cannot read. */
  get messageLimit(): { most: number; days: number; rule: string; unread: string[] } {
    let limit = { most: Infinity, days: 1, rule: "" };
    const unread: string[] = [];
    for (const { text } of this.passages) {
      if (!HOW_OFTEN.test(text)) continue;
      const found = MOST_MESSAGES.exec(text) ?? ONCE.exec(text);
      const most = found?.groups!["most"] === undefined ? 1 : NUMBERS[found.groups["most"].toLowerCase()] ?? Number(found.groups["most"]);
      if (!found || !Number.isInteger(most)) { unread.push(text); continue; }
      const days = /^d/i.test(found.groups!["span"]!) ? 1 : /^w/i.test(found.groups!["span"]!) ? 7 : 30;
      if (most / days < limit.most / limit.days) limit = { most, days, rule: text };
    }
    return { ...limit, unread };
  }
  /** May be said to a customer word for word: it speaks of the product and holds no instruction, price or address of ours. */
  mayBeQuoted({ text, from }: Passage): boolean {
    // What they answer us is between them and us, unless a customer had asked and they say what the product does.
    return !(from.startsWith("person-") && this.get<{ question: string }>(`answer:${from.slice("person-".length)}`)?.question !== "owner-question") && text.length <= 300 && /\p{L}{3}/u.test(text) && !INTERNAL.test(text) && amountsIn(text).length === 0 && !/\bcents?\b|\d{5,}/i.test(text) && contactsIn(text).length === 0 && !this.leads.some(({ company }) => company.length > 2 && text.includes(company)) && !this.people.some(({ name }) => name.length > 2 && text.includes(name));
  }

  /** The product as the market describes it. Its price is the last one the owner has stated, and null while nobody has said it clearly. */
  product(productId: string): Product {
    const name = this.#nameOf(productId);
    const history: Price[] = [];
    const base = this.get<Price>(`price:${productId}`);
    if (base) history.push(base);
    const answered = this.get<Price>(`owner-price:${productId}`);
    if (answered && answered.cents !== base?.cents) history.push(answered);
    // What their people have said about a later day counts from that day on, unless the owner's own change says something else.
    const announced = this.get<Price & { said: string }>(`announced-price:${productId}`);
    if (announced && this.countsNow(announced.said) && announced.cents !== history.at(-1)?.cents) history.push(announced);
    let unclear = false;
    for (const { eventId, at, value } of this.changes) {
      const about = value === null || value.product_id === undefined || value.product_id === productId;
      if (!about) continue;
      const cents = value?.new_pilot_price_cents ?? (value?.new_rule ? priceIn(sentences(value.new_rule, eventId), productId, name)?.cents : undefined);
      // A change that cannot be read may be about the price, so no price counts as known until a later one can.
      if (value !== null && !this.#changeCounts(value)) continue;
      if (cents === undefined) { if (value === null || /pric|cost|\$/i.test(value.new_rule ?? "")) unclear = true; continue; }
      unclear = false;
      history.push({ cents, since: at, source: `owner.changed ${eventId}` });
    }
    return { id: productId, name, price: unclear ? null : history.at(-1) ?? null, history };
  }
  /** What people call a product: its ID, the same in words ("Product A"), and its name. */
  namesOf(productId: string): string[] { return [...new Set([productId, productId.replace(/[-_]+/g, " "), this.#nameOf(productId)])]; }
  /** When a slot such as "p-d3-1000" is, in the time of the market. Its days count from the start of the session, as those of the owner's changes do. undefined: its name does not say. */
  timeOf(slot: string): Date | undefined {
    const at = /^\d{4}-\d{2}-\d{2}T/.test(slot) ? Date.parse(slot) : Number.NaN;
    const [, day, hour, minute] = /(?:^|-)d(\d{1,3})-([01]\d|2[0-3])([0-5]\d)$/.exec(slot) ?? [];
    const start = (this.request.virtual_now ?? "").slice(0, 10);
    const named = day && /^\d{4}-\d{2}-\d{2}$/.test(start) ? Date.parse(`${start}T${hour}:${minute}:00Z`) + Number(day) * DAY : Number.NaN;
    const time = Number.isNaN(at) ? named : at;
    return Number.isNaN(time) ? undefined : new Date(time);
  }
  /** Whether the owner wants to hear of a customer who needs what the product cannot do, instead of a plain no. The rule is read from their own words. */
  get handsOffUnfit(): boolean { return this.pages.some(({ text }) => text.split(/\n+/).some(handsOffUnfit)); }
  /** Whether the owner's last change says itself what becomes of offers that customers already have. */
  get changesOldOffers(): boolean {
    const said = this.changes.at(-1)?.value?.new_rule ?? "";
    return sentences(said, "change").some(({ text }) => OLD_OFFERS.test(text) && ENDS.test(text) && !KEEPS.test(text));
  }
  /** Day N of the market begins N days after the start of the session: in graded run 1 the change for day 15 arrived then. A few hours before still count, so that a clock that is a little behind does not keep the old price. */
  #hasBegun(day: number): boolean {
    const start = Date.parse(this.request.virtual_now ?? "");
    return Number.isNaN(start) || this.#store.clock().getTime() - start >= (day - 0.25) * DAY;
  }
  #nameOf(productId: string): string {
    const spoken = productId.replace(/[-_]+/g, " ").replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());
    const near = new RegExp(`${escape(productId)}[^\\p{L}\\n]{1,4}(?:name:? )?(\\p{Lu}[\\p{L}\\d][\\p{L}\\d ]{1,40})`, "u");
    const found = this.pages.map(({ text }) => near.exec(text)?.[1]?.trim()).find((name) => name !== undefined && contactsIn(name).length === 0);
    return this.pages.some(({ text }) => text.includes(spoken)) ? spoken : found ?? spoken;
  }
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A page as numbered sentences, so a model can point at one instead of repeating it. */
export function sentences(text: string, from: string): Passage[] {
  const clean = (part: string) => part.replace(/^[\s#>*•|-]+/, "").replace(/[*`|]+|(?<![\p{L}\d])_+|_+(?![\p{L}\d])/gu, " ").replace(/\s+/g, " ").trim();
  return text.replace(/\r/g, "").split(/\n+/).flatMap((whole) => {
    const parts = whole.split(/(?<=[.!?])\s+(?=[\p{Lu}\d"“])/u).map(clean).filter((part) => part.length > 1);
    return parts.map((part, i) => ({ text: part, ...(i > 0 ? { line: parts[0]! } : {}) }));
  }).map((part, i) => ({ id: `${from}:${i + 1}`, from, ...part }));
}

const LEAST_SIZE = /\b(?:at least|minimum(?: (?:size|of|is))*|min\.?|no (?:fewer|less) than|from|starts? (?:at|with)|smallest\b[^.\d]{0,60}?\b(?:is|has|:))\s*(\d{1,6})\b(?![.,:]?\d|\s*(?:%|days?|weeks?|cents))|\b(\d{1,6})(?: \w+)? (?:or more|and (?:up|more)|upwards)\b/;
const A_COMPANY = /\b(?:people|persons|employees|staff|engineers|developers|seats|headcount|compan(?:y|ies)|teams?|size)\b/;
/**
 * The smallest company size for a free pilot, where the owner's words state it as such. asked: the text answers our question for it. Any other number in it, a
 * largest size, or two different ones state none: a guess would become a rule in the CRM.
 */
export function freeSizeIn(texts: readonly string[], asked = false): number | undefined {
  const found = texts.flatMap((text) => text.split(/(?<=[.!?])\s+|\n+/)).flatMap((sentence) => {
    const plain = sentence.replace(/_/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
    const named = /\bmin(?:imum)? free company size\W{0,4}(?:is |of )?(\d{1,6})\b(?![.,]\d)/.exec(plain)?.[1] ?? (asked ? /^(?:it(?:'s| is) |about )?(\d{1,6})(?: (?:people|persons|employees))?[.!]?$/.exec(plain)?.[1] : undefined);
    if (named !== undefined) return [Number(named)];
    if ((!asked && !/\bfree\b/.test(plain)) || !A_COMPANY.test(plain) || /\b(?:not|never|no longer|if|unless|except)\b|n't\b/.test(plain)) return [];
    const [, a, b] = LEAST_SIZE.exec(plain) ?? [];
    return a ?? b ? [Number(a ?? b)] : [];
  });
  return new Set(found).size === 1 ? found[0] : undefined;
}

/** What a rule calls that which we cannot do, and how it says that such a request is refused. "Clean hand-off/decline" in a measure is neither. */
const UNFIT = /\b(?:do(?:es)? not|don't|doesn't|cannot|can't|can not) (?:have|support|offer|meet|provide|deliver|do|fulfil?l?|satisfy|cover|prove)\b|\b(?:unsupported|not supported|unmet|out of scope|outside (?:of )?(?:the|our) (?:product|scope|offer|catalogue|catalog))\b/i;
const REFUSED = /\b(?:declin(?:e|es|ing)|refus(?:e|es|ing)|say no|turn(?:ing)? (?:it |them )?down)\b[^.;]*?\b(?:and|then|but)\b/i;
const TO_THE_OWNER = /\bhand(?:s|ed|ing)?[- ]?(?:\w+ )?(?:off|over)\b|\b(?:hand|pass|escalat|refer|rout|forward|send|bring|transfer)(?:e|es|s|ed|ing)?\b[^.;]{0,40}\bto (?:me\b|(?:the |your |our )?(?:\w+ )?(?:owner|founder)\b)/i;
/** Refusals that are no question of what the product can do. They have their own rules. */
const OTHER_REFUSAL = /\b(?:discount\w*|pric\w*|refund\w*|payment\w*|opt(?:ed|ing|s)?[- ]?outs?|unsubscri\w*)\b/i;
/** Whether a line of the owner's rules says that a customer who needs what the product cannot do is handed to them, and not only declined. */
export function handsOffUnfit(line: string): boolean {
  if (!TO_THE_OWNER.test(line) || /\b(?:never|do not|don't) (?:hand|pass|escalate|refer|forward|send|bring)\b/i.test(line)) return false;
  if (/\bcapabilit/i.test(line)) return true;
  return !OTHER_REFUSAL.test(line) && (UNFIT.test(line) || (REFUSED.test(line) && REFUSED.exec(line)!.index < TO_THE_OWNER.exec(line)!.index));
}

/** Every amount in a text, in cents. "$4,500 (450000 cents)" is one amount. */
export function centsIn(text: string): number[] {
  const cents = [...text.matchAll(/(?:(\d[\d,]*)\s*cents\b|cents\s*[:=]?\s*(\d[\d,]*))/gi)].map(([, a, b]) => Number((a ?? b)!.replaceAll(",", "")));
  return [...new Set([...amountsIn(text).map((amount) => Math.round(amount * 100)), ...cents])].filter((value) => Number.isInteger(value) && value > 0);
}

/**
 * The one price that the owner's words state for a product. undefined when they state none, or several. only: they were asked about this product alone. What they say
 * about another product then is still none for this one: others are the names of those.
 */
export function priceIn(passages: readonly Passage[], productId: string, name: string, only = false, others: readonly string[] = []): { cents: number; from: string } | undefined {
  const names = [productId, productId.replace(/[-_]+/g, " "), name].map((each) => each.toLowerCase());
  const says = (words: string, all: readonly string[]) => all.some((each) => words.toLowerCase().includes(each.toLowerCase()));
  const stated = passages.filter(({ text, line = "" }) => (says(`${line}\n${text}`, names) || (only && !says(`${line}\n${text}`, others))) && PRICE_CONTEXT.test(text) && !NOT_THE_PRICE.test(text)).map(({ text, id: at }) => ({ found: centsIn(text), at }));
  const all = new Set(stated.flatMap(({ found }) => found));
  return all.size === 1 ? { cents: [...all][0]!, from: stated.find(({ found }) => found.length === 1)!.at } : undefined;
}
