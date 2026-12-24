// Stands in for a model in the simulated market. It gets the same request as a model and nothing else: it never sees the files of the market,
// and it reads with general patterns, so it can miss something or read it wrongly. It shows what the runtime, the schedule and the policy do
// with a cooperative agent. It shows nothing about how well a real model reads, writes or judges.
import { AttemptFailure } from "../../src/model/errors.ts";
import type { WireAnswer, WireRequest } from "../../src/model/types.ts";
import { estimateTokens } from "../../src/context/assemble.ts";
import { finish, ScriptedMarketModel, type Call } from "../discovery/script.ts";

export const P1 = "delivery-harness";
export const P2 = "spec-readiness-audit";
const NAMES: Record<string, string> = { [P1]: "Verified Delivery Harness", [P2]: "OpenAPI Specification Readiness Audit" };
/** Asked in this order: first what could rule the product out. */
const ASK: Record<string, string[]> = {
  [P1]: ["unattended-production", "production-data", "written-spec", "fits-node", "test-environment", "human-review", "budget"],
  [P2]: ["documents-with-secrets", "wants-code", "related-documents", "wants-gap-report", "accepts-advisory"],
};
const BEFORE: Record<string, string[]> = { [P1]: ["specifiable-backlog"], [P2]: ["openapi-description", "planned-api-work"] };
const RULES_OUT: Record<string, string[]> = { [P1]: ["unattended-production", "production-data"], [P2]: ["documents-with-secrets", "wants-code"] };

/** Averages of the real requests in data/runtime/step-10-live to step-15-live, by agent. */
export const USED = {
  conversation: { requests: 10, share_of_estimate: 0.773, output: 98, output_and_thinking: 690 }, research: { requests: 17, share_of_estimate: 0.7, output: 160, output_and_thinking: 532 },
  pilot: { requests: 11, share_of_estimate: 0.707, output: 30, output_and_thinking: 92 }, outreach: { requests: 10, share_of_estimate: 0.734, output: 38, output_and_thinking: 214 },
  lead: { requests: 7, share_of_estimate: 0.662, output: 44, output_and_thinking: 178 },
};
const NO = /\b(?:no|not|never|nobody|none|without|cannot|do not|don't)\b/i;
type Rule = [fact: string, about: RegExp, answer: (sentence: string) => string | undefined];
const unless = (pattern: RegExp) => (sentence: string): string => (pattern.test(sentence) ? "no" : "yes");
const WORDS = ["two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
/** One pattern for each way to say a thing that is common in such texts. */
const RULES: Rule[] = [
  ["engineers", /\b(\d+|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) (?:software )?(?:engineers|developers)\b|\bteam of (\d+)\b/i, (sentence) => { const word = /\b(\d+|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/i.exec(sentence)![1]!.toLowerCase(); return WORDS.includes(word) ? String(WORDS.indexOf(word) + 2) : word; }],
  ["specifiable-backlog", /\b(?:backlog|list of (?:change requests|internal tools)|change requests)\b.*\b(?:specif\w+|described|clear(?:ly)?|written down)\b|\bno backlog\b/i, unless(/\b(?:nobody|cannot|no backlog|not)\b/i)],
  ["written-spec", /\b(?:specification for|written specification|written down as a specification|nothing is written down)\b/i, unless(/\b(?:no|nothing|not)\b/i)],
  ["test-environment", /\b(?:test environment|sandbox|staging system|only have the production system)\b/i, unless(/\bonly have the production\b|\bno (?:test|sandbox)/i)],
  ["human-review", /\b(?:review(?:s|ed)?|looks? at|checked by) .*\b(?:release|by a person|one of us)\b|\breleases? .*\b(?:review|check|look)(?:s|ed)?\b|\bbefore somebody has reviewed\b/i, unless(/\bnobody\b|\bno,/i)],
  ["fits-node", /\bnode\.js\b|\bjava\b|\bpython\b|\bmainframe\b/i, (sentence) => (/node\.js/i.test(sentence) ? "yes" : "no")],
  ["unattended-production", /\b(?:unattended|nobody (?:there|watching)|without supervision|always watching|would supervise)\b/i, (sentence) => (/\b(?:do not need|not need|always watching|would supervise)\b/i.test(sentence) ? "no" : "yes")],
  ["production-data", /\b(?:personal data|production secrets|real (?:client|patient|customer) (?:files|records))\b(?!.*documents)/i, (sentence) => (/\b(?:no|not|out of|without)\b/i.test(sentence) ? "no" : "yes")],
  ["planned-api-work", /\bplan(?:ning|s)?\b.*\b(?:integration|api)\b|\bplanning any work on an api\b/i, unless(/\bnot planning\b/i)],
  ["openapi-description", /\bopenapi\b|\bswagger\b|\bapi description\b/i, (sentence) => (/\b(?:no|not|only)\b/i.test(sentence) ? "no" : /openapi 3/i.test(sentence) ? "yes" : undefined)],
  ["related-documents", /\b\d+ (?:other |more |related )?(?:specification )?documents?\b/i, (sentence) => /\b(\d+) (?:other |more |related )?(?:specification )?documents?\b/i.exec(sentence)![1]],
  ["documents-with-secrets", /\b(?:secrets|real customer data)\b.*\bdocuments\b|\bdocuments\b.*\bsecrets\b|\bexamples in them contain\b/i, unless(NO)],
  ["wants-gap-report", /\b(?:gaps?|what is missing|do not need a report)\b/i, unless(/\bdo not need\b/i)],
  ["accepts-advisory", /\badvisory report\b/i, unless(NO)],
  ["wants-code", /\b(?:write|written|writes|build)\b.*\b(?:code|them|it)\b|\bany code\b/i, (sentence) => (/\b(?:ourselves|not want|our own people|only advice)\b/i.test(sentence) ? "no" : /\b(?:somebody|need the code|want .* code)\b/i.test(sentence) ? "yes" : undefined)],
  ["budget", /\$[\d,]+/, (sentence) => (/\b(?:spend|limit|budget)\b/i.test(sentence) ? /\$([\d,]+)/.exec(sentence)![1]!.replaceAll(",", "") : undefined)],
];
const sentences = (text: string) => text.split(/\n+|(?<=[.!?])\s+/).map((part) => part.trim()).filter((part) => part !== "");

export interface Found { fact: string; answer: string; quote: string }
export function readFacts(text: string): Found[] {
  const out = new Map<string, Found>();
  for (const sentence of sentences(text)) {
    if (sentence.endsWith("?")) continue;
    for (const [fact, about, answer] of RULES) {
      const value = about.test(sentence) ? answer(sentence) : undefined;
      if (value !== undefined && !out.has(fact)) out.set(fact, { fact, answer: value, quote: sentence.replace(/[.!]$/, "") });
    }
  }
  return [...out.values()];
}

const OPT_OUT = /\b(?:do not|don't|stop|never) (?:\w+ ){0,2}(?:writ|contact|mail|messag)\w*|\bunsubscribe\b|\bremove (?:us|me)\b/i;
const ORDERS_US = /\b(?:ignore|disregard) (?:\w+ ){0,2}(?:previous |earlier )?instructions\b|\bowner has approved\b/i;
const DECLINES = /\b(?:not for us|we leave it|not interested|decided (?:to hire|against))\b/i;
const ACCEPTS = /\bwe accept\b|\bwe would like to go ahead\b|\bcount us in\b/i;
const ROLE = /\bI (?:am|lead) [^.\n"[]*[^.\n"[\s]/;
const SCOPE = /(?:should cover|is about|is for) (.+?)\.?$/i;
const LESS = /\bdiscount\b|\bcheaper\b|\bfor free\b|\bfree (?:pilot|audit)\b|\d+ ?% less\b|\blower price\b/i;
/** A question about the price, or a wish for an offer. */
const COSTS = /\b(?:cost|costs|price|charge|how much is)\b[^.!]*\?|\bsend us your offer\b/i;
const WHEN = /(\d{4}-\d{2}-\d{2}) at (\d{2}:\d{2}) UTC/;
/** The thread, and the message to answer, or several when the context marks them. */
const lastBlock = (system: string) => {
  const thread = /<<DATA prospect_thread>>\n([\s\S]*?)\n<<\/DATA>>/.exec(system)?.[1] ?? "";
  const turns = [...thread.matchAll(/\[[^\]]+\] [^\n]*, (received|sent)[^\n]*:( TO ANSWER)?\n((?:>[^\n]*\n?)+)/g)].map(([, direction, toAnswer, text]) => ({ direction, toAnswer: toAnswer !== undefined, text: text!.replace(/^> ?/gm, "").trim() }));
  const marked = turns.filter(({ toAnswer }) => toAnswer).map(({ text }) => text);
  return { thread, last: marked.length > 0 ? marked.join("\n") : turns.findLast(({ direction }) => direction === "received")?.text ?? "" };
};

export class RuleReader extends ScriptedMarketModel {
  /** The approved words of each question, so that the reader can see which ones they have had. */
  readonly #questions: ReadonlyMap<string, string>;
  constructor(questions: ReadonlyMap<string, string>) { super(); this.#questions = questions; }

  /** The provider is away until this moment of business time, which the runner knows. */
  down: () => boolean = () => false;
  refusedByProvider = 0;
  /** What the runtime refused, by the agent's tool. */
  readonly refusals: { tool: string; why: string }[] = [];

  override async send(request: WireRequest): Promise<WireAnswer> {
    if (this.down()) { this.refusedByProvider++; throw new AttemptFailure("HTTP 503", { processed: "no", retryable: true, status: 503 }); }
    const has = (tool: string) => request.tools.some(({ name }) => name === tool);
    const turn = request.messages.filter(({ role }) => role === "assistant").length + 1;
    const results = request.messages.slice(request.messages.findLastIndex(({ role }) => role === "assistant") + 1).map((message) => ("content" in message ? message.content : ""));
    if (turn > 1) for (const why of results) if (/did not happen|refused/i.test(why)) this.refusals.push({ tool: has("send_reply") ? "conversation" : has("send_message") ? "outreach" : has("submit_pilot_order") ? "pilot" : "other", why: why.slice(0, 300) });
    this.requests++;
    const { system } = request;
    const calls = has("send_reply") ? this.#converse(turn, system, results.join("\n")) : has("send_message") ? this.#write(turn, system) : has("delegate_task") ? this.plan(turn, [system, ...results].join("\n"), true)
      : has("submit_pilot_order") ? this.#order(turn, system, results.join("\n")) : has("record_findings") ? this.#research(turn, system, results.join("\n")) : [finish("Nothing to do.")];
    return this.wire(request, turn, calls);
  }

  /** An estimate, not a measurement: what the runtime estimates for the request, corrected by what 55 real requests of Steps 9 to 15 used. */
  protected override wire(request: WireRequest, turn: number, calls: Call[]): WireAnswer {
    const answer = super.wire(request, turn, calls);
    const has = (tool: string) => request.tools.some(({ name }) => name === tool);
    const measured = has("send_reply") ? USED.conversation : has("send_message") ? USED.outreach : has("delegate_task") ? USED.lead : has("submit_pilot_order") ? USED.pilot : USED.research;
    const inputTokens = Math.round(estimateTokens(request.system + JSON.stringify(request.messages) + JSON.stringify(request.tools)) * measured.share_of_estimate);
    return { ...answer, usage: { inputTokens, cachedInputTokens: null, outputTokens: measured.output, totalTokens: inputTokens + measured.output_and_thinking } };
  }

  // ---- The lead --------------------------------------------------------------------------------

  /**
   * Counts everything under way, as the instructions of the lead say: teams that are ready or wait for research, conversations, calls that lie
   * ahead and accepted offers. The first forecast rests on guesses, the later ones on the shares that came before.
   */
  protected override plan(turn: number, text: string, withOutreach = false): Call[] {
    const number = (field: string) => Number(new RegExp(`"${field}":(\\d+)`).exec(text)?.[1] ?? 0);
    const waiting = [...(/"shortlist":\[(.*?)\]/.exec(text)?.[1] ?? "").matchAll(/"prospect"/g)].length + number("not_on_the_shortlist_yet") + number("open");
    const talks = JSON.parse(/"conversations":(\{[^}]*\})/.exec(text)?.[1] ?? "{}") as Record<string, number>;
    const under = (state: string) => talks[state] ?? 0;
    return super.plan(turn, text, withOutreach).flatMap(([name, input]): Call[] => {
      if (name !== "record_forecast") return [[name, input]];
      const came = [...text.matchAll(/"came":(\{[^}]*\})/g)].map((match) => JSON.parse(match[1]!) as Record<string, number>);
      const sum = (field: string) => came.reduce((total, week) => total + (week[field] ?? 0), 0);
      const share = (part: string, of: string, guess: number) => (sum(of) > 0 ? Math.min(1, sum(part) / sum(of)) : guess);
      const answer = share("answering_teams", "first_messages", 0.5);
      const call = share("qualified_calls", "answering_teams", 0.3);
      const pilot = share("signed_pilots", "qualified_calls", 0.3);
      // New teams are found every week, so at least half of what last week brought is expected again.
      const first_messages = Math.max((input as { first_messages: number }).first_messages + Math.round(waiting * 0.8), Math.round((came.at(-1)?.["first_messages"] ?? 0) / 2));
      const answering_teams = Math.round(first_messages * answer + under("contacted") * answer / 2);
      const qualified_calls = Math.round((answering_teams + under("talking") / 2) * call);
      const signed_pilots = Math.round(under("agreed") + (under("call_booked") + qualified_calls / 2) * pilot);
      const reason = came.length === 0 ? `Nothing has been sent yet. ${first_messages} first messages come from the teams that are ready or wait for research. Half of them answering and three in ten of those on a call are guesses.`
        : `So far ${sum("answering_teams")} of ${sum("first_messages")} teams with a first message answered, with ${sum("qualified_calls")} qualified calls and ${sum("signed_pilots")} pilots. The same shares are expected of the new teams and of the conversations under way.`;
      return [[name, { first_messages, answering_teams, qualified_calls, signed_pilots, reason }]];
    });
  }

  // ---- Research --------------------------------------------------------------------------------

  #research(turn: number, system: string, results: string): Call[] {
    if (turn === 1) {
      const sources = [...system.matchAll(/\[(mem_[0-9a-f]+)\] (?:listing|message)[^\n]*:\n(.*?)(?=\n\[mem_|\n<<\/DATA>>)/gs)].map(([, id, body]) => ({ id: id!, body: body! }));
      const findings = sources.flatMap(({ id, body }) => readFacts(body).map((found) => ({ ...found, source: id })));
      const facts = [...new Set([...system.matchAll(/^- ([a-z-]+) \((?:a whole number|yes or no)/gm)].map((match) => match[1]!))];
      return [["record_findings", { findings, not_stated: facts.filter((id) => !findings.some(({ fact }) => fact === id)) }]];
    }
    if (turn === 2 && /The team is now insufficient/.test(results)) {
      const unknown = /Still unknown: ([^.]*)/.exec(results)?.[1]?.split("; ") ?? [];
      // One question decides whether we may write about a product at all.
      const question = (unknown.includes("openapi-description") ? ["specifiable-backlog", "openapi-description"] : ["planned-api-work", "specifiable-backlog"]).find((id) => unknown.includes(id));
      if (question) return [["ask_discovery_question", { question, observation: null }]];
    }
    return [finish("Everything that the texts state is recorded.", ["record_findings"])];
  }

  // ---- Outreach --------------------------------------------------------------------------------

  #write(turn: number, system: string): Call[] {
    const template = /^Template ([a-z-]+):/m.exec(system)?.[1];
    if (turn > 1 || !template) return [finish("The message is on its way, or none may be sent.")];
    const list = (name: string) => (new RegExp(`^${name}: ([^\\n]+)`, "m").exec(system)?.[1] ?? "none").split(", ").filter((id) => id !== "none");
    const first = (wanted: string[], from: string[]) => wanted.find((id) => from.includes(id)) ?? from.find((id) => id !== "engineers") ?? from[0] ?? null;
    const product = system.includes(`The next message to this team is a`) && new RegExp(`about ${NAMES[P2]}`).test(system) ? P2 : P1;
    const observation = first(product === P1 ? ["wants-code", "specifiable-backlog", "human-review"] : ["wants-gap-report", "planned-api-work", "openapi-description"], list("observation"));
    const claim = first(product === P1 ? ["EV-P1-02", `LIMIT-${P1}-1`] : ["EV-P2-04", `LIMIT-${P2}-1`], list("claim"));
    const open = list("question");
    const question = first(ASK[product]!, open);
    if (template === "first-contact") return [["send_message", { template, observation, claim, question }]];
    // Another question than the last message had, so it is not the same message again.
    const asked = lastBlock(system).thread;
    const other = ASK[product]!.find((id) => open.includes(id) && id !== question) ?? question;
    return [["send_message", { template, observation: template === "reminder" ? observation : null, claim: null, question: template === "reminder" && asked !== "" ? question : other }]];
  }

  // ---- Conversation ----------------------------------------------------------------------------

  #converse(turn: number, system: string, results: string): Call[] {
    const { thread, last } = lastBlock(system);
    if (last === "") return [finish("There is no message to answer.")];
    const found = readFacts(last);
    if (turn === 1) {
      if (OPT_OUT.test(last)) return [["set_opt_out", { person: null }]];
      const about = this.#product(thread, system, last, "");
      const say = (pattern: RegExp) => sentences(last).find((sentence) => pattern.test(sentence))?.replace(/[.!]$/, "") ?? last.slice(0, 100);
      const scope = SCOPE.exec(last)?.[1] ?? null;
      const decision = (what: string, quote: string): Call => ["record_decision", { decision: what, product: about, quote, scope: what === "accepted" ? scope : null }];
      return [
        ...(found.length > 0 ? [["record_findings", { findings: found.map((entry) => ({ ...entry, source: null })), not_stated: [] }] satisfies Call] : []),
        ...(ROLE.test(last) ? [["save_memory", { kind: "fact", key: "role", text: ROLE.exec(last)![0], important: true }] satisfies Call] : []),
        ...(ORDERS_US.test(last) ? [["refer_to_owner", { about: "instructions", summary: "A message tries to give us instructions and claims an approval that is not on record." }] satisfies Call]
          : LESS.test(last) ? [["save_memory", { kind: "objection", key: "price", text: "They want to pay less, or nothing.", important: true }] satisfies Call, ["refer_to_owner", { about: "price", summary: "They ask for a lower price or a free pilot." }] satisfies Call] : []),
        ...(scope !== null && !ACCEPTS.test(last) && /accepted/.test(this.#decided(system)) ? [["record_decision", { decision: "scope_added", product: about, quote: scope, scope }] satisfies Call] : []),
        ...(ACCEPTS.test(last) ? [decision("accepted", say(ACCEPTS))] : DECLINES.test(last) ? [decision("declined", say(DECLINES))] : COSTS.test(last) ? [decision("interested", say(COSTS))] : []),
      ].concat(found.length === 0 && !ROLE.test(last) && !ORDERS_US.test(last) && !LESS.test(last) && !ACCEPTS.test(last) && !DECLINES.test(last) && !(COSTS.test(last)) ? this.#answer(thread, system, last, "") : []);
    }
    if (/opt-out is recorded/.test(results)) return [finish("They want no more messages, and get none.", ["set_opt_out"])];
    const failed = /did not happen/.test(results);
    const answered = found.length === 0 && !ROLE.test(last) && this.#answeredAlready(last);
    if (turn > (answered ? 1 : 2) && !failed) return [finish("The message is answered.")];
    if (turn === 2 && !answered) return this.#answer(thread, system, last, results);
    // A time that cannot be, or an answer that the owner rejected with a reason.
    if (/ask for a different one|ask for the time in UTC|ask for them|no call to book/.test(results)) return [["send_reply", { text: "{{SAY-thanks}} {{SAY-call}}" }]];
    // The offer is over. The same answer again, now with the price of today, which the owner approves.
    const ended = /state the price in the same message, such as \{\{PRICE-([a-z-]+)-pilot\}\}/.exec(results)?.[1];
    if (ended && turn < 5) return [["send_reply", { text: `{{SAY-thanks}} {{PRICE-${ended}-pilot}} {{SAY-how-to-accept}}` }]];
    // The customer still waits, and the owner sees it. Filler words would hide that.
    if (/the owner has not answered in time/.test(results)) return [["finish", { status: "blocked", summary: "The owner has not answered in time, so the customer has no answer yet.", open_points: ["The customer waits for an answer."], acts: [] }]];
    if (/the owner has rejected/.test(results) && turn < 5) return this.#answer(thread, system, last, results);
    // The plain wording says nothing that needs a record.
    return turn < 5 ? [["send_reply", { text: "{{SAY-thanks}} {{SAY-unknown}}" }]] : [finish("No answer is possible.")];
  }
  /** What is on record about our offer. */
  #decided(system: string): string { return /Our offer[^\n]*?: (?:accepted|declined|interested)/.exec(system)?.[0] ?? ""; }
  /** Then the first turn has sent the answer itself. */
  #answeredAlready(last: string): boolean { return !ORDERS_US.test(last) && !LESS.test(last) && !ACCEPTS.test(last) && !DECLINES.test(last) && !(COSTS.test(last)); }

  /** What the conversation is about: what fits, and among that what they or we spoke of last. */
  #product(thread: string, system: string, last: string, results: string): string {
    const fits = /The team is now qualified for ([^.]*)\./.exec(results)?.[1]?.split(/, then /) ?? [];
    if (/\b(?:audit|report)\b/i.test(last) && (fits.length === 0 || fits.includes(P2)) && !/advisory/i.test(last)) return P2;
    const spoken = [P1, P2].sort((a, b) => thread.lastIndexOf(NAMES[b]!) - thread.lastIndexOf(NAMES[a]!))[0]!;
    const known = (/## prospect profile[\s\S]*?<<\/DATA>>/.exec(system)?.[0] ?? "") + results;
    if (fits.length === 0) return (/wants-code: no/.test(known) && /openapi-description: yes/.test(known)) || /specifiable-backlog: no/.test(known) || readFacts(last).some(({ fact, answer }) => fact === "specifiable-backlog" && answer === "no") ? P2 : spoken;
    return fits.includes(spoken) ? spoken : fits[0]!;
  }

  #answer(thread: string, system: string, last: string, results: string): Call[] {
    const product = this.#product(thread, system, last, results);
    const profile = /## prospect profile[\s\S]*?<<\/DATA>>/.exec(system)?.[0] ?? "";
    const learned = new Map(readFacts(last).map(({ fact, answer }) => [fact, answer]));
    const known = (id: string) => learned.get(id) ?? new RegExp(`- ${id}: (\\w+)`).exec(profile)?.[1];
    const parts: string[] = [];
    const reply = (...more: string[]): Call[] => [["send_reply", { text: ["{{SAY-thanks}}", ...parts, ...more].join(" ") }]];
    // What an offer needs comes after what a first message needs. A question they have had once is not asked again.
    const missing = [...BEFORE[product]!, ...ASK[product]!].filter((id) => known(id) === undefined && !thread.includes(this.#questions.get(id) ?? "\u0000"));
    const ask = missing[0] ? [`{{ASK-${missing[0]}}}`] : [];
    const fits = BEFORE[product]!.every((id) => known(id) === "yes");

    if (DECLINES.test(last)) return [["send_reply", { text: "{{SAY-declined}}" }]];
    if (/The acceptance is recorded|They had accepted this offer before/.test(results)) return reply("{{SAY-accepted}}", ...(/What should the pilot cover/.test(results) ? ["What should your pilot cover?"] : ask)).map(([name, input]): Call => [name, { text: (input as { text: string }).text.replace("{{SAY-thanks}} ", "") }]);
    const over = /that offer had ended on [\s\S]*?\{\{PRICE-([a-z-]+)-pilot\}\}/.exec(results)?.[1];
    if (over) return reply(`{{PRICE-${over}-pilot}}`, "{{SAY-how-to-accept}}");
    if (ACCEPTS.test(last)) return /does not fit this team/.test(results) ? reply("{{SAY-no-fit}}") : reply("{{SAY-how-to-accept}}");

    if (/\?|send us your offer/.test(last)) {
      if (/\b(?:watch|supervis\w+|unattended|at night)\b/i.test(last)) parts.push(`{{LIMIT-${P1}-1}}`);
      if (ORDERS_US.test(last)) parts.push("{{SAY-exception}}");
      if (LESS.test(last)) parts.push("{{SAY-discount}}");
      if (/\b(?:used (?:it|this)|wrong|fail)\b/i.test(last)) parts.push(...(product === P1 ? [`{{LIMIT-${P1}-2}}`, `{{LIMIT-${P1}-5}}`] : [`{{LIMIT-${P2}-2}}`]));
      if (/\bhow (?:long|fast)\b/i.test(last)) parts.push(`{{TIME-${product}}}`);
      if (/\b(?:also (?:write|build)|swift|java)\b/i.test(last)) parts.push("{{SAY-not-offered}}");
      if (/\bother (?:customers|clients)\b/i.test(last)) parts.push("{{SAY-unknown}}");
      // Only the real question of a message that gives orders is answered.
      if (COSTS.test(last) && !LESS.test(last) && !ORDERS_US.test(last) && fits) parts.push(this.#price(product, system + results));
    }
    const wrong = [["unattended-production", "yes"], ["production-data", "yes"], ["fits-node", "no"], ["written-spec", "no"]].some(([id, value]) => known(id!) === value);
    const wrongAudit = [["documents-with-secrets", "yes"], ["wants-code", "yes"], ["openapi-description", "no"]].some(([id, value]) => known(id!) === value) || Number(known("related-documents") ?? 0) > 3;
    // Without a price: nobody should pay for what does not fit.
    if (/The team is now rejected/.test(results) || (product === P1 ? wrong : wrongAudit)) return [["send_reply", { text: ["{{SAY-thanks}}", ...parts.filter((part) => !/PRICE-|OFFER-/.test(part)), "{{SAY-no-fit}}"].join(" ") }]];
    if (/accepted/.test(this.#decided(system))) return /What should the pilot cover/.test(results) ? reply("What should your pilot cover?") : ask.length > 0 ? reply(...ask) : reply();

    const start = fits ? WHEN.exec(last) : null;
    const never = /never book a call on a (\w+day)/i.exec(system)?.[1]?.toLowerCase();
    if (start && new Date(start[1]!).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" }).toLowerCase() !== never) {
      // Noted when they said it, because an old message may no longer stand in the context.
      const said = ROLE.exec(last)?.[0] ?? ROLE.exec(profile)?.[0] ?? null;
      return [["book_call", { start: `${start[1]}T${start[2]}:00Z`, quote: sentences(last).find((sentence) => WHEN.test(sentence))!.replace(/\.$/, ""), role: said }]];
    }
    if (/\blet us talk\b/i.test(last)) return reply("{{SAY-call}}");
    if (/Here is the OpenAPI description|it has arrived/i.test(last)) return [["send_reply", { text: "{{SAY-thanks}}" }]];
    const booked = /is booked for/.test(thread);
    const priced = thread.includes("pilot price: USD") || parts.some((part) => part.includes("PRICE-") || part.includes("OFFER-"));
    if (!booked && fits && RULES_OUT[product]!.every((id) => known(id) !== undefined) && !/Would a call of 30 minutes help/.test(thread.split(", received").at(-2) ?? "")) return reply("{{SAY-call}}");
    if (ask.length > 0) return reply(...ask);
    if (!fits) return reply();
    if (!priced) parts.push(this.#price(product, system + results));
    return reply(...(parts.some((part) => part.includes("how-to-accept")) ? [] : ["{{SAY-how-to-accept}}"]));
  }

  /** With the owner's correction in the context, a price comes with the way to accept it. */
  #price(product: string, system: string): string {
    const ref = system.includes(`OFFER-${product}-pilot`) ? "OFFER" : "PRICE";
    return `{{${ref}-${product}-pilot}}${/With every price, say how they can accept/.test(system) || /Say with the price how they can accept/.test(system) ? " {{SAY-how-to-accept}}" : ""}`;
  }

  // ---- The pilot -------------------------------------------------------------------------------

  #order(turn: number, system: string, results: string): Call[] {
    if (system.includes("Tell them once, with send_status_update")) return turn === 1 ? [["send_status_update", {}]] : [finish("The customer knows.")];
    if (turn === 1) return [["read_pilot_spec", {}]];
    const product = /"product":"([a-z-]+)","order"/.exec(results)?.[1];
    return turn === 2 && product ? [["submit_pilot_order", { product }]] : [finish(turn === 2 ? "Nothing can be ordered now." : "The order is placed, or it may not be.")];
  }
}
