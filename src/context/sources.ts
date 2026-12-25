import { describe, trace } from "../memory/describe.ts";
import { MemoryError } from "../memory/memory.ts";
import type { Entry, Kind, Turn } from "../memory/schema.ts";
import { TIME_SLOT } from "../messages/wording.ts";
import type { AgentSession } from "../memory/session.ts";
import type { Product } from "../registry/schema.ts";
import { neutralise } from "./untrusted.ts";

/** One piece of context. It is included whole or left out; it is never cut. */
export interface Item {
  /** The entry, turn, action or record it comes from. */
  ref: string;
  text: string;
  /** If a mandatory item does not fit, there is no context at all. */
  mandatory: boolean;
  /** Among the others, a lower number goes first, and within it the newest. */
  priority: number;
  at?: string;
  shortened?: boolean;
}

export interface TaskInput {
  /** What the agent has to do now, in the runtime's or the lead's words. */
  instruction: string;
  /** Limits product facts to one product. Absent: every live product. */
  productId?: string;
  /** The run that asks. Its own messages do not change what it may send. */
  exceptRun?: string;
  /** The messages to answer, when there are several. None of them may be missing. */
  answers?: readonly { source: string; eventId: string }[];
  /** Work in the market of a session: the items of the sources that only such a session has. */
  market?: Readonly<Record<string, readonly Item[]>>;
}

export type Reading = { items: Item[] } | { turns: Turn[] };
type Reader = (session: AgentSession, task: TaskInput) => Reading;

const must = (ref: string, text: string): Item => ({ ref, text, mandatory: true, priority: 0 });
const json = (value: unknown) => JSON.stringify(value);

/** An entry as one line of data, with the marker that lets anybody look up its source. */
function line(entry: Entry, mandatory: boolean, priority = 3, note = ""): Item {
  return { ref: entry.id, at: entry.recordedAt, mandatory, priority, text: `- ${note}${entry.person ? `${entry.person}: ` : ""}${neutralise(describe(entry)).replace(/\s*\n\s*/g, " / ")} ${neutralise(trace(entry))}` };
}

/** Marks facts with more than one current value, so the agent asks instead of choosing. */
function withConflicts(entries: Entry[], toItem: (entry: Entry, note: string, conflict: boolean) => Item): Item[] {
  const key = (entry: Entry) => json([entry.kind, entry.person, entry.key]);
  return entries.map((entry) => {
    const conflict = entries.some((other) => other !== entry && key(other) === key(entry));
    return toItem(entry, conflict ? `CONFLICTING ANSWERS on "${entry.key}", ask which is right: ` : "", conflict);
  });
}

function read<K extends Kind>(session: AgentSession, scope: Entry["scope"], ...kinds: K[]): Entry<K>[] {
  return session.read(scope, kinds);
}

function products(session: AgentSession, { productId }: TaskInput): Product[] {
  return productId === undefined ? session.registry.liveProducts() : [session.registry.product(productId)];
}

const productFacts = (pick: (product: Product, session: AgentSession) => object): Reader => (session, task) => ({
  items: products(session, task).map((product) => must(`product:${product.id}`, json({ product: product.id, version: product.version, name: product.name, status: product.status, ...pick(product, session) }))),
});

/**
 * How each registered context source is read. A recipe can use any of them, and none of them knows which agent it serves.
 * Everything from memory goes through the session, so an agent's record decides what it gets.
 */
const ofMarket = (id: string): Reader => (_, { market }) => ({ items: [...(market?.[id] ?? [])] });
export const READERS: Readonly<Record<string, Reader>> = {
  market_case: ofMarket("market_case"),
  market_talk: ofMarket("market_talk"),
  market_owner_words: ofMarket("market_owner_words"),
  // Without the owner's name: a model does not need it, and a provider may keep what it is sent.
  owner_goal: ({ registry: { owner } }) => ({ items: [must("owner", json({ version: owner.version, ...owner.goal }))] }),
  owner_rules: ({ registry, agent }) => ({
    items: registry.rules.filter((rule) => !agent.policies.includes(rule.id)).map((rule) => must(rule.id, `- ${rule.id} ${rule.title} (${rule.scope})`)),
  }),
  product_fit: productFacts(({ summary, customer_fit, limitations }) => ({ summary, customer_fit, limitations })),
  product_offer: productFacts((product, { registry }) => ({
    summary: product.summary, deliverables: product.deliverables,
    claims: registry.sellableClaims(product.id).map(({ id, claim, qualifier }) => ({ evidence: id, claim, qualifier })),
    limitations: Object.fromEntries(product.limitations.map((text, i) => [`LIMIT-${product.id}-${i + 1}`, text])), also_as_reference: [`ABOUT-${product.id}`, `GETS-${product.id}`, `TIME-${product.id}`], not_claimed: product.not_claimed.map(({ claim }) => claim),
  })),
  product_prices: productFacts(({ id, pricing: { currency, pilot, after_pilot }, approved_discounts }, session) => {
    const held = session.heldPrices().filter(({ product }) => product === id);
    const last = session.offers().find(({ product }) => product === id);
    return {
      currency, [`PRICE-${id}-pilot`]: pilot, [`PRICE-${id}-after`]: after_pilot, approved_discounts,
      ...(held.length > 0 ? { earlier_offer_that_still_holds_for_this_customer: Object.fromEntries(held.map(({ ref, text }) => [ref, text])) } : {}),
      ...(last ? { our_last_offer_to_them: last.ended ? `ended on ${last.until}. It cannot be accepted any more. If they still want it, state the price again with {{PRICE-${id}-pilot}} and {{SAY-how-to-accept}}` : `made on ${last.made}${last.until ? `, open until ${last.until}` : ""}` } : {}),
    };
  }),
  delivery_channel: productFacts(({ delivery_channel, capacity }) => ({ delivery_channel, capacity })),

  pipeline_summary: (session) => ({ items: [must("pipeline", json(session.pipelineSummary()))] }),
  approval_status: (session) => ({
    items: [
      ...session.approvals().map(({ approval_id, state, expires_at }) => must(approval_id, `- approval ${approval_id}: ${state}${state === "pending" || state === "approved" ? `, until ${expires_at}` : ""}`)),
      ...session.actions("approval_request").map((action) => must(action.action_id, `- message to the owner "${neutralise(action.business_key)}": ${action.state}`)),
    ],
  }),
  order_status: (session) => ({ items: [...session.deliveries().map(({ order, product, state, since }) => must(`state-${order}`, `- delivery of ${product}: ${state.replaceAll("_", " ")} since ${since.slice(0, 10)}`)), ...session.actions("pilot_order").map((action) => must(action.action_id, `- order "${neutralise(action.business_key)}" through ${action.service}: ${action.state}${action.external_id ? `, their ID ${neutralise(action.external_id)}` : ""}, ${action.updated_at}`))] }),
  opt_out_flag: (session) => {
    if (session.prospect === null) return { items: [] };
    const optOuts = session.optOuts();
    if (optOuts.length === 0) return { items: [must("opt-out", "NO opt-out on record.")] };
    return { items: optOuts.map((entry) => must("opt-out", `OPTED OUT: ${entry.person ?? "the whole team"}, on ${entry.at.slice(0, 10)}. Send them nothing.`)) };
  },

  prospect_profile: (session) => ({
    items: withConflicts(read(session, "prospect", "decision", "fact", "finding", "preference", "objection"), (entry, note, conflict) => {
      const important = conflict || entry.kind === "decision" || (entry.kind === "fact" && (entry as Entry<"fact">).value.important);
      const open = entry.kind === "objection" && (entry as Entry<"objection">).value.status === "open";
      return line(entry, important, open ? 2 : entry.kind === "preference" ? 3 : 4, note);
    }),
  }),
  /** Each text with the ID that a finding has to name. The newest one is what the task is about. */
  prospect_sources: (session) => {
    const originals = session.originals();
    return { items: originals.map((entry, i): Item => ({
      ref: entry.id, at: entry.sourceAt, mandatory: i === originals.length - 1, priority: 1,
      text: `[${entry.id}] ${entry.kind}${entry.person ? ` from ${entry.person}` : ""}, ${entry.sourceAt.slice(0, 10)}:\n${neutralise(describe(entry))}`,
    })) };
  },
  /** For the work as a whole: what only the owner knows. For one team: what has to be found out about it. */
  discovery_strategy: (session, { productId }) => {
    if (session.prospect === null || !session.agent.memory.read.includes("prospect")) return { items: session.ownerQuestions().map(({ id, question, needed_before, state }) => must(id, `- ${id}, needed before ${needed_before === "offer" ? "an offer" : "the first message to anybody"}, ${state === "asked" ? "asked and not answered yet" : state}: ${question}`)) };
    const facts = session.factsToFind(productId);
    const known = facts.filter(({ state }) => state === "known").map(({ id }) => id);
    return { items: [
      ...facts.filter(({ state }) => state !== "known").map(({ id, type, question, neededFor, state }) => must(id, `- ${id} (${type === "number" ? "a whole number" : "yes or no"}${state === "conflict" ? ", TWO DIFFERENT ANSWERS on record" : ""}): ${question} For ${neededFor.join(", ")}.`)),
      ...(known.length > 0 ? [must("known", `Known already: ${known.join(", ")}.`)] : []),
    ] };
  },
  /** For an agent that answers: the phrases. For one that writes unasked: what the next message to this team may contain. One that does both gets both. */
  message_templates: (session, { exceptRun }) => {
    const { templates, phrases } = session.registry.messages;
    const has = (id: string) => session.agent.tools.some(({ tool }) => tool === id);
    const answers = has("send_reply") ? phrases.filter(({ text, tool }) => tool === undefined && !text.includes(TIME_SLOT)).map(({ id, when, text }) => must(`SAY-${id}`, `- {{SAY-${id}}} ${when} "${text}"`)) : [];
    if (answers.length > 0 && (!has("send_message") || session.prospect === null)) return { items: answers };
    try {
      const { use, templates: fitting, product, observations, claims, questions } = session.messageOptions(exceptRun);
      const list = (values: readonly string[]) => values.join(", ") || "none";
      return { items: [...answers, must("message-options", [`The next message to this team is a ${use.replaceAll("_", " ")}${product ? ` about ${product.name}` : ""}.`,
        ...fitting.map(({ id, parts }) => `Template ${id}: ${parts.map((part) => phrases.find((phrase) => `SAY-${phrase.id}` === part)?.text ?? `[${part}]`).join(" / ")}`),
        `observation: ${list(observations)}`, `claim: ${list(claims)}`, `question: ${list(questions)}`].join("\n"))] };
    } catch (error) {
      if (!(error instanceof MemoryError)) throw error;
      return { items: [...answers, must("message-options", `No message may be sent to this team now: ${error.message}. Templates on record: ${templates.map(({ id }) => id).join(", ")}.`)] };
    }
  },
  open_questions: (session) => ({
    items: read(session, "prospect", "question").filter(({ value }) => value.status === "open").map((entry) => line(entry, entry.value.priority === "required", 3)),
  }),
  prospect_thread: (session) => ({ turns: session.thread() }),
  /** Open promises are mandatory. Settled ones only explain the past. */
  commitments: (session) => ({
    items: read(session, "operational", "commitment").map((entry) => {
      const late = entry.value.status === "open" && entry.value.due !== null && entry.value.due < session.today;
      return line(entry, entry.value.status === "open", 5, late ? "OVERDUE. " : "");
    }),
  }),
  pilot_specification: (session) => ({ items: withConflicts(read(session, "operational", "pilot_specification"), (entry, note) => line(entry, true, 0, note)) }),
  open_risks: (session) => ({ items: read(session, "operational", "risk").filter(({ value }) => value.status === "open").map((entry) => line(entry, false, 2)) }),
  /** They can hold rules that the registry does not have yet, so none may go missing. */
  owner_answers: (session) => ({ items: withConflicts(read(session, "business", "owner_answer"), (entry, note) => line(entry, true, 0, note)) }),
  /** They are the owner's words to this agent, so none is left out. They change how it works and allow nothing. */
  owner_style_notes: (session) => {
    const { lasting, rejected } = session.ownerCorrections();
    return { items: [
      ...lasting.map(({ topic, text, version, since }) => must(`correction-${topic}`, `- ${topic} (version ${version}, since ${since.slice(0, 10)}): ${neutralise(text)}`)),
      ...rejected.map(({ act, reason, at }, i) => must(`rejection-${i + 1}`, `- on ${at.slice(0, 10)} the owner rejected this ${act} about this team: ${neutralise(reason)}. Do not propose the same again.`)),
    ] };
  },
};
