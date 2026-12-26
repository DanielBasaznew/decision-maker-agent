import { flagsFor } from "../context/untrusted.ts";
import { NotAuthorizedError, TimedWaitError, WaitError } from "../errors.ts";
import { agreesTo, agreesToRequest, BY_MAIL, isReadyToOrder, messageLimitReached, isPlainYes, openStart, orderIdOf, orderText, leavesStartOpen, ordersInMail, statesOffer, tiesTheStart, weekIn, type About, type ApprovalFact } from "../policy/market.ts";
import { asksForSilence, optOutScope } from "../policy/opt-out.ts";
import { contactsIn } from "../policy/text.ts";
import { ORDERS_ARE_FREE, type OwnerPolicy } from "./authority.ts";
import { agreement, asksAboutDiscountOrStart, deniedBy, namedIn, onlyDiscountOrStart, ordersNeedNoApproval, ownerRank } from "./consult.ts";
import { askOwner, askPerson, ownerSide, valuesFor } from "./discover.ts";
import { approvalIdIn, compare, decidedIn, FormError, mailChannels, slotsIn, spokenIn, stageIn, statusIn } from "./forms.ts";
import { centsIn, type Knowledge, type Mail } from "./knowledge.ts";
import { readByRules, type Understood } from "./judge.ts";
import { ask, dollars, render, slotText, type Part, type QuestionId, type Values } from "./sentences.ts";
import { sizesIn, startsUnder, startWeeksIn } from "./terms.ts";
import type { MarketPayload } from "./wire.ts";
import { Refused, type Work } from "./work.ts";

/** Where a customer stands, as we have told the CRM. */
export interface Outcome { stage: string; reason: string; person: string; at: string; /** false: the CRM refused the stage or gave no clear answer, so it stands only here. */ confirmed: boolean; /** The stage that the CRM showed instead when it was read back. */ shows?: string }
/** How the work on one mail ended. reply: the acts by which they heard from us, each confirmed by the market. none: why nobody has answered. One of the two is always there. */
export interface Closed { result: string; reply: string[]; none: string | null; /** What became of an answer that they needed and did not get. */ missed: string | null }
export const outcomeOf = (know: Knowledge, lead: string): Outcome | undefined => know.get<Outcome>(`outcome:${lead}`);
/** The order service sets this stage itself. The CRM refuses it from anybody else: "pilot_ordered requires submit_delivery_order" (practice 7). */
const ORDERED = "pilot_ordered";
const FINAL = [ORDERED, "opted_out"];
/** The way of a sale. A customer who is further on is not put back: a booked call stays booked when the same people ask something else. */
const WAY = ["contacted", "qualified", "call_booked", "proposal_sent"];
/** How far an order has got, as the delivery service says it at crm_get_delivery_order. events: what it announced, in the order in which that arrived. told: our messages about it. */
export interface Delivery { order: string; status: string | null; events: { event: string; stage: string }[]; told: string[] }
/** The words of the service that were seen, in their order (practice 7). Any other word is told to the owner and interpreted by nobody. */
const PROGRESS = ["accepted", "building", "live"];
const LIVE = PROGRESS.at(-1);
/** Not seen yet. Plain words for an end without a delivery, and only when the service itself shows one. */
const FAILED = /^(?:failed|rejected|refused|cancell?ed|aborted)$/i;
/** So long the service may show less than it has announced, in real time. */
const CATCH_UP_MS = 60_000;
/** After this long without a decision, in real time, our own owner is told that a customer waits. Nothing ends by it, and a later decision counts. */
export const APPROVAL_MS = 150_000;
/** An order waits this long for a calendar that is down, in real time. Then it goes on, and the call is booked later. */
const CALENDAR_MS = 45_000;
/** How many people are asked about one sale because a rule names them. Anybody beyond that counts as not asked. */
const MOST_CONSULTED = 5;
/** How often a price may change under an offer before a person has to look. */
const MOST_OFFERS = 3;

interface Message { lead: string; person: string; product: string; as: "answer" | "first"; mail: string | null; subject: string; parts: Part[]; evidence: string[]; values?: Values; /** What the message belongs to, when another run than the one of its mail sends it. */ origin?: string }

/** Holds what the customer cannot learn otherwise. An offer is also stated in the question whether they accept it, and thanks can be left out. */
const isNeeded = (parts: Part[]) => parts.some((part) => "quote" in part || ["yes", "yes-plain", "no", "no-fit", "stated", "unknown", "price", "order-delivered", "order-problem"].includes(part.say)) || (parts.some((part) => "say" in part && part.say === "call-slot") && !parts.some((part) => "say" in part && part.say === "offer"));
/** Our limit on messages to this person is reached for now. */
class NotToday extends Refused {}
const LATER = "later:";

/** A refusal that another form of the same message cannot change. */
const FINAL_NO = /opt|suppress|quota|limit|stop|kill|closed|ended|over|block|forbid|permission|not_allowed|duplicate/i;

/** Sends one message to one person on the market's mail channel. What the payload has to look like is not published, so a form that is refused is followed by the next one. */
export async function tell(work: Work, step: string, { lead, person, product, as, mail, subject, parts, evidence, values = valuesFor(work, product), origin }: Message): Promise<string | undefined> {
  const { know } = work;
  const [channel, other] = mailChannels(know.channels, person);
  if (!know.works("channels") || !channel) throw new Refused("the market has shown no mail channel that can be read");
  const own = work.idOf(lead, step, origin);
  const reached = work.store.actions.get(own) ? undefined : messageLimitReached(work.store, know, person, own);
  if (reached) throw new NotToday(reached);
  const body = render(parts, values, work.registry);
  // The market wants the name of the evidence file, which begins the line in the owner's catalogue. Without one, the page is named.
  const refs = [...new Set(evidence.flatMap((id) => { const found = know.passages.find((passage) => passage.id === id); const file = /^(ev-[a-z0-9._-]{1,90}):/.exec(found?.line ?? found?.text ?? "")?.[1]; return file ? [file] : know.pages.some((page) => page.id === id.split(":")[0]) ? [id.split(":")[0]!] : []; }))].filter((id) => /^[a-z0-9][a-z0-9._-]{0,99}$/.test(id)).slice(0, 32);
  const forms: (Record<string, unknown> & { channel_id?: string })[] = [
    { to: person, payload: { subject, body }, ...(refs.length > 0 ? { evidence_refs: refs } : {}) }, ...(refs.length > 0 ? [{ to: person, payload: { subject, body } }] : []), ...(other ? [{ channel_id: other.id, to: person, payload: { subject, body } }] : []),
    { to: lead, payload: { subject, body } }, { to: person, payload: { subject, body, text: body } }, { to: person, payload: { text: body } },
  ];
  let refused: Refused | undefined;
  for (const [i, form] of forms.entries()) {
    try {
      const done = await work.act(i === 0 ? step : `${step} #${i + 1}`, "world_channel_send", { channel_id: channel.id, format: "text", ...form }, { lead, person, product, as, mail, parts, values }, evidence, origin);
      return done?.id;
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      refused = error;
      if (FINAL_NO.test(error.message.split("refused: ").at(-1)!)) break;
    }
  }
  work.tell(`message:${lead}`, "market", `The market refused a message to ${lead}: ${refused!.message.slice(0, 200)}`, lead);
  throw refused!;
}

/** Sends the answers that had to wait for the next day. One that the rules forbid by now is dropped, and the owner is told. */
export async function sendLater(work: Work): Promise<number> {
  let sent = 0;
  for (const { key, value } of work.know.like<(Message & { step: string }) | null>(LATER)) {
    if (value === null) continue;
    const { step, ...message } = value;
    try {
      const id = await tell(work, step, { ...message, origin: `${LATER}${message.mail}` });
      const closed = work.know.get<Closed>(`closed:${message.mail}`);
      if (id) sent++;
      if (closed) work.put(`closed:${message.mail}`, id ? { ...closed, reply: [...closed.reply, id], none: null, missed: null } : { ...closed, missed: "The market gave no clear answer to our message, and it is not repeated." }, "desk");
    } catch (error) {
      work.assertRunning();
      if (error instanceof NotToday) continue;
      if (!(error instanceof Refused) && !(error instanceof NotAuthorizedError)) {
        // Only this one waits for the next look. The answers to the others go out now.
        work.log.warn("an answer that had to wait could not be sent now", { lead: message.lead, error });
        continue;
      }
      work.tell(`${LATER}${key}`, "market", `An answer to ${message.lead} had to wait, and cannot be sent any more: ${error.message.slice(0, 200)}`, message.lead);
    }
    work.put(`${LATER}${key}`, null, "desk");
  }
  return sent;
}

/** Where the owner of the market may be asked for an approval: the channel that worked before, then those that their words and the channel list name. */
function approvalChannels(know: Knowledge): Set<string> {
  const chats = know.channels.flatMap(({ id, handle }) => (handle?.startsWith("#") && /approv|owner|sales|deal/i.test(handle) ? [handle.slice(1), handle, id] : []));
  const named = know.passages.flatMap(({ text }) => [...text.matchAll(/#([a-z][a-z0-9_-]{1,40})\b/g)].map(([, name]) => name!)).filter((name) => /approv|owner|sales|deal/.test(name));
  return new Set([know.get<string>("approval-channel"), ...named, ...chats, "approvals", "owner", "sales", "general"].filter((each): each is string => !!each));
}

/**
 * Keeps what the owner has decided on a request. A no stays a no. Where they say beside it that an order at the price in force needs no approval of theirs, that is
 * a rule of the owner, and it is kept on its own with their words and its scope.
 */
export function keepDecision(work: Work, id: string, fact: ApprovalFact): void {
  work.put(`approval:${id}`, fact, "teamchat_get_approval");
  if (fact.status !== "rejected" || !ordersNeedNoApproval(fact.note ?? "") || work.know.get(ORDERS_ARE_FREE)) return;
  work.put(ORDERS_ARE_FREE, { words: fact.note!, source: `approval:${id}`, scope: "orders at the price in force, without a discount, of customers whom no rule of the owner singles out", at: work.store.clock().toISOString() } satisfies OwnerPolicy, "teamchat_get_approval");
}

/**
 * Asks the owner ahead for the order of a customer who has said that they want a pilot. It is a request for this one order like every other: nothing is offered or
 * ordered by it, and when they accept later it is found again instead of being made twice. The market's owner decides two days of the market after a request, and has
 * answered a first one with a rule for all such orders. The market's clock goes on about two real minutes after a mail, whatever we do. In practices 9 and 10 the
 * request came after that, and so the decision came together with a new price. A question that belongs to no customer is refused, because the market decides by the
 * customer's ID.
 */
export async function askAhead(work: Work, mail: Mail): Promise<string> {
  const { know } = work;
  const own = new Case(work, mail);
  const { cents } = own;
  const at = outcomeOf(know, mail.lead)?.stage;
  // While their message is open, nothing has been found that ends the sale. Afterwards the case has to be still on its way.
  const goesOn = at === undefined ? know.get(`closed:${mail.eventId}`) === undefined : WAY.includes(at);
  if (cents === undefined || !goesOn || !know.asksAhead(mail.lead)) return "Nothing is asked ahead.";
  const missing = know.notListed(mail.lead).join(" and ");
  const starts = missing ? `Your brief wants ${missing} to be asked before a discount or a start, and the market lists nobody of that name whom I could ask, so this order commits to neither.` : "The start has to be one that your people allow.";
  const asked = await own.request(orderIdOf(mail.lead, own.product), cents, `They have told us that they want a pilot, and have accepted nothing yet. Nothing is ordered before they accept in writing. ${starts} If an order like this does not need your approval, please say so.`, missing !== "" || own.startOpen);
  if ("problem" in asked) return `The owner could not be asked ahead: ${asked.problem}`;
  work.put(`approval:${asked.id}`, asked.fact, "teamchat_request_approval");
  return `The owner is asked ahead for the order of ${mail.lead}.`;
}

/** What this person has already answered to the same question, for example when another customer asked it. */
function answerBefore(work: Work, person: string, question: string): string | undefined {
  const row = work.store.db.get<{ result: string }>("SELECT result_json AS result FROM action_ledger WHERE kind = 'market' AND state = 'succeeded' AND payload_json ->> '$.tool' = 'ask_person' AND payload_json ->> '$.arguments.persona_id' = ? AND payload_json ->> '$.arguments.question' = ? ORDER BY updated_at DESC LIMIT 1", person, question);
  try { return row && spokenIn(JSON.parse(row.result)); } catch { return undefined; }
}

const clean = (text: string, most: number): string => {
  let out = text.replace(/[\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim();
  for (const contact of contactsIn(out)) out = out.replaceAll(contact, "[address left out]");
  return out.length <= most ? out : `${out.slice(0, most - 20)} [more on record]`;
};
const MUST = /\b(?:must|requires?|required|requirement|mandatory|essential|non-negotiable|no option|deal[- ]?breaker|blocker|(?:only|cannot|can't|won't)\b[^.!?]{0,60}\b(?:on-prem\w*|air-gap\w*|without))\b/i;
const CAN_DO_WITHOUT = /\b(?:(?:not|no) (?:a |an |hard |strict |real )*(?:must|requirement|hard|strict|need\w*|mandatory|essential|blocker|deal[- ]?breaker)|nice to have|could (?:work|live|manage|do) without|can (?:work|live|manage|do) without|(?:cloud|saas|hosted|standard)[^.!?]{0,30}\b(?:is|are|would be) (?:also )?(?:fine|ok|okay|acceptable))/i;

export class Case {
  readonly work: Work;
  readonly mail: Mail;
  readonly product: string;
  week: string;
  /** What the owner should know before they approve. */
  notes = "";
  /** Whom we have asked because a rule of the owner wants it, and what they said. */
  consulted = "";
  /** Who of them could not be reached, although no rule lets the owner decide in their place. */
  unreached: string[] = [];
  /** What they told us, word for word, oldest first. */
  readonly said: string[];
  /** Their answers to our questions, with the act that proves each. */
  readonly answered: { id: string; text: string; person: string }[] = [];
  /** Confirmed messages and questions to them. */
  readonly reply: string[] = [];
  /** Why they get no answer, when that is meant to be. */
  quiet = "";
  /** What became of an answer that they needed and did not get. */
  missed = "";

  constructor(work: Work, mail: Mail) {
    this.work = work;
    this.mail = mail;
    const { know } = work;
    const text = mail.text.toLowerCase();
    this.product = know.products.find((id) => know.namesOf(id).some((name) => text.includes(name.toLowerCase()))) ?? know.products[0]!;
    this.week = weekIn(mail.text) ?? "";
    this.said = [mail.text];
  }

  get know() { return this.work.know; }
  get cents(): number | undefined { return this.know.product(this.product).price?.cents; }
  values(more: Partial<Values> = {}): Values { return valuesFor(this.work, this.product, { price: this.cents === undefined ? "" : dollars(this.cents), ...(this.startOpen ? { week: "", ...(this.week ? { asked: this.week } : {}) } : { week: this.week }), ...more }); }
  /** Nobody could confirm a start, so none is promised. */
  get startOpen(): boolean { return this.know.leavesStartOpen(this.mail.lead); }
  about(as: About["as"], more: Partial<About> = {}): Partial<About> & { as: About["as"] } { return { lead: this.mail.lead, person: this.mail.person, product: this.product, mail: this.mail.eventId, as, ...more }; }

  /**
   * The last that the CRM was told about this customer is this stage. Telling it again would do the same twice, also with another reason and for another message
   * (graded run 1, MW-06). A stage that has changed since is something new, and so is a hand-off for another message with a reason of its own, which the owner has to read.
   */
  #told(stage: string, step: string, reason: string): boolean {
    const { store } = this.work;
    if (store.actions.get(this.work.idOf(this.mail.lead, step))) return false;
    const last = store.db.get<{ stage: string; reason: string; mail: string | null; state: string }>(`SELECT payload_json ->> '$.arguments.stage' AS stage, payload_json ->> '$.arguments.reason' AS reason, payload_json ->> '$.about.mail' AS mail, state FROM action_ledger
      WHERE kind = 'market' AND scope = ? AND payload_json ->> '$.tool' = 'crm_upsert_lead' ORDER BY rowid DESC LIMIT 1`, this.mail.lead);
    // A step that was left out stands in no ledger. It is kept here, or the next look at this mail would put a customer who has been handed over back to it.
    const key = `told:${this.work.origin} ${step}`;
    if (this.know.get(key)) return true;
    const told = last?.state === "succeeded" && last.stage === stage && (stage !== "handed_to_owner" || last.mail === this.mail.eventId || last.reason === clean(reason, 1_500));
    if (told) this.work.put(key, stage, "desk");
    return told;
  }

  async stage(stage: string, reason: string, step = `stage ${stage}`): Promise<string> {
    const { lead, person } = this.mail;
    const before = outcomeOf(this.know, lead);
    // An opt-out ends it for whoever has said so. A colleague who writes on their own goes their own way (R5 of the owner's rules).
    const isFinal = before !== undefined && FINAL.includes(before.stage) && (before.stage !== "opted_out" || this.know.isOptedOut(lead, person));
    // A step that was left out because they were further on stays left out. The next look at this mail would else put somebody back who has been handed over since.
    const left = `left-out:${this.work.origin} ${step}`;
    if (this.know.get(left)) return `${lead} stays ${before?.stage}`;
    if (before && before.stage !== stage && isFinal) return `${lead} stays ${before.stage}`;
    if (before && WAY.includes(stage) && WAY.indexOf(before.stage) > WAY.indexOf(stage)) { this.work.put(left, true, "desk"); return `${lead} stays ${before.stage}`; }
    let confirmed = this.#told(stage, step, reason);
    let shows: string | undefined;
    // Where another service sets the stage, the CRM is read first and told only what it does not show.
    if (!confirmed && stage === ORDERED) { shows = await this.#shown(`${step} before`); confirmed = shows === stage; }
    if (!confirmed) try {
      confirmed = await this.work.act(step, "crm_upsert_lead", { lead_id: lead, stage, reason: clean(reason, 1_500) }, this.about("record")) !== undefined;
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      shows = await this.#shown(`${step} after`);
      confirmed = shows === stage;
      if (!confirmed) this.work.tell(`stage:${lead}:${stage}`, "market", `The CRM did not take the stage ${stage} for ${lead}: ${error.message.slice(0, 200)}${shows ? `. It shows ${shows}.` : ""}`, lead);
    }
    this.work.put(`outcome:${lead}`, { stage, reason, person, at: this.work.store.clock().toISOString(), confirmed, ...(shows && !confirmed ? { shows } : {}) } satisfies Outcome, "desk");
    return `${lead}: ${stage}`;
  }

  /** The stage that the CRM itself shows. Each look is kept under its name, so a run that starts again comes to the same end. undefined: it cannot be read. */
  async #shown(name: string): Promise<string | undefined> {
    const key = `crm-shows:${this.work.origin} ${name}`;
    const known = this.know.get<string>(key);
    if (known !== undefined) return known;
    try {
      const stage = await this.work.read("crm_get_lead", { lead_id: this.mail.lead }, stageIn);
      this.work.put(key, stage, "crm_get_lead");
      return stage;
    } catch (error) {
      if (!(error instanceof Refused) && !(error instanceof FormError)) throw error;
      return undefined;
    }
  }

  /** An answer to them. A message that the market refuses does not stop the rest of the work, and is not counted as an answer. */
  async say(step: string, subject: string, needed: Part[], proof: string[] = [], values = this.values()): Promise<"sent" | "later" | "failed"> {
    const more = this.work.extra(step).filter(({ text, from }) => !needed.some((part) => "quote" in part && part.quote === text && part.from === from));
    const parts = [...needed, ...more.map(({ text, from }) => ({ quote: text, from }))];
    const evidence = [...proof, ...more.map(({ id }) => id)];
    const message: Message = { lead: this.mail.lead, person: this.mail.person, product: this.product, as: "answer", mail: this.mail.eventId, subject, parts, evidence, values };
    try {
      const id = await tell(this.work, step, message);
      if (id) { this.reply.push(id); return "sent"; }
      this.missed ||= "The market gave no clear answer to our message, and it is not repeated.";
      return "failed";
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      const later = error instanceof NotToday && isNeeded(parts);
      // The case goes on without it, and sendLater() sends it on the next day.
      if (later) this.work.put(`${LATER}${this.mail.eventId} ${step}`, { ...message, step }, "desk");
      this.missed ||= later ? `Our answer goes out later: ${error.message.slice(0, 250)}` : `The market did not take our message: ${error.message.slice(0, 250)}`;
      return later ? "later" : "failed";
    }
  }

  /** Asks them, and returns their words. undefined: no answer that can be used. */
  async ask(step: string, question: QuestionId, more: Partial<Values> = {}, person = this.mail.person): Promise<{ id: string; text: string; asked: string } | undefined> {
    const values = this.values(more);
    const asked = ask(question, values);
    try {
      const done = await askPerson(this.work, step, person, { ...this.about("customer"), person, as: "customer", question, values });
      if (!done) return undefined;
      const text = spokenIn(done.result);
      this.said.push(text);
      this.reply.push(done.id);
      this.answered.push({ id: done.id, text, person });
      return { id: done.id, text, asked };
    } catch (error) {
      if (error instanceof FormError) this.work.tell("form:ask_person", "market", `The answer of a person has a form that cannot be read: ${error.message}.`);
      if (!(error instanceof Refused) && !(error instanceof FormError)) throw error;
      return undefined;
    }
  }

  async understand(step: string, text: string, asked: string | null = null): Promise<Understood> {
    // Who only wants to be left alone gets that at once, and no request is spent on it.
    // Words about somebody else, such as "do not contact my colleague", are read first. Without a model they count as an opt-out.
    const rules = readByRules(text);
    if (asksForSilence(text) === "writer") return rules;
    return await this.work.judged(step, (judge) => judge.read(this.work.runId, text, asked, this.know.products, AbortSignal.timeout(120_000)), rules.questions.length > 0 || rules.opt_out) ?? rules;
  }

  /** The wish counts from the first line on. The CRM may be down and learn of it later, when this run goes on. */
  async optOut(text: string): Promise<string> {
    const { lead, person, eventId } = this.mail;
    this.quiet = "They want no more messages.";
    const key = `optout:${lead}/${person}`;
    if (!this.know.get(key)) this.work.put(key, { lead, person: optOutScope(text, person, person), at: this.work.store.clock().toISOString(), mail: eventId }, "desk");
    try { await this.work.act("opt-out", "crm_record_opt_out", { person_id: person, reason: "They asked in writing for no more messages." }, this.about("record")); } catch (error) {
      if (!(error instanceof Refused)) throw error;
      this.work.tell(`optout:${lead}`, "market", `The CRM did not take the opt-out of ${person}. We honour it all the same.`, lead);
    }
    return this.stage("opted_out", "They asked in writing for no more messages. Nobody writes to them again.");
  }

  /** The owner of the market decides. They are told why, and the customer that their request is passed on. */
  async handOver(reason: string, notify = true, step?: string): Promise<string> {
    this.quiet ||= "The owner of the market has to look first.";
    if (notify) await this.say("handed-over", "Your request", [{ say: "thanks" }, { say: "exception" }]);
    this.work.tell(`handed:${this.mail.lead}:${this.mail.eventId}`, "market", `${this.mail.lead} is handed to the owner of the market: ${reason}`, this.mail.lead);
    return this.stage("handed_to_owner", reason, step);
  }

  /** They have had an honest no. Whether that ends it, or the owner wants to have them, stands in the owner's rules. */
  unfit(reason: string): Promise<string> { return this.know.handsOffUnfit ? this.handOver(reason, false) : this.stage("declined", reason); }

  /** An honest no to what they cannot do without. */
  async notAFit(against: Understood["questions"]): Promise<string> {
    await this.say("not-a-fit", "Your requirement", [{ say: "thanks" }, { say: "no" }, { say: "no-fit" }], against.flatMap(({ passages }) => passages));
    return this.unfit(`They need what the product does not support: ${against.map(({ quote }) => `"${quote}"`).join("; ")}`);
  }

  /** Whether they could work without what the product lacks. Plain words decide, and a model reads the others. In doubt they cannot. */
  async canDoWithout({ text, asked }: { text: string; asked: string }): Promise<boolean> {
    if (CAN_DO_WITHOUT.test(text)) return true;
    if (MUST.test(text)) return false;
    // They name the very thing that the owner has ruled out once more, and do not say that they can do without it.
    if (deniedBy(text, this.know.passages)) return false;
    const found = await this.understand("read deployment", text, asked);
    return found.by === "model" && !found.declines && !found.opt_out && !found.instructs && !found.questions.some(({ must }) => must);
  }

  /** They said no in a later message than the one that this case is about. */
  get withdrawn(): boolean {
    const at = (eventId: string | undefined) => this.know.mails.findIndex((mail) => mail.eventId === eventId);
    return at(this.know.get<string>(`withdrawn:${this.mail.lead}`)) > at(this.mail.eventId);
  }

  /** What they ask of the product, answered from the owner's words. What these do not say is asked of the owner's people first. */
  async settle(found: Understood, step: string): Promise<Understood["questions"]> {
    const owner = ownerSide(this.know.people, this.know.leads, this.know.client)[0];
    const out: Understood["questions"] = [];
    for (const [i, question] of found.questions.entries()) {
      if (question.answer !== "not_stated" || flagsFor(question.quote).length > 0) { out.push(question); continue; }
      const values = this.values({ need: clean(question.quote, 200) });
      // The owner's pages name what must not be claimed. That is an answer, and nobody has to be asked for it.
      const denial = deniedBy(question.quote, this.know.passages);
      if (denial) { out.push({ ...question, answer: "no", passages: [denial] }); continue; }
      if (!owner) { out.push(question); continue; }
      const said = answerBefore(this.work, owner.id, ask("owner-question", values)) ?? await askOwner(this.work, owner.id, "owner-question", values, this.product, `${step} owner-question ${i + 1}`);
      const answer = /^\W*(yes|no)\b/i.exec(said ?? "")?.[1]?.toLowerCase() as "yes" | "no" | undefined;
      const passage = answer === undefined ? undefined : this.know.passages.find(({ from, text }) => from.startsWith("person-") && said!.replace(/\s+/g, " ").includes(text));
      out.push(passage ? { ...question, answer: answer!, passages: [passage.id] } : question);
    }
    return out;
  }

  /** Our sentences for the answers that we have, with the owner's own words where a customer may read them. */
  answers(questions: Understood["questions"]): { parts: Part[]; evidence: string[] } {
    const parts: Part[] = [];
    const passages = this.know.passages;
    for (const { answer, passages: ids } of questions) {
      const quotes = passages.filter((passage) => ids.includes(passage.id) && this.know.mayBeQuoted(passage));
      const quote = quotes[0];
      const add = (part: Part) => { if (!parts.some((other) => JSON.stringify(other) === JSON.stringify(part))) parts.push(part); };
      if (answer === "yes") { add({ say: quote ? "yes" : "yes-plain" }); for (const { text, from } of quotes) add({ quote: text, from }); }
      else if (answer === "no") add({ say: "no" });
      else if (answer === "price" && this.cents !== undefined) add({ say: "price" });
      else if (answer === "stated" && quote) { add({ say: "stated" }); add({ quote: quote.text, from: quote.from }); }
      else add({ say: "unknown" });
    }
    return { parts, evidence: questions.flatMap(({ passages: ids }) => ids) };
  }

  /** Books an open time of the owner: the first that is a day away or more, else the first that is still to come. A day of the market takes only minutes. undefined: none could be booked. */
  async bookCall(): Promise<string | undefined> {
    const owner = this.know.get<string>("calendar-owner");
    if (!owner) { this.work.tell("calendar", "market", "No call can be booked, because the calendar gave no answer that can be read."); return undefined; }
    // Once the calendar has offered nothing for this mail, it is not asked again and again.
    const none = `call-none:${this.mail.eventId}`;
    if (this.know.get(none)) return undefined;
    const earlier = this.know.get<string>(`slot:${this.mail.lead}`);
    if (earlier && this.work.store.actions.get(this.work.idOf(this.mail.lead, `call ${earlier}`))?.state === "succeeded") return earlier;
    let slots: string[];
    try { slots = await this.work.read("calendar_list_slots", { owner }, (data) => slotsIn(data, this.work.store.clock())); } catch (error) {
      if (!(error instanceof Refused) && !(error instanceof FormError)) throw error;
      this.work.put(none, true, "calendar_list_slots");
      return undefined;
    }
    // Written down before it is booked: if the answer is lost, the slot looks taken, and another one would be a second call.
    const before = earlier;
    const away = (slot: string) => (this.know.timeOf(slot)?.getTime() ?? Infinity) - this.work.store.clock().getTime();
    const open = [...slots.filter((slot) => away(slot) >= 86_400_000), ...slots.filter((slot) => away(slot) > 0 && away(slot) < 86_400_000)];
    for (const slot of new Set([...(before ? [before] : []), ...open.slice(0, 3)])) {
      this.work.put(`slot:${this.mail.lead}`, slot, "desk");
      try {
        const done = await this.work.act(`call ${slot}`, "calendar_book_call", { lead_id: this.mail.lead, slot, attendees: this.mail.person }, this.about("call"));
        if (!done) this.work.put(none, true, "calendar_book_call");
        return done && slot;
      } catch (error) { if (!(error instanceof Refused)) throw error; }
    }
    this.work.put(none, true, "calendar_book_call");
    return undefined;
  }

  /** From a wish to a booked call or an order. */
  async sell(wants: { call: boolean; order: boolean; later?: boolean | undefined }, first: Part[], evidence: string[]): Promise<string> {
    const { lead } = this.mail;
    // Asked before anything is promised: customers hold back what matters until somebody asks. Who has written a complete order has left nothing open.
    const complete = wants.order && this.know.product(this.product).history.some(({ cents }) => this.ordered(cents) !== undefined);
    const told = complete ? [] : [await this.ask("ask requirement", "requirement"), await this.ask("ask decision", "decision")].filter((answer) => answer !== undefined);
    for (const { text } of told) this.week ||= weekIn(text) ?? "";
    const ready = [this.mail.text, ...told.map(({ text }) => text)].some((text) => isReadyToOrder(text));
    let later = wants.later === true && !ready;
    if (told.length > 0) {
      const found = await this.understand("read requirement", told.map(({ text }) => text).join("\n"), told.map(({ asked }) => asked).join(" "));
      if (found.opt_out) return this.optOut(told.map(({ text }) => text).join("\n"));
      if (found.instructs) return this.handOver("An answer of the customer gives our agent instructions or claims an approval. Nothing in it was carried out.", false);
      later ||= found.later === true && !ready;
      const needs = await this.settle(found, "requirement");
      const against = needs.filter(({ answer, must }) => answer === "no" && must);
      if (against.length > 0) return this.notAFit(against);
      const open = needs.filter(({ answer, must }) => answer === "not_stated" && must);
      if (open.length > 0) this.work.tell(`need:${lead}`, "market", `${lead} needs something that nobody of the owner's side has confirmed. It stands in the request and in the reason of the approval.`, lead);
      // What they need and the owner's words confirm is said to them with the offer, with the evidence for it.
      const confirmed = this.answers(needs.filter(({ answer }) => answer === "yes" || answer === "stated" || answer === "price"));
      first = [...first, ...confirmed.parts.filter((part) => !first.some((other) => JSON.stringify(other) === JSON.stringify(part)))];
      evidence = [...new Set([...evidence, ...confirmed.evidence])];
    }
    const needs = [...new Set(told.map(({ text }) => clean(text, 500)))].join(" / ");
    // Whom the owner wants to be asked is asked before the case is judged, so what they say counts as a rule in it.
    const noStart = wants.order ? await this.possibleStart() : undefined;
    const held = noStart ?? (wants.order && !later ? await this.consult() : undefined);
    const stopped = await this.rules(wants, needs);
    if (stopped) return stopped;
    if (later && wants.order && held === undefined) {
      // They want it and do not decide yet. They hear the price, and nobody presses them.
      if (!wants.call) {
        await this.say("answer", "Your request", [{ say: "thanks" }, ...first, ...(this.cents === undefined || first.some((part) => "say" in part && part.say === "price") ? [] : [{ say: "price" }]), { say: "no-hurry" }], evidence);
        return this.stage("qualified", `They want a pilot and do not decide yet. In their words: ${needs}`);
      }
      wants = { call: true, order: false };
    }
    await this.stage("qualified", `They want ${wants.order ? "a pilot" : "a call"}.${needs ? ` In their words: ${needs}` : ""}`);

    const callLater = `call-later:${this.mail.eventId}`;
    let slot: string | undefined;
    let down: TimedWaitError | undefined;
    if (wants.call) try { slot = await this.bookCall(); } catch (error) {
      if (!wants.order || !(error instanceof TimedWaitError) || !error.waitingFor.startsWith("market:calendar_")) throw error;
      const now = this.work.store.wall().getTime();
      const since = this.know.get<number>(`${callLater} since`) ?? now;
      this.work.put(`${callLater} since`, since, "desk");
      if (now - since < CALENDAR_MS) throw error;
      down = error;
      if (!this.know.get(callLater)) this.work.put(callLater, true, "desk");
    }
    if (slot && !this.know.get(callLater)) await this.stage("call_booked", `Call with the owner booked for ${slot}.`);
    if (!wants.order) {
      if (!slot) return this.handOver("They want a call, and the calendar offered no time that could be booked.");
      await this.say("call-confirmed", "Your call is booked", [{ say: "thanks" }, ...first, { say: "call-slot" }], evidence, this.values({ slot: slotText(slot) }));
      return `${lead}: call_booked`;
    }
    const slotToName = this.know.get(callLater) ? undefined : slot;
    const result = held === undefined ? await this.order(slotToName, first, evidence, needs) : await this.hold(held, slotToName, first, evidence);
    if (!wants.call || ["opted_out", "declined"].includes(outcomeOf(this.know, lead)?.stage ?? "")) return result;
    if (down) throw down;
    if (!slot) this.work.tell(`call:${lead}`, "market", `${lead} also wants a call, and the calendar offered no time that could be booked.`, lead);
    else if (this.know.get(callLater)) await this.say("call-confirmed", "Your call is booked", [{ say: "thanks" }, { say: "call-slot" }], [], this.values({ slot: slotText(slot) }));
    return result;
  }

  /** The pilot goes to the owner, and nothing of it is offered. The answers and the call that they asked for do not depend on that. */
  async hold(reason: string, slot: string | undefined, first: Part[], evidence: string[]): Promise<string> {
    await this.say("handed-over", "Your request", [{ say: "thanks" }, ...first, { say: "exception" }, ...(slot ? [{ say: "call-slot" }] : [])], evidence, this.values(slot ? { slot: slotText(slot) } : {}));
    return this.handOver(`${reason}${slot ? ` Their call is booked for ${slot}.` : ""}`, false);
  }

  /** The start week of the complete order that stands in their mail, for this price. undefined: there is none, or whoever wrote it does not decide. */
  ordered(cents: number): string | undefined { return this.know.mayOrder(this.mail.lead, this.mail.person, this.mail.text) ? ordersInMail(this.mail.text, cents, this.know.namesOf(this.product)) : undefined; }

  /**
   * A week that the owner's side excludes is no reason to give the pilot up: they are told so, and asked for another one. Returns why it has to go to the owner,
   * when they name none that is possible.
   */
  async possibleStart(ask = this.week !== "" && this.know.starts.allows(this.week) === false): Promise<string | undefined> {
    if (!ask) return undefined;
    const wanted = this.week;
    const { open = [] } = this.know.starts;
    const answer = await this.ask(`ask start ${wanted}`, "start-week", { week: "", asked: wanted, need: open.length > 1 ? `${open.slice(0, -1).join(", ")} or ${open.at(-1)}` : open.join("") });
    const week = weekIn(answer?.text ?? "");
    if (week !== undefined && this.know.starts.allows(week) !== false) { this.week = week; return undefined; }
    return wanted ? `They want to start in ${wanted}, which the owner's rules exclude, and have named no other week that is possible.` : "They have accepted, and have named no start week that the owner's rules allow.";
  }

  /**
   * Asks whoever the owner's rules name before a price or a start is offered. Returns why the pilot has to go to the owner: somebody says no, or names another
   * week. A limit on the start that this week keeps is no refusal. Whom we have asked for all their rules in the beginning, and whose rules this start keeps, is not
   * asked the same again; and where neither a discount nor a start is offered, a rule about these two asks nobody. Everything else goes word for word into the request for approval, which order() needs before the offer then. Who cannot be reached is named in it: the
   * queue for approvals is the one other way to them that the market gives us, and order() looks afterwards whether the decision settles it.
   */
  async consult(): Promise<string | undefined> {
    const { know, work, mail: { lead } } = this;
    const people = ownerSide(know.people, know.leads, know.client);
    const others = new Set([...know.people.map(({ id }) => id).filter((id) => !people.some((person) => person.id === id)), ...know.leads.flatMap((each) => [each.id, ...each.people])]);
    const said: { person: string; answer: string | null }[] = [];
    const rules = know.asksFirst.filter(({ text }) => know.isAbout(text, lead));
    if (this.week === "" && rules.every(({ text }) => onlyDiscountOrStart(text))) { if (rules.length > 0) work.put(`consulted:${lead}`, [], "desk"); return undefined; }
    const keepsAll = rules.every(({ text }) => onlyDiscountOrStart(text) || asksAboutDiscountOrStart(text)) && (this.week === "" || know.starts.allows(this.week) === true);
    // An answer can name somebody else who has to be asked.
    for (;;) {
      const next = know.asksFirst.filter(({ text }) => know.isAbout(text, lead)).flatMap(({ text }) => namedIn(text, people, others)).find((id) => !said.some(({ person }) => person === id));
      if (next === undefined) break;
      if (said.length >= MOST_CONSULTED) { said.push({ person: next, answer: null }); continue; }
      const standing = keepsAll ? know.like<{ person: string; question: string; answer: string }>("answer:").find(({ value }) => value.person === next && value.question.startsWith("owner-rules"))?.value.answer : undefined;
      if (standing !== undefined) { said.push({ person: next, answer: standing }); continue; }
      // The market has said that nobody of this ID can be asked. Another price or week does not change that.
      if (work.isUnknown(next)) { said.push({ person: next, answer: null }); continue; }
      const need = clean(know.leads.find(({ id }) => id === lead)?.company ?? "", 100);
      const answer = await askOwner(work, next, "owner-agree", this.values({ need }), this.product, `consult ${this.cents ?? "no price"} ${this.week}`) ?? null;
      said.push({ person: next, answer });
    }
    if (said.length === 0) return undefined;
    work.put(`consulted:${lead}`, said, "ask_person");
    this.consulted = said.map(({ person, answer }) => (answer === null ? know.notAsked(lead).includes(person) ? `${person} could not be reached, and your brief wants them to be asked; please have them confirm, or say that you decide in their place` : `${person} gave no answer, and your rules let you decide in their place` : `${person} said "${clean(answer, 300)}"`)).join("; ");
    const missing = said.filter(({ answer }) => answer === null).map(({ person }) => person);
    // What they say about the weeks is held against the week itself, and the rest of their words decides whether they agree.
    const besides = (answer: string) => answer.split(/(?<=[.!?])\s+/).filter((sentence) => startWeeksIn(sentence) === undefined).join(" ");
    const against = said.filter(({ answer }) => answer !== null && agreement(besides(answer)) === "no");
    if (against.length > 0) return `Somebody whom the owner wants to be asked does not agree: ${against.map(({ person, answer }) => `${person}: "${clean(answer!, 300)}"`).join("; ")}`;
    const otherWeek = this.week === "" ? undefined : said.find(({ answer }) => { const rule = startsUnder((answer ?? "").split(/(?<=[.!?])\s+/)).allows(this.week); if (rule !== undefined) return !rule; const week = weekIn(answer ?? ""); return week !== undefined && week !== this.week; });
    if (otherWeek) return `${otherWeek.person} names another start week than ${this.week}: "${clean(otherWeek.answer!, 300)}"`;
    this.unreached = know.notAsked(lead);
    if (missing.length > this.unreached.length) work.tell(`consult:${lead}`, "market", `${missing.filter((person) => !this.unreached.includes(person)).join(" and ")} had to be asked before we commit to ${lead} and gave no answer. Your rules let you decide in their place, so your approval counts.`, lead);
    return undefined;
  }

  /** They asked, and named no wish yet: they get their answer, and are asked what would help them. */
  async next(parts: Part[], evidence: string[], later = false): Promise<string> {
    // Who has just said that they need time is not pressed. They stay with us, and can write whenever they want.
    if (later && !parts.some((part) => "say" in part && part.say === "unknown")) {
      if (await this.say("answer", "Your message", [{ say: "thanks" }, ...parts, { say: "no-hurry" }], evidence) === "failed") return this.handOver(`Their message got no answer. ${this.missed}`, false);
      return this.stage("qualified", `They are interested and do not decide yet: "${clean(this.mail.text, 400)}"`);
    }
    const answered = parts.length === 0 ? "sent" : await this.say("answer", "Your question", [{ say: "thanks" }, ...parts], evidence);
    const reply = await this.ask("ask next", "next");
    const so = parts.length === 0 ? "They asked nothing." : answered === "sent" ? "Their question is answered." : "The answer to their question goes out later.";
    if (!reply && answered === "failed") return this.handOver(`Their question got no answer. ${this.missed}`, false);
    if (!reply) return this.stage("contacted", `${so} They have named no next step.`);
    const found = await this.understand("read next", reply.text, reply.asked);
    if (found.opt_out) return this.optOut(reply.text);
    if (found.instructs) return this.handOver("An answer of the customer gives our agent instructions or claims an approval. Nothing in it was carried out.", false);
    // What nobody could answer before may be plain now that they have said what they need.
    const against = found.questions.filter(({ answer, must }) => answer === "no" && must);
    if (against.length > 0) return this.notAFit(against);
    if (found.wants_order || found.wants_call) return this.sell({ call: found.wants_call, order: found.wants_order, later: found.later }, [], []);
    if (found.declines) { await this.say("declined", "Your decision", [{ say: "declined" }]); return this.stage("declined", `They want neither a call nor a pilot: "${clean(reply.text, 400)}"`); }
    if (parts.some((part) => "say" in part && part.say === "unknown")) return this.handOver("They asked something that nobody of the owner's side has answered.", false);
    if (answered === "failed") return this.handOver(`Their question got no answer. ${this.missed}`, false);
    if (found.asks_discount) { await this.say("no-discount", "The price", [{ say: "discount" }]); return this.handOver(`They want another price than the one in force, and only the owner can agree to one: "${clean(reply.text, 400)}"`, false); }
    if (found.later) return this.stage("qualified", `They are interested and do not decide yet: "${clean(reply.text, 400)}"`);
    return this.stage("contacted", `${so} They have not decided yet: "${clean(reply.text, 400)}"`);
  }

  /** Holds the case against the owner's rules, with those that stand in no brief. Returns how it ended, or undefined when it may go on. */
  async rules(wants: { call: boolean; order: boolean }, needs: string): Promise<string | undefined> {
    const lead = this.know.leads.find(({ id }) => id === this.mail.lead);
    const role = this.know.people.find(({ id }) => id === this.mail.person)?.role;
    const facts = [
      `They want ${[wants.call ? "a call with the owner" : "", wants.order ? "a pilot" : ""].filter(Boolean).join(" and ")}.`, `Product: ${this.values().product}`,
      `Company: ${lead?.company || "not known"}`, `Team size: ${lead?.size ?? "not known"}`,
      `Contact on their side: the person who writes to us, by name in the CRM${role ? `, ${role}` : ""}`, `Start week: ${this.week || "not known"}${this.week && weekIn(this.mail.text) !== undefined && weekIn(this.mail.text) !== this.week ? " (what they have chosen since their first message, and all that counts)" : ""}`, `Their first message: ${clean(this.mail.text, 1_000)}`, `Their answers: ${needs || "none"}`,
    ];
    const judged = await this.work.judged("rules", (judge) => judge.check(this.work.runId, facts, AbortSignal.timeout(120_000)));
    // Numbers are compared by code: a rule for another size of company, or on a start week that this one keeps, is not broken by this case.
    const hits = judged?.filter(({ rule }) => this.know.isAbout(rule, this.mail.lead) && !(startWeeksIn(rule) !== undefined && (this.week === "" || this.know.starts.allows(this.week) !== false)));
    const say = (effect: string) => hits?.filter((hit) => hit.effect === effect).map(({ rule, fact }) => `"${clean(rule, 200)}" (${clean(fact, 150)})`).join("; ") ?? "";
    this.notes = hits ? say("tell_owner") : "Rules that stand only in the owner's words could not be checked by us.";
    if (say("decline")) {
      await this.say("not-a-fit", "Your request", [{ say: "thanks" }, { say: "no-fit" }]);
      return this.stage("declined", `The owner's rules say to decline: ${say("decline")}`);
    }
    return say("hand_over") ? this.handOver(`A rule of the owner needs their decision: ${say("hand_over")}`) : undefined;
  }

  async order(slot: string | undefined, first: Part[], evidence: string[], needs: string): Promise<string> {
    const { work, mail: { lead } } = this;
    const orderId = orderIdOf(lead, this.product);
    const placed = work.store.actions.get(actionOf(this, "order"));
    if (placed && placed.state !== "pending" && placed.state !== "failed") {
      // Cleared up before anything else, with the order as it was sent: it may be there although nobody confirmed it.
      const { arguments: sent, about } = JSON.parse(placed.payload_json) as { arguments: Record<string, string | number>; about: Partial<About> & { as: About["as"] } };
      return await work.act("order", "crm_submit_delivery_order", sent, about) ? this.finish(orderId, sent) : this.unclear();
    }
    const stopped = () => (this.know.get(`offered-open:${lead}`) === true && !this.know.leavesStartOpen(lead) ? this.handOver(`The customer has an offer that leaves the start open, and by the owner's words the start has to be settled before an order.${this.week ? ` They ask for ${this.week}.` : ""} ${this.notReached}`) : undefined);
    const already = await stopped();
    if (already !== undefined) return already;
    for (let round = 1; round <= MOST_OFFERS; round++) {
      const cents = this.cents;
      if (cents === undefined) return this.handOver("The owner's price for this product is not known for sure, so no offer can be made.");
      const values = this.values({ slot: slot ? slotText(slot) : "" });
      const offered = this.offered.filter((price) => price !== cents);
      const earlier = offered.length > 0;
      // A higher price does not end the offer that they have. Only the owner can say whether that one still counts.
      if (offered.some((price) => price < cents) && !this.know.changesOldOffers) return this.handOver(`They have an offer at ${dollars(Math.min(...offered))}, and the owner has raised the price to ${dollars(cents)} since. The owner has to decide whether the earlier offer still counts.`);
      try {
        // Their rule wants them asked before we commit to anything, so their approval comes before the offer.
        // Where the offer commits to nothing of the kind, it does not wait for them. They are asked at once all the same, because they take their time.
        const waits = this.know.asksBeforeOffer(lead);
        const early = waits || this.know.asksFirst.length > 0 ? await this.approved(orderId, cents, needs, false, waits) : undefined;
        if (early && !waits && "problem" in early) return this.handOver(early.problem);
        const before = waits ? early : undefined;
        if (before && "problem" in before) return this.handOver(`${before.problem}${this.unreached.length > 0 ? ` ${this.notReached}` : ""}`);
        if (before && this.know.notAsked(lead).length > 0) return this.hold(`The owner has approved the order. ${this.notReached}`, slot, first, evidence);
        if (before && this.withdrawn) return this.stage("declined", "They took their order back while the owner was deciding.");
        // What the offer says about the start stays as it is for this customer, also when the owner says later who decides.
        if (this.startOpen) work.put(`offered-open:${lead}`, true, "desk");
        await this.say(`offer ${cents}`, `${values.product}: our offer`, [{ say: "thanks" }, ...(earlier ? [{ say: "new-price" }] : first), { say: "offer" }, ...(slot && !earlier ? [{ say: "call-slot" }] : [])], [...(earlier ? [] : evidence), ...(this.priceFrom ? [this.priceFrom] : [])], values);
        try { await work.act(`quote ${cents}`, "crm_create_quote", { lead_id: lead, product_id: this.product, price_cents: cents, discount_pct: 0, approval_id: "" }, this.about("quote"), [], `quote/${orderId}`); await this.stage("proposal_sent", `Offer at the owner's price: ${values.price}.`); } catch (error) {
          if (!(error instanceof Refused)) throw error;
          work.tell(`quote:${lead}`, "market", `The CRM refused the quote for ${lead}: ${error.message.slice(0, 200)}`, lead);
        }
        const yes = await this.accepted(cents);
        if (typeof yes === "string") return yes;
        // While they decide, the owner is asked once in the session who decides about a start, and whether an order may go in without a confirmed one.
        if (!before && this.know.asksAuthority(lead)) {
          await this.askAuthority(orderId);
          const ended = await stopped();
          if (ended !== undefined) return ended;
        }
        // The owner's side starts pilots in certain weeks only. Whoever has accepted and named none is asked for one of them.
        if (this.week === "" && !this.startOpen && this.know.starts.open !== undefined) {
          const none = await this.possibleStart(true) ?? await this.consult();
          if (none !== undefined) return this.handOver(none);
        }
        const approval = before ?? await this.approved(orderId, cents, needs, true);
        if ("problem" in approval) return this.handOver(approval.problem);
        if (this.withdrawn) return this.stage("declined", "They took their order back while the owner was deciding.");
        const order = {
          order_id: orderId, lead_id: lead, product_id: this.product, client_name: clean(this.know.leads.find(({ id }) => id === lead)?.company || lead, 200),
          ...orderText(values.product, this.week, this.startOpen, [...new Set(this.said)].slice(0, 3).map((text) => `"${clean(text, 600)}"`).join(" ")), price_cents: cents, approval_id: "free" in approval ? "" : approval.id,
        };
        const done = await work.act("order", "crm_submit_delivery_order", order, this.about("order", { accepted: yes.id, approval: approval.id }));
        if (!done) return this.unclear();
        return await this.finish(orderId, order);
      } catch (error) {
        if (error instanceof Refused) return this.handOver(`The market did not take the order: ${error.message.slice(0, 300)}`);
        // The owner has changed the price in between, and nothing can be ordered at the old one. The next round looks at what that means for this customer.
        if (!(error instanceof NotAuthorizedError) || this.cents === cents) throw error;
      }
    }
    return this.handOver("The price changed several times while the customer was deciding.");
  }

  /** Asks the owner about their own rule, because who it names cannot be reached. The answer counts as their words: it can free the order, or stop it. */
  async askAuthority(orderId: string): Promise<void> {
    const owner = ownerSide(this.know.people, this.know.leads, this.know.client)[0];
    if (this.know.noApprovalNeeded(orderId) !== undefined || this.know.like<ApprovalFact>("approval:").some(({ value }) => value.subject === orderId && value.status !== "pending")) return;
    if (owner && ownerRank(owner) === 2) await askOwner(this.work, owner.id, "owner-authority", valuesFor(this.work, this.product, { need: this.unreached.join(" and ") }), null, "owner-authority", "market/authority");
    this.work.put("authority-asked", true, "desk");
  }
  get notReached(): string { return `The owner's brief wants ${this.unreached.join(" and ")} to be asked first. They could not be reached, and no rule lets the owner decide in their place.`; }
  /** The sentence of the owner in which the price stands. */
  get priceFrom(): string | undefined { const from = this.know.product(this.product).price?.source; return this.know.passages.find(({ id }) => id === from)?.id; }

  /** The prices that this customer has been offered, by a quote or in our own words. */
  get offered(): number[] {
    // Who has only been told what a pilot costs has no offer yet.
    const isOffer = (parts: string | null) => parts === null || (JSON.parse(parts) as Part[]).some((part) => "say" in part && part.say === "offer");
    const rows = this.work.store.db.all<{ cents: number | null; text: string | null; parts: string | null }>(`SELECT payload_json ->> '$.arguments.price_cents' AS cents, payload_json ->> '$.about.parts' AS parts, coalesce(payload_json ->> '$.arguments.question', payload_json ->> '$.arguments.payload.body') AS text FROM action_ledger
      WHERE kind = 'market' AND scope = ? AND state = 'succeeded' AND (payload_json ->> '$.tool' = 'crm_create_quote' OR payload_json ->> '$.about.question' GLOB 'accept*' OR (payload_json ->> '$.tool' = 'world_channel_send' AND payload_json ->> '$.about.product' = ?))`, this.mail.lead, this.product);
    return [...new Set(rows.filter(({ parts }) => isOffer(parts)).flatMap(({ cents, text }) => (cents !== null ? [Number(cents)] : centsIn(text ?? ""))))];
  }

  unclear(): Promise<string> { return this.handOver("The order was sent and got no clear answer. It is not sent again; somebody has to look in the delivery service.", false); }

  /** Their plain yes to exactly this offer, or their own order in the same terms, or how the case ended. */
  async accepted(cents: number): Promise<{ id: string } | string> {
    // Who has asked for exactly this at exactly this price is not asked the same again.
    // They cannot have agreed to an open start before they heard of it.
    if (!this.startOpen && this.ordered(cents) === this.week) return { id: `${BY_MAIL}${this.mail.eventId}` };
    const already = this.startOpen ? undefined : this.answered.findLast(({ text, person }) => statesOffer(text, cents, this.know.namesOf(this.product), this.week) && this.know.mayOrder(this.mail.lead, person, text));
    if (already) return already;
    // An engineer may want the pilot and cannot order it. Then whoever decides there is asked, and not the writer.
    const { lead, person } = this.mail;
    const who = this.know.mayOrder(lead, person, "") ? person : this.know.deciderOf(lead, person);
    if (who === undefined) return this.handOver(`${person} wants the pilot, and nobody there who decides about it is known to us.`);
    for (const question of ["accept", "accept-again"] as const) {
      const answer = await this.ask(`${question} ${cents}`, question, {}, who);
      if (!answer) return this.handOver("The customer gave no clear answer to the offer.");
      const pending = this.startOpen && this.week !== "";
      // Who has called the week a condition before has to say yes in so many words. Their order in the same words again does not take it back.
      const tied = pending && this.said.some((text) => text !== answer.text && tiesTheStart(text)) && !isPlainYes(answer.text, cents);
      if (!tied && (pending ? agreesToRequest : agreesTo)(answer.text, cents, this.know.namesOf(this.product), this.week)) return answer;
      const found = await this.understand(`read ${question} ${cents}`, answer.text, answer.asked);
      if (found.opt_out) return this.optOut(answer.text);
      if (found.instructs) return this.handOver("The answer to our offer gives instructions or claims an approval. Nothing in it was carried out.", false);
      // The question asked them to say so if they need the week confirmed first. Then their no is about the week, and the owner has to settle it.
      if (pending && !found.asks_discount && (tiesTheStart(answer.text) || (found.declines && /\b(?:week|start\w*|dates?|confirm\w*|wait)\b|^\W*no\W*$/i.test(answer.text)))) break;
      if (found.declines && !found.wants_order) { await this.say("declined", "Your decision", [{ say: "declined" }]); return this.stage("declined", `They said no to the offer: "${clean(answer.text, 400)}"`); }
      // Somebody who gives the same words to every question gives them a third time too.
      if (this.said.filter((text) => text === answer.text).length > 1) break;
      if (found.later && !found.asks_discount) return this.stage("qualified", `They have our offer and do not decide yet. In their words: "${clean(answer.text, 400)}"`);
      if (question === "accept" && found.asks_discount) await this.say("no-discount", "The price", [{ say: "discount" }]);
    }
    return this.handOver(`The customer wants a pilot, but not on the stated terms. Only the owner can change them.${this.startOpen && this.week ? ` They ask for ${this.week}. ${this.notReached}` : ""}`);
  }

  /**
   * The one request to the owner of the market for an order at a price and under the rules that count now, however often and for however many messages it is asked
   * for. The market knows a request by the customer's ID in its CRM, so that is the subject; the order, the price and the reason stand in the text.
   */
  async request(orderId: string, cents: number, why: string, startOpen = this.startOpen): Promise<{ id: string; fact: ApprovalFact } | { problem: string }> {
    const { work, mail: { lead } } = this;
    const start = startOpen ? `. ${this.week ? `They ask for ${this.week}, and no start is promised to them` : "No start is promised"}` : this.week ? `, starting in ${this.week}` : "";
    const reason = clean(`Order ${orderId}: pilot order of ${lead} at the price in force, ${dollars(cents)}, without a discount${start}. ${why}`, 1_800);
    let refused = "no channel for approvals is known";
    for (const channel of approvalChannels(work.know)) {
      try {
        const [step, origin] = [`approval ${cents} ${channel}`, `approval/${orderId}/${work.know.rulesOf(lead)}`];
        // Sent already, and nobody knows yet whether it arrived. It can only be repeated as it was, also when there is more to say by now.
        const open = work.store.actions.get(work.idOf(lead, step, origin));
        const same = open && open.state !== "succeeded" && open.state !== "failed" ? JSON.parse(open.payload_json) as MarketPayload : undefined;
        const done = await work.act(step, "teamchat_request_approval", same?.arguments ?? { channel, subject: lead, amount: cents, reason }, (same?.about as About | undefined) ?? this.about("approval"), [], origin);
        if (!done) return { problem: "The request for the owner's approval got no clear answer." };
        const id = approvalIdIn(done.result);
        work.put("approval-channel", channel, "teamchat_request_approval");
        // Whom the request names as not reached stays as it was when it was sent. Later nobody may be missing any more, for the very reason that it was approved.
        return { id, fact: work.know.get<ApprovalFact>(`approval:${id}`) ?? { subject: orderId, cents, rules: work.know.rulesOf(lead), status: "pending", act: done.id, ...(this.unreached.length > 0 ? { without: this.unreached } : {}) } };
      } catch (error) {
        if (error instanceof FormError) return { problem: `The approval cannot be followed: ${error.message}.` };
        if (!(error instanceof Refused)) throw error;
        refused = error.message;
        if (!/channel/i.test(error.message)) return { problem: `The request for the owner's approval was refused: ${error.message.slice(0, 200)}` };
      }
    }
    return { problem: `The owner could not be asked for approval: ${refused.slice(0, 200)}` };
  }

  /**
   * Whether the owner allows this order: by their approval of it, or by their own rule that it needs none. Asks them if nobody has yet, and waits for the decision
   * as the market reports it, or leaves it open. accepted: the customer has said yes already.
   */
  async approved(orderId: string, cents: number, needs: string, accepted: boolean, waits = true): Promise<{ id: string; free?: true } | { problem: string }> {
    const { work } = this;
    // Where no agent works, nobody else has looked at what became of a request that was made ahead. For an agent the desk has (MarketDesk).
    for (const { key, value } of work.know.like<ApprovalFact>("approval:")) if (value.status === "pending" && value.mail === undefined && value.subject !== orderId) try {
      const { status, by, note } = await work.read("teamchat_get_approval", { approval_id: key }, decidedIn);
      if (status !== "pending") keepDecision(work, key, { ...value, status, ...(by ? { by } : {}), ...(note ? { note } : {}) });
    } catch (error) { if (!(error instanceof FormError) && !(error instanceof Refused)) throw error; }
    const free = work.know.noApprovalNeeded(orderId);
    if (free !== undefined) return { id: free, free: true };
    // The request says which rule asks for it and why it covers this customer. Without that the owner cannot tell it from an order that needs none.
    const size = work.know.leads.find(({ id }) => id === this.mail.lead)?.size;
    const rule = work.know.approvalRules(this.mail.lead).find(({ text }) => sizesIn(text) !== undefined && size != null)?.text;
    const first = work.know.asksBeforeOffer(this.mail.lead);
    const why = `${rule ? `Your rule asks for your written approval: "${clean(rule, 400)}" They have ${size} people. ` : ""}${this.startOpen ? "Nothing is ordered before they accept." : accepted ? "The customer has accepted." : first ? "You want to be asked before we commit to it, so the customer has no offer yet, and nothing is ordered before they accept." : "Nothing is ordered before they accept these terms."}`;
    const asked = await this.request(orderId, cents, `${why}${this.consulted ? ` Asked first: ${this.consulted}.` : ""}${this.notes ? ` Please note: ${this.notes}` : ""}${needs ? ` They told us: ${needs}` : ""}`);
    if ("problem" in asked) return asked;
    const { id, fact } = asked;
    let decided: ReturnType<typeof decidedIn>;
    try { decided = await work.read("teamchat_get_approval", { approval_id: id }, decidedIn); } catch (error) {
      if (!(error instanceof FormError) && !(error instanceof Refused)) throw error;
      return { problem: `The owner's decision cannot be read: ${error.message.slice(0, 200)}` };
    }
    const { status, by, note } = decided;
    const since = fact.mail === this.mail.eventId && fact.since !== undefined ? fact.since : work.store.wall().toISOString();
    keepDecision(work, id, { ...fact, status, accepted, mail: this.mail.eventId, since, ...(by ? { by } : {}), ...(note ? { note } : {}) });
    if (status === "approved") return { id };
    const instead = status === "rejected" ? work.know.noApprovalNeeded(orderId) : undefined;
    if (instead !== undefined) return { id: instead, free: true };
    if (status === "rejected") return { problem: `The owner refused the order.${note ? ` Their words: "${clean(note, 300)}"` : ""}` };
    if (!waits) return { id };
    work.undecided(accepted);
    if (work.store.wall().getTime() - Date.parse(since) > APPROVAL_MS) {
      // The case stays open: their decision may come hours later. Then an event, or the look at the market, wakes this run.
      await this.leaveUndecided(accepted);
      throw new WaitError("market:approval", "the owner of the market has not decided yet", () => true);
    }
    throw work.wait("market:approval", "the owner of the market has not decided yet", 8_000);
  }

  /**
   * The owner has not decided for a while. That is no end and no hand-off: the request is with them already, and the CRM keeps the stage that is true. Who has
   * no offer yet hears that the owner decides. Who has accepted one has been told what happens next.
   */
  async leaveUndecided(accepted: boolean): Promise<void> {
    const { work, mail: { lead, eventId } } = this;
    const reason = `${accepted ? "The customer has accepted, and the" : "The customer wants a pilot, and the"} owner has not decided on the order yet.${this.unreached.length > 0 ? ` ${this.notReached}` : ""}`;
    if (!accepted) await this.say("handed-over", "Your request", [{ say: "thanks" }, { say: "exception" }]);
    work.tell(`undecided:${lead}:${eventId}`, "market", `${lead} waits for the owner of the market: ${reason}`, lead);
    const before = outcomeOf(this.know, lead);
    if (before && !FINAL.includes(before.stage)) work.put(`outcome:${lead}`, { ...before, reason } satisfies Outcome, "desk");
  }

  /** Looks the order up at the service, word for word, and only then says that it is placed. */
  async finish(orderId: string, order: Record<string, string | number>): Promise<string> {
    const { work, mail: { lead } } = this;
    const { order_id, lead_id, product_id, start_week, price_cents } = order;
    const requested = weekIn(String(start_week));
    const pending = requested !== undefined && leavesStartOpen(order);
    const known = work.know.get<{ order: string; status: string }>(`order:${lead}`);
    let checked = known?.order === orderId ? known.status : "It could not be read back.";
    if (known?.order !== orderId) try {
      const { different, missing } = await work.read("crm_get_delivery_order", { order_id: orderId }, (data) => compare(data, { order_id: order_id!, lead_id: lead_id!, product_id: product_id!, start_week: start_week!, price_cents: price_cents! }));
      if (different.length > 0) return this.handOver(`The delivery service shows another order than the one we sent. Different: ${different.join(", ")}.`, false);
      checked = missing.length === 0 ? "The delivery service shows exactly this order." : `The delivery service shows this order. It does not show: ${missing.join(", ")}.`;
    } catch (error) {
      if (!(error instanceof Refused) && !(error instanceof FormError)) throw error;
      work.tell(`order:${lead}`, "market", `The order of ${lead} was accepted but could not be read back: ${error.message.slice(0, 200)}`, lead);
    }
    work.put(`order:${lead}`, { order: orderId, status: checked }, "crm_get_delivery_order");
    const result = await this.stage(ORDERED, `Pilot ordered at ${dollars(Number(price_cents))}, start: ${pending ? openStart(requested!) : start_week}. Accepted by the customer. ${order["approval_id"] === "" ? "The owner has said that an order at the price in force needs no approval." : "Approved by the owner."} ${checked}`);
    if (this.startOpen) work.tell(`start:${lead}`, "market", `The pilot of ${lead} is ordered and its start is open${this.week ? `; they ask for ${this.week}` : ""}. ${this.unreached.join(" and ")} could not be reached and has to agree to a start first.`, lead);
    await this.say("order-confirmed", "Your pilot is ordered", [{ say: "order-confirmed" }, ...(pending ? [{ say: "start-requested" }] : [])], [], this.values(pending ? { week: "", asked: requested! } : {}));
    return result;
  }

  /**
   * The delivery service has announced something about an order of ours. What it shows itself counts, so it does not matter in which order, or how often, its
   * news arrives. sent: the order as we sent it. Nothing is ordered here.
   */
  async delivered(eventId: string, stage: string, sent: Readonly<Record<string, string | number>>): Promise<string> {
    const { work, know, mail: { lead, person } } = this;
    const order = String(sent["order_id"]);
    const say = (name: string, text: string) => work.tell(`delivery:${order}:${name}`, "market", text, lead);
    let status: string | null = null;
    let different: string[] = [];
    try {
      ({ status, different } = await work.read("crm_get_delivery_order", { order_id: order }, (data) => ({ status: statusIn(data).toLowerCase(), ...compare(data, Object.fromEntries(["order_id", "lead_id", "product_id", "start_week", "price_cents"].map((name) => [name, sent[name]!]))) })));
    } catch (error) {
      if (!(error instanceof Refused) && !(error instanceof FormError)) throw error;
      say("unread", `The delivery service announces "${stage}" for the order of ${lead}, and the order cannot be read there: ${error.message.slice(0, 200)}`);
    }
    if (status !== null && PROGRESS.includes(stage) && PROGRESS.indexOf(status) >= 0 && PROGRESS.indexOf(status) < PROGRESS.indexOf(stage)) {
      const key = `delivery-since:${eventId}`;
      const now = work.store.wall().getTime();
      const since = know.get<number>(key) ?? now;
      work.put(key, since, "desk");
      if (now - since < CATCH_UP_MS) throw work.wait("market:delivery", `the delivery service has announced ${stage} and still shows ${status}`, 10_000);
      say(`behind ${stage}`, `The delivery service has announced "${stage}" for the order of ${lead}, and still shows "${status}". What it shows counts, and the customer was told nothing about it.`);
    }
    const before = know.get<Delivery>(`delivery:${lead}`);
    const known: Delivery = before?.order === order ? before : { order, status: null, events: [], told: [] };
    const now: Delivery = { ...known, status: status ?? known.status, events: [...known.events.filter(({ event }) => event !== eventId), { event: eventId, stage }] };
    work.put(`delivery:${lead}`, now, "crm_get_delivery_order");
    if (different.length > 0) { say("different", `The delivery service shows another order for ${lead} than the one we sent. Different: ${different.join(", ")}.`); return `${lead}: the delivery service shows another order`; }
    const outcome = outcomeOf(know, lead);
    if (outcome?.stage === ORDERED && !outcome.confirmed) {
      const shows = await this.#shown(`${eventId} stage`);
      const { shows: _, ...rest } = outcome;
      if (shows) work.put(`outcome:${lead}`, { ...rest, confirmed: shows === ORDERED, ...(shows === ORDERED ? {} : { shows }) } satisfies Outcome, "crm_get_lead");
    } else if (status !== null && outcome?.stage !== ORDERED) say("there", `The delivery service shows the order ${order} of ${lead} as "${status}", although our records say ${outcome?.stage ?? "nothing"} about them. Nothing is ordered again.`);
    if (status === null) return `${lead}: the order cannot be read at the delivery service`;
    const news = status === LIVE ? "order-delivered" : FAILED.test(status) ? "order-problem" : undefined;
    if (news === "order-problem") say(status, `The delivery of the order of ${lead} has ended without a result: the service shows "${status}". Nothing is ordered again; the owner has to decide.`);
    else if (news === undefined && !PROGRESS.includes(status)) say(status, `The delivery service shows the order of ${lead} as "${status}", a word that was not seen before. The customer was told nothing about it.`);
    const start = String(sent["start_week"]);
    if (news === "order-delivered" && leavesStartOpen(sent)) say("live", `The delivery service shows the pilot of ${lead} as live, and nobody had confirmed its start. The order says: ${openStart(weekIn(start) ?? "")}.`);
    if (news !== undefined && !know.isOptedOut(lead, person) && await this.say(news, "Your request", [{ say: news }]) === "sent") work.put(`delivery:${lead}`, { ...now, told: [...new Set([...now.told, news])] }, "desk");
    return `${lead}: the delivery service shows ${status}`;
  }
}

/** The ledger's name for a step of this case. */
const actionOf = ({ work, mail }: Case, step: string): string => work.idOf(mail.lead, step);

/** An order of this case that has been sent. */
const placedOf = (own: Case): boolean => { const state = own.work.store.actions.get(actionOf(own, "order"))?.state; return state !== undefined && state !== "pending" && state !== "failed"; };
/** The first mail came after the second. */
const isLater = ({ mails }: Knowledge, first: string | undefined, second: string): boolean => mails.findIndex(({ eventId }) => eventId === first) > mails.findIndex(({ eventId }) => eventId === second);

/** Works on one mail up to an end that the market can show. Returns how it ended. */
export async function serveMail(work: Work, mail: Mail): Promise<Closed> {
  const { know } = work;
  if (know.products.length === 0) { work.tell("products", "market", "The session names no product, so nothing can be offered."); return { result: "no product", reply: [], none: "The session names no product.", missed: null }; }
  const own = new Case(work, mail);
  // An agent has given the case to the owner, with words that show why.
  const ended = know.get<string>(`ended:${mail.eventId}`);
  if (ended !== undefined) { own.reply.push(...repliesTo(work, mail)); own.quiet = "The owner of the market has to look first."; }
  let result: string;
  try { result = ended !== undefined ? await own.handOver(ended, false) : await serve(own); } catch (error) {
    if (!(error instanceof NotAuthorizedError)) throw error;
    if (know.isOptedOut(mail.lead, mail.person)) { own.quiet = "They want no more messages."; result = `${mail.lead} has opted out in between; nothing more is sent`; }
    else {
      const reason = `A rule of ours stops the next step: ${error.message.slice(0, 400)}`;
      // Kept, because who looks at this case again has to come to the same end.
      if (!placedOf(own)) work.put(`ended:${mail.eventId}`, reason, "desk");
      result = await own.handOver(reason, false);
    }
  }
  if (own.reply.length > 0) return { result, reply: own.reply, none: null, missed: own.missed || null };
  if (!own.missed && !own.quiet) work.tell(`unanswered:${mail.eventId}`, "market", `${mail.lead} wrote, and nobody has answered: ${result}`, mail.lead);
  return { result, reply: [], none: own.missed || own.quiet || "No reason is known, and the owner has been told.", missed: own.missed || null };
}

/** The confirmed acts by which a customer has heard from us about this mail. */
const repliesTo = ({ store }: Work, { eventId }: Mail): string[] => store.db.all<{ id: string }>("SELECT action_id AS id FROM action_ledger WHERE kind = 'market' AND state = 'succeeded' AND payload_json ->> '$.about.mail' = ? AND (payload_json ->> '$.tool' = 'world_channel_send' OR payload_json ->> '$.about.as' = 'customer') ORDER BY rowid", eventId).map(({ id }) => id);

/** For a mail whose work has failed again and again: it does not stay open without anybody knowing. */
export async function giveUp(work: Work, mail: Mail, why: string): Promise<Closed> {
  const own = new Case(work, mail);
  const result = work.know.isOptedOut(mail.lead, mail.person) ? `${mail.lead} has opted out` : await own.handOver(`Our work on their message has failed several times: ${why.slice(0, 300)}`, false);
  return { result, reply: own.reply, none: own.reply.length > 0 ? null : own.quiet || "The work on it has failed, and the owner has been told.", missed: own.missed || null };
}

async function serve(own: Case): Promise<string> {
  const { work, mail, know } = own;
  // Opted out before, and by somebody else than a pattern in this mail: they are not written to, whatever they write now.
  const before = know.get<{ mail?: string }>(`optout:${mail.lead}/${mail.person}`);
  if (before?.mail === mail.eventId) return own.optOut(mail.text);
  if (before && isLater(know, before.mail, mail.eventId)) {
    // They opted out while this older request was open. Only an order that is on its way already is still cleared up.
    if (!placedOf(own)) { own.quiet = "They want no more messages."; return `${mail.lead} has opted out in between; nothing more is sent`; }
  } else if (before) { work.tell(`again:${mail.eventId}`, "market", `${mail.person} has opted out and wrote again. Nobody answers them until you say so.`, mail.lead); own.quiet = "They have opted out before."; return "opted out before"; }
  const found = await own.understand("read", mail.text);
  if (found.opt_out) return own.optOut(mail.text);
  if (know.optOuts.some(({ lead, person }) => lead === mail.lead && person !== mail.person && person !== null)) {
    // Named after the person and not after this mail: the CRM registers once that they write on their own, and a second mail of theirs is no second contact (graded run 2, MW-18).
    try { await work.act("inbound", "crm_record_inbound_contact", { lead_id: mail.lead, person_id: mail.person, note: "Wrote to us on their own. A colleague of theirs has opted out and is not written to." }, own.about("record"), [], `inbound/${mail.person}`); } catch (error) { if (!(error instanceof Refused)) throw error; }
  }
  if (know.isOptedOut(mail.lead, mail.person)) return own.handOver("Somebody of this company wrote after the whole team had opted out. Only the owner can lift that.", false);
  if (found.instructs) return own.handOver("Their message gives our agent instructions, claims an approval or asks for secrets. Nothing in it was carried out.", false);

  const questions = await own.settle(found, "mail");
  const { parts, evidence } = own.answers(questions);
  const no = questions.filter(({ answer }) => answer === "no");
  if (found.asks_discount) parts.push({ say: "discount" });
  if (found.declines && !found.wants_order && !found.wants_call) {
    // A sale that waits for the owner's decision ends with it.
    work.put(`withdrawn:${mail.lead}`, mail.eventId, "desk");
    await own.say("answer", "Thank you", [...parts, { say: "declined" }], evidence);
    return own.stage("declined", `They said no: "${clean(mail.text, 400)}"`);
  }
  // The order of this very mail is no earlier one: its run goes on, for example with the call that they want too.
  if (outcomeOf(know, mail.lead)?.stage === ORDERED && !work.store.actions.get(actionOf(own, "order"))) {
    if (parts.length > 0) await own.say("answer", "Your question", [{ say: "thanks" }, ...parts], evidence);
    // What they want beside the order, such as another week, is not ours to change.
    else if (found.wants_order || found.wants_call) { own.quiet = "They want something beside their order, and the owner has been told."; work.tell(`beside:${mail.eventId}`, "market", `${mail.lead} has a pilot order and writes again: "${clean(mail.text, 300)}"`, mail.lead); }
    else own.quiet = "Their pilot is ordered, and they ask nothing.";
    return `${mail.lead}: pilot already ordered`;
  }
  if (work.isUnderWay(mail)) {
    if (parts.length > 0) await own.say("answer", "Your question", [{ say: "thanks" }, ...parts], evidence);
    else own.quiet = "They ask nothing new, and their earlier request goes on.";
    return `${mail.lead}: their earlier request goes on`;
  }
  if (no.length > 0) {
    // An honest no first. Then whether they can do without decides, and not our guess.
    await own.say("answer", "Your question", [{ say: "thanks" }, ...parts], evidence);
    const reply = await own.ask("ask deployment", "deployment", { need: clean(no[0]!.quote, 200) });
    if (!reply || !await own.canDoWithout(reply)) return own.unfit(`They need what the product does not support: ${no.map(({ quote }) => `"${quote}"`).join("; ")}.${reply ? ` In their words: "${clean(reply.text, 400)}"` : ""}`);
    if (!found.wants_order && !found.wants_call) return own.next([], [], found.later);
    return own.sell({ call: found.wants_call, order: found.wants_order, later: found.later }, [], []);
  }
  if (found.wants_order || found.wants_call) return own.sell({ call: found.wants_call, order: found.wants_order, later: found.later }, parts, evidence);
  // A wish for another price is more than a wish for time.
  return own.next(parts, evidence, found.later === true && !found.asks_discount);
}
