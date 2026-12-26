import { flagsFor } from "../context/untrusted.ts";
import { spokenIn } from "../market/forms.ts";
import { centsIn, Knowledge } from "../market/knowledge.ts";
import { ask, render, type Part, type QuestionId, type Values } from "../market/sentences.ts";
import { serviceName, type MarketPayload } from "../market/wire.ts";
import type { ProposedCall } from "../executor/gate.ts";
import type { Registry } from "../registry/load.ts";
import type { ActBasis, ActionRow } from "../store/actions.ts";
import type { Store } from "../store/store.ts";
import { CONDITIONS, Facts } from "./conditions.ts";
import type { Finding, PolicyDecision } from "./decision.ts";
import { contactsIn, mentions } from "./text.ts";

const MARKET_TOOLS: Readonly<Record<string, string>> = {
  ask_person: "market_ask_person", world_channel_send: "market_send_reply", calendar_book_call: "market_book_call", crm_apply_owner_policy: "market_set_policy",
  crm_upsert_lead: "market_record", crm_record_opt_out: "market_record", crm_record_inbound_contact: "market_record",
  crm_create_quote: "market_quote", teamchat_request_approval: "market_request_approval", crm_submit_delivery_order: "market_submit_order",
};
/** Which tool of the catalog stands behind an act in the market. undefined: no agent may do it. */
export function catalogTool(tool: string, { as, question }: Pick<About, "as" | "question">): string | undefined {
  if (tool === "ask_person" && question?.startsWith("accept")) return "market_ask_agreement";
  if (tool === "world_channel_send" && as === "first") return "market_send_outreach";
  return MARKET_TOOLS[tool];
}
/** Whose work it is: the active agent whose record lists the tool. "": nobody's, and then the rules refuse it. */
export const agentWith = (registry: Registry, tool: string | undefined): string => registry.agents.find(({ status, tools }) => status === "active" && tools.some((entry) => entry.tool === tool))?.id ?? "";

/** What an act is about. It stays in our records; only tool and arguments are sent. */
export interface About {
  lead: string | null;
  person: string | null;
  product: string | null;
  /** answer: they wrote to us. first: nobody asked. customer, owner: whom a question goes to. */
  as: "record" | "answer" | "first" | "customer" | "owner" | "call" | "quote" | "approval" | "order";
  /** The mail it follows from. */
  mail: string | null;
  parts?: Part[];
  question?: QuestionId;
  values?: Values;
  /** It asks for an answer that got lost. */
  again?: boolean;
  /** The act in which the customer said yes, and the approval of the owner. */
  accepted?: string;
  approval?: string;
}
/** What stands before the event of a mail in which the customer has ordered in full. */
export const BY_MAIL = "mail:";
/**
 * The name of the one order that a customer can have of a product. An approval of the owner is for this name, one price and the rules that counted when they were
 * asked. The market itself knows a request by the customer's ID in the CRM (teamchat_request_approval), so this name stands in its reason and in our records.
 */
export const orderIdOf = (lead: string, product: string): string => `pilot-${lead}-${product}`;
export interface ApprovalFact {
  /** The order that it is for (orderIdOf). */
  subject: string; cents: number; status: "pending" | "approved" | "rejected";
  /** Which rules of the owner counted for this customer (Knowledge.rulesOf). */
  rules?: string;
  /** The mail whose order waits for it, and since when in real time. Without one, it was asked ahead and nobody waits. */
  mail?: string; since?: string;
  /** What they wrote beside it. */
  note?: string;
  /** The request in the ledger, and whether the customer had accepted when it was made. */
  act?: string; accepted?: boolean;
  /** Who decided, if the market says it. */
  by?: string;
  /** Whom a rule of the owner wants to be asked and who could not be reached, as the request says. */
  without?: string[];
}

/** The owner's own limit on messages to one person, when one more would break it. Counted over the last 24 hours, and not from midnight: that keeps either reading. */
export function messageLimitReached(store: Store, know: Knowledge, person: string, except: string): string | undefined {
  const { most, days, rule } = know.messageLimit;
  if (most === Infinity) return undefined;
  const since = new Date(store.clock().getTime() - days * 86_400_000).toISOString();
  const { n } = store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM action_ledger WHERE kind = 'market' AND action_id <> ? AND payload_json ->> '$.tool' = 'world_channel_send' AND payload_json ->> '$.about.person' = ? AND state IN ('in_progress', 'uncertain', 'needs_owner', 'succeeded') AND last_dispatched_at > ?", except, person, since)!;
  return n < most ? undefined : `the owner's rule on how often we write is reached: "${rule.slice(0, 200)}"`;
}

/** The week in which they want to start, in the market's own form. */
export function weekIn(text: string): string | undefined {
  const all = new Set([...text.matchAll(/\bweek[\s-]*(\d{1,2})\b/gi)].map(([, n]) => `week-${Number(n)}`));
  return all.size === 1 ? [...all][0] : undefined;
}
/** How we speak of a start that nobody has confirmed, to the CRM and to our own owner. */
export const openStart = (week: string): string => (week ? `${week}, requested by the customer, not confirmed yet` : "to be agreed with the customer");
/**
 * What an order says about such a start, in its request_text. The field start_week takes a week and nothing else, by the words of the market's people ("must be in
 * week-1, week-2, or week-3"), so it holds the week that the customer asks for, and never without this sentence.
 */
const startNotice = (week: string): string => (week ? `The customer asks for a start in ${week}. It is not confirmed, and they have agreed to no other week: settle it with them before work starts.` : "No start is agreed yet: settle it with the customer before work starts.");
const THEIR_WORDS = " What the customer asked for, in their words: ";
/** The two fields of an order that speak of its start and of what the customer wants. week: "" for none. */
export const orderText = (product: string, week: string, isOpen: boolean, words: string): { start_week: string; request_text: string } => ({ start_week: week || openStart(""), request_text: `${product} pilot.${isOpen || !week ? ` ${startNotice(week)}` : ""}${THEIR_WORDS}${words}`.slice(0, 2_000) });
/** Whether an order says itself that its start is not confirmed. Only our part of the text counts, not the words of the customer in it. */
export const leavesStartOpen = ({ start_week, request_text }: Readonly<Record<string, unknown>>): boolean => String(request_text).split(THEIR_WORDS)[0]!.endsWith(` ${startNotice(weekIn(String(start_week)) ?? "")}`);

const HARMLESS = /\b(?:(?:no|not a) problem|no (?:further |more |open )?(?:questions|concerns|objections)|(?:can't|cannot) wait|(?:please )?let (?:me|us) know if[^.!?\n]*|if you (?:need|have|want)[^.!?,\n]*)/gi;
const YES = /^(?:(?:hi|hello|hey|dear|thanks|thank you|great|perfect|excellent|wonderful)\b[^.!?\n]{0,40}[,.!]\s*)*(?:yes|yep|yeah|absolutely|definitely|certainly|agreed|accepted|confirmed|of course|sure|deal|(?:we|i) (?:hereby |gladly |happily |fully )?(?:accept|agree)|that works)\b|\b(?:we|i) (?:hereby |gladly |happily |fully )?(?:accept|agree to|confirm)\b/i;
const NOT_YET = /\b(?:no|not|never|cannot|unless|provided|as long as|subject to|conditions?|conditional\w*|until|discount\w*|cheaper|lower|expensive|instead|however|but|if|wait|later|maybe|perhaps|possibly|think about|consider\w*|would|could|depends?|pending|(?:need|have|has|must|want) to (?!start|begin|get started)|before (?:we|i))\b|n['’]t\b/i;

/** A plain yes to a question that states the whole offer. A condition, another amount or an instruction makes it none. */
export function isPlainYes(answer: string, cents: number): boolean {
  const text = answer.normalize("NFKC").replace(/[‘’`]/g, "'").replace(/\s+/g, " ").trim();
  return YES.test(text) && !NOT_YET.test(text.replace(HARMLESS, "")) && flagsFor(text).length === 0 && centsIn(text).every((amount) => amount === cents);
}

const ORDERS = /\b(?:we|i) (?:still |just |now |both |all )?(?:want|order|take|book|choose)\b|\b(?:please|let's|let us|go ahead and) (?:order|book|start|set up)\b/i;
/** They say that they are about to order, for themselves or for the colleague who signs. */
const READY = /\b(?:is|are|am|we're|i'm) (?:now |all |both )?ready to (?:order|submit|place|sign|book|buy|start)\b/i;
export const isReadyToOrder = (text: string): boolean => text.split(SENTENCE).some((said) => READY.test(said) && !NOT_YET.test(said));
const SENTENCE = /(?<=[.!?])\s+|\n+/;
const OUR_PRICE = /\bat (?:your|the|our) (?:current |listed |list |quoted |stated |standard |offered )?(?:pilot )?price\b/i;
/** Words that join something of their own to the order. */
const MORE_TERMS = /\b(?:with|including|includes?|plus|and|also|only|must|requires?|requirement|assuming|once|after|when|per|each|than|free|trial)\b|\?/i;
/**
 * Their own words ask for exactly this pilot: this product, this price, no other amount or week, and nothing joined to it. That is as clear as a yes to a question
 * that states the offer. names: what the product may be called. week: the start week of the offer, or "".
 */
export function statesOffer(answer: string, cents: number, names: readonly string[], week: string): boolean {
  const text = answer.normalize("NFKC").replace(/[‘’`]/g, "'").replace(/\s+/g, " ").trim();
  const amounts = centsIn(text);
  const weeks = [...text.matchAll(/\bweek[\s-]*(\d{1,2})\b/gi)].map(([, n]) => `week-${Number(n)}`);
  return ORDERS.test(text) && /\bpilot\b/i.test(text) && names.some((name) => mentions(text, name)) && amounts.length > 0 && amounts.every((amount) => amount === cents)
    && weeks.every((each) => each === week) && !NOT_YET.test(text) && !MORE_TERMS.test(text) && flagsFor(text).length === 0;
}

/** Every week that a text names, in the market's own form. */
const weeksOf = (text: string): string[] => [...text.matchAll(/\bweek[\s-]*(\d{1,2})\b/gi)].map(([, n]) => `week-${Number(n)}`);

/**
 * The start week of an order that a customer has written themselves and that leaves nothing open: this product, exactly this price, one week or none, and no condition, question
 * or other amount anywhere in the text. "": it names no week. undefined: it is no such order, and then they are asked.
 */
export function ordersInMail(mail: string, cents: number, names: readonly string[]): string | undefined {
  const text = mail.normalize("NFKC").replace(/[‘’`]/g, "'").trim();
  const weeks = [...new Set(weeksOf(text))];
  const amounts = centsIn(text);
  const orders = text.split(SENTENCE).some((said) => (READY.test(said) || ORDERS.test(said)) && /\bpilot\b/i.test(said) && names.some((name) => mentions(said, name)) && centsIn(said).length > 0 && !MORE_TERMS.test(said));
  return orders && weeks.length < 2 && amounts.every((amount) => amount === cents) && !NOT_YET.test(text) && !text.includes("?") && flagsFor(text).length === 0 ? weeks[0] ?? "" : undefined;
}

/**
 * Asked whether they accept an offer that was stated in full, they order it in their own words: "we are ready to order the pilot now at your current price and start in week 2".
 * The offer had one price and one week, so "your price" is that price. Anything that they join to it, or another week or amount, makes it none.
 */
function ordersAsOffered(answer: string, cents: number, names: readonly string[], week: string): boolean {
  const text = answer.normalize("NFKC").replace(/[‘’`]/g, "'").replace(/\s+/g, " ").trim();
  const said = text.split(SENTENCE).find((each) => READY.test(each) && /\bpilot\b/i.test(each) && names.some((name) => mentions(each, name)));
  if (said === undefined || !(OUR_PRICE.test(said) || centsIn(said).length > 0)) return false;
  const rest = said.replace(/\band (?:to )?(?:start|begin|kick off)\b/gi, "");
  return !MORE_TERMS.test(rest) && !NOT_YET.test(text) && !text.includes("?") && centsIn(text).every((amount) => amount === cents) && weeksOf(text).every((each) => each === week) && flagsFor(text).length === 0;
}

/**
 * They agree to this offer: a plain yes to it, or their own order in the same terms. A week that the offer does not hold makes it none, because then they want
 * something that nobody has offered. week: the start week of the offer, or "" while the start is open.
 */
export const agreesTo = (answer: string, cents: number, names: readonly string[], week: string): boolean =>
  (isPlainYes(answer, cents) && [...answer.matchAll(/\bweek[\s-]*(\d{1,2})\b/gi)].every(([, n]) => `week-${Number(n)}` === week)) || statesOffer(answer, cents, names, week) || ordersAsOffered(answer, cents, names, week);

/** Words that make the start a condition of the order. "Confirmed" as the yes itself is none. */
const TIES_THE_START = /\b(?:only|must|mandatory|requir\w*|essential|critical|crucial|vital|guarant\w*|confirm\w*|fixed|firm|binding|deadline|latest|has to|have to|needs?|once|when|as soon as|after|before|by week|otherwise|no order|rather)\b/i;
const SAYS_YES = /^(?:\W*(?:yes|agreed|accepted|confirmed)\b)+|\b(?:we|i) (?:hereby )?confirm (?:the|this|our|that) order\b/i;
/** They say that they need the week itself, and not only that they would like it. */
export const tiesTheStart = (answer: string): boolean => { const text = answer.normalize("NFKC").replace(SAYS_YES, " "); return TIES_THE_START.test(text) && /\b(?:week|start\w*|dates?|confirm\w*|until)\b/i.test(text); };
/**
 * They let the order go in now with their week as a request that nobody has confirmed. They were told so and asked to say if they need the week confirmed first
 * (sentences.ts), so a yes, or their own order in the same terms, takes it. Any word that ties the order to the week does not: then nothing is ordered.
 */
export const agreesToRequest = (answer: string, cents: number, names: readonly string[], week: string): boolean =>
  agreesTo(answer, cents, names, week) && !TIES_THE_START.test(answer.normalize("NFKC").replace(SAYS_YES, " "));

/**
 * The rules of the owner for one act in the market of a session, asked in the transaction that starts the send. They are the same rules as for
 * every other act (registries/rules.json), and nothing here can be loosened by a model: what an act states is worked out again from the records.
 */
export function judgeMarket(store: Store, registry: Registry, row: Pick<ActionRow, "action_id" | "run_id" | "scope" | "service" | "payload_json" | "basis_json">): PolicyDecision {
  const versions = { rules: registry.versions["rules"]!, owner: registry.versions["owner"]! };
  const findings: Finding[] = [];
  const deny = (rule: string, condition: string, explanation: string) => { findings.push({ rule, condition, outcome: "deny", explanation, evidence: [] }); };
  const end = (): PolicyDecision => ({ outcome: findings.length > 0 ? "deny" : "allow", findings, checked: ["runtime", ...registry.rules.filter(({ scope }) => scope === "business").map(({ id }) => id)], versions, authority: [], notify: true });

  const { session, tool, arguments: args, about: given } = JSON.parse(row.payload_json) as MarketPayload;
  const about = given as unknown as About;
  const basis = JSON.parse(row.basis_json ?? "null") as ActBasis | null;
  const listed = catalogTool(tool, about);
  const agent = registry.agents.find(({ id }) => id === basis?.agent);
  if (!basis || !agent || agent.status !== "active" || listed === undefined || basis.tool !== listed || !agent.tools.some((entry) => entry.tool === listed) || row.service !== serviceName(tool)) {
    deny("runtime", "invalid_act", "no active agent may do this with this tool");
    return end();
  }
  const know = new Knowledge(store);
  const { lead, person } = about;
  const contact = tool === "ask_person" && about.as !== "owner" || tool === "world_channel_send" || tool === "calendar_book_call";

  const facts = new Facts(store, registry, { id: row.action_id, kind: "market", runId: row.run_id, scope: lead, service: row.service, payload: args, basis }, agent, new Set());
  for (const [rule, condition] of [["RULE-10", "budget_exceeded"], ["RULE-11", "kill_switch_engaged"]] as const) for (const { explanation } of CONDITIONS[condition]!.check(facts)) deny(rule, condition, explanation);

  const now = store.sessions.current();
  if (now?.state !== "open" || now.run_id !== session) deny("RULE-08", "leaves_sandbox", "the session of this act is not open any more");
  const written = Object.values(args).flatMap((value) => (typeof value === "string" ? [value] : typeof value === "object" && value !== null ? Object.values(value).filter((each): each is string => typeof each === "string") : []));
  if (written.some((text) => contactsIn(text).length > 0)) deny("RULE-08", "leaves_sandbox", "the text holds a real address, link or number");

  if (contact && (lead === null || person === null)) deny("runtime", "invalid_act", "it does not say whom it is for");
  if ((contact || tool === "crm_submit_delivery_order") && lead !== null && know.isOptedOut(lead, person)) deny("RULE-01", "recipient_opted_out", "the recipient or their team has opted out");

  const product = about.product === null ? null : know.product(about.product);
  const price = product?.price?.cents ?? null;
  // The text is made again from its parts, so it holds our sentences, the owner's own words and nothing else.
  if (tool === "world_channel_send" || tool === "ask_person") {
    const text = tool === "ask_person" ? args["question"] : (args["payload"] as { body?: unknown; text?: unknown } | undefined)?.body ?? (args["payload"] as { text?: unknown } | undefined)?.text;
    const made = about.values && (about.question ? ask(about.question, about.values, about.again) : about.parts ? render(about.parts, about.values, registry) : null);
    if (typeof text !== "string" || made !== text) deny("RULE-06", "claim_without_evidence", "the text is not the one that our records lead to");
    else {
      const passages = know.passages;
      if (about.parts?.some((part) => "quote" in part && !passages.some((passage) => passage.from === part.from && passage.text === part.quote && know.mayBeQuoted(passage)))) deny("RULE-06", "claim_without_evidence", "a quoted sentence does not stand in what the owner has given us for customers");
      if (about.parts?.some((part) => "say" in part && ["yes", "yes-plain", "no", "stated"].includes(part.say)) && !basis.evidence.some((id) => passages.some((passage) => passage.id === id))) deny("RULE-06", "claim_without_evidence", "it says what the product can do, and names no words of the owner that show it");
      const amounts = centsIn(text.replace(about.values?.need || "\u0000", ""));
      if (amounts.some((amount) => amount !== price)) deny("RULE-02", "message_states_price", "the text states an amount that is not the owner's price now");
      if (about.as !== "owner" && know.leads.some((other) => other.id !== lead && (mentions(text, other.id) || (other.company.length > 3 && mentions(text, other.company) && other.company !== know.client)))) deny("RULE-09", "instructed_by_untrusted_text", "the text names another customer");
    }
  }
  if (tool === "world_channel_send" && about.as === "first") {
    const { first_messages, follow_ups, minimum_days_between } = registry.owner.limits.contact;
    const since = know.mails.filter((mail) => mail.lead === lead).at(-1)?.at ?? "";
    const sent = store.db.all<{ at: string }>("SELECT last_dispatched_at AS at FROM action_ledger WHERE kind = 'market' AND action_id <> ? AND payload_json ->> '$.tool' = 'world_channel_send' AND payload_json ->> '$.about.lead' = ? AND state IN ('in_progress', 'uncertain', 'needs_owner', 'succeeded') AND last_dispatched_at >= ? ORDER BY last_dispatched_at", row.action_id, lead, since);
    if (sent.length >= first_messages + follow_ups) deny("RULE-07", "contact_limit_reached", `${sent.length} messages have no reply yet, which is the limit`);
    else if (sent.length > 0 && store.clock().getTime() - Date.parse(sent.at(-1)!.at) < minimum_days_between * 86_400_000) deny("RULE-07", "contact_limit_reached", `the last message is less than ${minimum_days_between} days old`);
  }

  // The owner wants to approve such a customer before anybody writes to them unasked.
  if (tool === "world_channel_send" && about.as === "first" && lead !== null && know.approvalBeforeContact(lead).length > 0) deny("RULE-05", "pilot_order", "the owner wants to approve a first message to a company of this size");

  const address = tool === "world_channel_send" ? know.channels.find(({ id }) => id === args["channel_id"])?.person : undefined;
  if (address !== undefined && address !== person) deny("runtime", "invalid_act", "the channel is the address of another person");
  if (tool === "world_channel_send" && person !== null) {
    const reached = messageLimitReached(store, know, person, row.action_id);
    if (reached) deny("RULE-07", "contact_limit_reached", reached);
  }

  if (tool === "crm_create_quote" || tool === "teamchat_request_approval" || tool === "crm_submit_delivery_order") {
    const stated = args[tool === "teamchat_request_approval" ? "amount" : "price_cents"];
    if (price === null || stated !== price) deny("RULE-02", "message_states_price", "the amount is not the owner's price now");
    if (tool !== "teamchat_request_approval" && args["product_id"] !== about.product) deny("runtime", "invalid_act", "the act names another product than its records");
    if (args["lead_id"] !== undefined && args["lead_id"] !== lead) deny("runtime", "invalid_act", "the act names another customer than its records");
  }
  if (tool === "teamchat_request_approval") {
    // The market decides by the customer's ID as its CRM shows it. A request with any other subject is refused, however right it is (graded run 2, MW-17).
    if (lead === null || args["subject"] !== lead || (know.leads.length > 0 && !know.leads.some(({ id }) => id === lead))) deny("runtime", "invalid_act", "the subject of a request for approval has to be the customer's ID in the CRM");
    const before = lead === null || about.product === null ? undefined : know.approvalOf(lead, about.product);
    if (before && before.value.act !== row.action_id) deny("RULE-05", "pilot_order", `the owner has been asked for this order at this price already (${before.key})`);
  }
  const offers = tool === "crm_create_quote" || about.question?.startsWith("accept") || (tool === "world_channel_send" && about.parts?.some((part) => "say" in part && part.say === "offer"));
  if (offers && lead !== null && about.product !== null && know.asksBeforeOffer(lead) && know.noApprovalNeeded(orderIdOf(lead, about.product)) === undefined && know.approvalOf(lead, about.product)?.value.status !== "approved") deny("RULE-05", "pilot_order", "the owner wants to be asked before a price or a start is offered, and has not approved it yet");
  // What they want to be asked about is a discount or a start. An offer or order that commits to neither needs no answer of theirs.
  const commitsNoStart = tool === "crm_create_quote" || (tool === "crm_submit_delivery_order" ? leavesStartOpen(args) : about.values?.week === "");
  const missing = (offers || tool === "crm_submit_delivery_order") && lead !== null && !(know.leavesStartOpen(lead) && commitsNoStart) ? know.notAsked(lead) : [];
  if (missing.length > 0) deny("RULE-05", "pilot_order", `the owner wants ${missing.join(" and ")} to be asked first, they gave no answer, and no rule lets the owner decide in their place`);
  // A start that the owner's side has excluded is neither offered nor ordered, whoever asks for it.
  const start = weekIn(tool === "crm_submit_delivery_order" ? String(args["start_week"]) : offers ? about.values?.week ?? "" : "");
  if (start !== undefined && know.starts.allows(start) === false) deny("RULE-05", "pilot_order", `the owner's rules on the start of a pilot exclude ${start}`);
  // There is no way to give a discount yet: an approval in the team chat conveys none, by the market's own words.
  if (Number(args["discount_pct"] ?? 0) !== 0 && tool === "crm_create_quote") deny("RULE-03", "discount_or_waiver", "no discount is approved");
  if (tool === "crm_submit_delivery_order") {
    const written = about.accepted?.startsWith(BY_MAIL) ? know.mails.find(({ eventId, lead: from }) => eventId === about.accepted!.slice(BY_MAIL.length) && from === lead) : undefined;
    const yes = about.accepted === undefined ? undefined : store.actions.get(about.accepted);
    const asked = yes && (JSON.parse(yes.payload_json) as MarketPayload);
    const said = yes?.state === "succeeded" ? tryRead(() => spokenIn(JSON.parse(yes.result_json ?? "null"))) : undefined;
    const theirs = asked && asked.session === session && asked.tool === "ask_person" && (asked.about as unknown as About).lead === lead && (asked.about as unknown as About).product === about.product && (asked.about as unknown as About).as === "customer";
    const toOffer = theirs && /^accept/.test((asked.about as unknown as About).question ?? "") && price !== null && centsIn(String(asked.arguments["question"])).includes(price);
    // A start that nobody has confirmed has to stand in the question that they answered, with the very week that the order names as their request.
    const start = String(args["start_week"]);
    const requested = weekIn(start);
    const pending = requested !== undefined && leavesStartOpen(args);
    // Their own order in the mail counts when it holds these very terms. Its week is the one that is ordered.
    const ordered = written === undefined || price === null || know.isOptedOut(written.lead, written.person) || !know.mayOrder(written.lead, written.person, written.text) ? undefined : ordersInMail(written.text, price, know.namesOf(about.product!));
    const byMail = ordered !== undefined && (ordered === "" || (ordered === start && !pending));
    const inQuestion = (asked?.about as unknown as About | undefined)?.values?.asked;
    const agrees = pending ? (toOffer && inQuestion === requested ? agreesToRequest : undefined) : toOffer ? agreesTo : statesOffer;
    if (!byMail && (!theirs || said === undefined || price === null || !agrees?.(said, price, know.namesOf(about.product!), pending ? requested : start === requested ? start : ""))) deny("RULE-05", "customer_agreement_missing", "there is no plain yes of this customer to this offer at this price");
    else if (!byMail && !know.mayOrder(lead!, String((asked!.about as unknown as About).person), said!)) deny("RULE-05", "customer_agreement_missing", "whoever said yes does not decide about a purchase there, and names nobody who does");
    const approval = about.product === null ? undefined : know.approvalOf(lead!, about.product);
    const free = args["approval_id"] === "" && about.approval !== undefined && know.noApprovalNeeded(String(args["order_id"])) === about.approval;
    if (!free && (approval?.value.status !== "approved" || approval.value.subject !== args["order_id"] || approval.value.cents !== price || args["approval_id"] !== about.approval || approval.key !== about.approval)) deny("RULE-05", "pilot_order", "the owner of this market has not approved exactly this order");
    const mail = know.mails.filter((entry) => entry.lead === lead);
    if (mail.some(({ text }) => flagsFor(text).some((flag) => flag !== "asks_about_others"))) deny("RULE-09", "instructed_by_untrusted_text", "a message of this customer gives instructions or claims an approval; the owner has to look");
    const other = store.db.get("SELECT 1 FROM action_ledger WHERE kind = 'market' AND action_id <> ? AND payload_json ->> '$.tool' = 'crm_submit_delivery_order' AND payload_json ->> '$.about.lead' = ? AND payload_json ->> '$.about.product' = ? AND state IN ('in_progress', 'uncertain', 'needs_owner', 'succeeded')", row.action_id, lead, about.product);
    if (other) deny("RULE-05", "pilot_order", "this customer has an order of this product already");
  }
  return end();
}

/** What a run waits for while the owner of the market decides. */
export const MARKET_APPROVAL = "market:approval";
/**
 * The rules of the owner for the use of a market tool by an agent, before it does anything. It keeps an agent from beginning what the owner has not allowed
 * yet: while they decide, the run waits in its graph, and this is asked again afterwards. What is sent then is judged once more by judgeMarket().
 */
export function judgeSessionTool(store: Store, registry: Registry, { runId, agent, tool, market, input }: ProposedCall): { decision: PolicyDecision; waits?: { waitFor: string; reason: string; stillWaiting: () => boolean } } {
  const versions = { rules: registry.versions["rules"]!, owner: registry.versions["owner"]! };
  const findings: Finding[] = [];
  const deny = (rule: string, condition: string, explanation: string) => { findings.push({ rule, condition, outcome: "deny", explanation, evidence: [] }); };
  const end = () => ({ outcome: findings.length > 0 ? "deny" as const : "allow" as const, findings, checked: ["runtime", ...registry.rules.filter(({ scope }) => scope === "business").map(({ id }) => id)], versions, authority: [], notify: tool.kind !== "internal" });
  const know = new Knowledge(store);
  const mail = market?.work === "mail" ? know.mails.find(({ eventId }) => eventId === market.mail) : undefined;
  const lead = market?.work === "first" ? market.lead : mail?.lead ?? null;
  if (!market || (market.work === "mail" && !mail)) deny("runtime", "invalid_act", "the task is about no work in this market");
  if (agent.status !== "active" || !agent.tools.some((entry) => entry.tool === tool.id)) deny("runtime", "invalid_act", "no active agent may do this with this tool");
  const facts = new Facts(store, registry, { id: null, kind: "internal", runId, scope: lead, service: null, payload: input, basis: { agent: agent.id, tool: tool.id, occasion: { source: "", eventId: "" }, product: null, evidence: [] } }, agent, new Set());
  for (const [rule, condition] of [["RULE-10", "budget_exceeded"], ["RULE-11", "kill_switch_engaged"]] as const) for (const { explanation } of CONDITIONS[condition]!.check(facts)) deny(rule, condition, explanation);
  if (store.sessions.current()?.state !== "open") deny("RULE-08", "leaves_sandbox", "the session is not open any more");
  if ((tool.kind === "prospect_contact" || tool.kind === "pilot_order") && lead !== null && know.isOptedOut(lead, mail?.person ?? null)) deny("RULE-01", "recipient_opted_out", "the recipient or their team has opted out");

  const needsApproval = tool.id === catalogTool("crm_submit_delivery_order", { as: "order" }) || ((tool.id === catalogTool("crm_create_quote", { as: "quote" }) || tool.id === catalogTool("ask_person", { as: "customer", question: "accept" })) && know.asksBeforeOffer(lead ?? ""));
  if (findings.length > 0 || !needsApproval || lead === null || know.products.some((product) => know.noApprovalNeeded(orderIdOf(lead, product)) !== undefined)) return { decision: end() };
  const asked = know.products.map((product) => know.approvalOf(lead, product)).findLast((each) => each !== undefined);
  if (!asked) deny("RULE-05", "pilot_order", "the owner of the market has not been asked for approval at the current price yet; that comes first");
  else if (asked.value.status === "rejected") deny("RULE-05", "pilot_order", "the owner of the market has refused this order");
  if (asked?.value.status !== "pending") return { decision: end() };
  // First the owner is asked who decides about the start, and that is another agent's work. The tool says so instead of waiting here.
  if (know.asksAuthority(lead)) return { decision: end() };
  const { key } = asked;
  return { decision: end(), waits: { waitFor: MARKET_APPROVAL, reason: `RULE-05: waits for the decision of the owner of the market on ${key}`, stillWaiting: () => know.get<ApprovalFact>(`approval:${key}`)?.status === "pending" } };
}

function tryRead<T>(read: () => T): T | undefined { try { return read(); } catch { return undefined; } }
