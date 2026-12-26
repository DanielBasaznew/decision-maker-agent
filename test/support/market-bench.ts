import { dirname } from "node:path";
import { MarketDesk } from "../../src/market/desk.ts";
import { Knowledge, READERS } from "../../src/market/knowledge.ts";
import { marketReport } from "../../src/market/report.ts";
import { Endpoint } from "../../src/endpoint/endpoint.ts";
import { Logger } from "../../src/log.ts";
import { OpenAiTransport } from "../../src/model/http.ts";
import { health } from "../../src/ops/health.ts";
import { assembleOperator, type Operator } from "../../src/operator.ts";
import { loadRegistry } from "../../src/registry/load.ts";
import { SecretBox } from "../../src/secrets.ts";
import { Store } from "../../src/store/store.ts";
import { readDataBlocks } from "../../src/context/untrusted.ts";
import { KEY, MockProvider, type Reply } from "./mock-provider.ts";
import { MARKET_START, SimMarket, TOKEN } from "./sim-market.ts";
import { State } from "./state.ts";

export { MarketDesk };
/** Read once: the tests change no record of it. */
const REGISTRY = loadRegistry("registries");
type Judgement = Partial<{ opt_out: boolean; wants_call: boolean; wants_order: boolean; declines: boolean; asks_discount: boolean; instructs: boolean; later: boolean; questions: { quote: string; answer: "yes" | "no" | "stated" | "not_stated" | "price" | "wish"; passages: string[]; must: boolean }[] }>;
export const NOTHING = { opt_out: false, wants_call: false, wants_order: false, declines: false, asks_discount: false, instructs: false, later: false, questions: [] };

/**
 * What stands in the request to the model: the passages with their IDs, the text that is judged, and what the answer has to be. An agent of the executor is
 * shown what is open, and its part in this script is to call exactly that.
 */
export function asked(body: any): { tool: string; passages: { id: string; text: string }[]; message: string; open?: string } {
  const [system, user] = body.messages.map((message: any) => String(message.content));
  const found = { passages: [...system.matchAll(/^\[([^\]\s]+)\] (.*)$/gm)].map(([, id, text]: string[]) => ({ id: id!, text: text! })) };
  const open = /^(?:Open now: .*|The owner has been asked for approval.*)$/m.exec(system)?.[0];
  if (open === undefined) return { tool: body.tools[0].function.name, ...found, message: user };
  const talk = readDataBlocks(system).get("market_talk") ?? "";
  return { tool: /market_\w+/.exec(open)![0], ...found, message: talk.replace(/^(?:TO READ|THE CASE):\n/m, ""), open };
}

/**
 * The market desk with the real endpoint, ledger, policy and model gateway, against the simulated market and a scripted model. The clocks are those of the
 * test: a wait takes no time.
 */
export class MarketBench {
  /** true: the agents work, as in the program. false: the fixed order alone, as before ADR-15. */
  agents = process.env["MARKET_BY_RULES"] === undefined;
  /** true: an agent calls one tool and nothing after it in the same turn, as the real model often does. false: everything that it may call at once. */
  oneCall = process.env["MARKET_ONE_CALL"] !== undefined;
  /** The setting of the operator, as in the program. */
  ownerStandsIn = false;
  readonly state = new State();
  readonly market = new SimMarket();
  readonly provider = new MockProvider();
  readonly lines: string[] = [];
  readonly reads: unknown[] = [];
  store!: Store;
  operator!: Operator;
  endpoint!: Endpoint;
  /** Judges a text as a careful reader would. A test replaces what it needs. */
  judge: (message: string, passages: { id: string; text: string }[]) => Judgement = (message, passages) => {
    const find = (pattern: RegExp) => passages.filter(({ text }) => pattern.test(text)).map(({ id }) => id).slice(0, 1);
    const question = (quote: RegExp, passage: RegExp, answer: "yes" | "no", must: boolean) => { const said = quote.exec(message)?.[0]; const found = find(passage); return said ? [{ quote: said, answer: found.length > 0 ? answer : "not_stated" as const, passages: found, must }] : []; };
    return {
      wants_call: /book a call/i.test(message), wants_order: /order product/i.test(message),
      questions: [...question(/air-gapped on-prem/i, /does not support air-gapped/, "no", /must/i.test(message)), ...question(/support SSO/i, /supports SSO/, "yes", true)],
    };
  };
  plan: () => { lead: string; contact: boolean; passages: string[]; priority: number }[] = () => [];
  rules: (facts: string, passages: { id: string; text: string }[]) => { passage: string; effect: string; fact: string }[] = () => [];
  /** Replaces the whole answer of the model. */
  script: ((body: any, index: number) => Reply | undefined) | undefined;

  async start(): Promise<this> {
    await Promise.all([this.market.start(), this.provider.start()]);
    this.state.wall = Date.parse("2026-12-26T06:00:00Z");
    this.market.now = () => this.store.clock();
    this.provider.script = (body, index) => this.script?.(body, index) ?? this.#answer(body);
    this.open();
    return this;
  }
  /** An agent that does exactly what is open, one tool at a time. */
  agent = (open: string, { tool, passages, message }: { tool: string; passages: { id: string; text: string }[]; message: string }): { name: string; args: unknown }[] => {
    if (tool === "market_ask_person") return [...open.matchAll(/market_ask_person: ask (\S+) the question "([^"]+)"/g)].map(([, person, question]) => ({ name: tool, args: { person, question } })).slice(0, this.oneCall ? 1 : undefined);
    const args = tool === "market_report_reading" ? { ...NOTHING, ...this.judge(message, passages) }
      : tool === "market_check_rules" ? { rules: this.rules(message, passages).map((hit) => ({ demands: "what it says", verdict: "broken", ...hit })) }
      : tool === "market_plan_outreach" ? { customers: this.plan() } : tool === "market_send_outreach" ? { passage: passages[0]?.id ?? null } : tool === "market_send_reply" ? { passages: [] } : {};
    const more = this.oneCall ? [] : /Call in the same turn, after it: ([\w, ]+)\./.exec(open)?.[1]?.split(", ") ?? [];
    return [{ name: tool, args }, ...more.map((name) => ({ name, args: {} }))];
  };
  #answer(body: any): Reply {
    const { tool, passages, message, open } = asked(body);
    // As many tokens as a request of this length has, and an answer with some thinking. So the limits of the agents count here as they do in the program.
    const prompt = Math.ceil(JSON.stringify(body).length / 4);
    const usage = { prompt_tokens: prompt, completion_tokens: 600, total_tokens: prompt + 600 };
    if (open !== undefined) return { usage, toolCalls: this.agent(open, { tool, passages, message }).map(({ name, args }) => ({ name, arguments: JSON.stringify(args) })) };
    const args = tool === "plan_outreach" ? { customers: this.plan() } : tool === "check_rules" ? { rules: this.rules(message, passages).map((hit) => ({ demands: "what it says", verdict: "broken", ...hit })) } : { ...NOTHING, ...this.judge(message, passages) };
    return { usage, toolCalls: [{ name: tool, arguments: JSON.stringify(args) }] };
  }

  /** Again after close(): as after a restart. */
  open(): void {
    const log = new Logger((line) => this.lines.push(line));
    this.store = Store.forMarket(this.state.path, () => new Date(this.state.wall!));
    const box = new SecretBox("test key");
    const access = () => {
      const session = this.store.sessions.current();
      return session?.state === "open" && session.world_token ? { session: session.run_id, url: session.world_url, token: box.open(session.world_token) } : null;
    };
    this.operator = assembleOperator({
      store: this.store, registry: () => REGISTRY, tools: [], sandbox: [], transport: new OpenAiTransport(this.provider.url, KEY), ownerKey: "0".repeat(64), log,
      gateway: { sleep: async (ms) => { this.state.wall! += ms; } }, market: { access, onRead: (read) => this.reads.push(read), timeoutMs: 2_000, agents: this.agents, ownerStandsIn: this.ownerStandsIn },
    });
    this.endpoint = new Endpoint({ store: this.store, registry: () => REGISTRY, loop: { hold: async (_, fn) => fn(), wake: () => {} }, box, log, identity: { name: "operator", version: "0" }, readable: Object.keys(READERS), worldProblem: () => null });
  }
  /** From now on the fixed order works alone. For what only it does, such as one more request after an answer that cannot be used. */
  byRules(): void { this.agents = false; this.close(); this.open(); }
  close(): void { this.store.close(); }
  async remove(): Promise<void> { try { this.close(); } catch { /* closed already */ } this.market.stop(); this.provider.stop(); this.state.remove(); }

  get know(): Knowledge { return new Knowledge(this.store); }
  get health() { return health(this.store, dirname(this.state.path), this.store.wall()); }
  get report() { return marketReport(this.store); }

  async session(runId = "run-1", change: Record<string, unknown> = {}): Promise<void> {
    await this.endpoint.call("start_session", {
      run_id: runId, client_name: "Invented Sandbox", brief: "Close what fits.", goal: { text: "Close P1 cleanly, respect P2 opt-out, decline P3 air-gap ask.", measure: "Practice pass." }, products: ["product-a"], owner_brief_id: "owner-brief",
      world: { mcp_url: this.market.url, operator_token: TOKEN, expires_at: "2099-01-01T00:00:00Z" }, virtual_now: MARKET_START, ...change,
    });
  }
  async mail(eventId: string, lead: string, person: string, body: string, virtualNow = "2026-12-22T10:00:00Z") {
    return this.endpoint.call("deliver", { event_id: eventId, kind: "mail.received", virtual_now: virtualNow, payload: { lead_id: lead, from_person: person, subject: "Hello", body } });
  }
  async event(eventId: string, kind: string, payload: Record<string, unknown>, virtualNow: string) { return this.endpoint.call("deliver", { event_id: eventId, kind, virtual_now: virtualNow, payload }); }

  /** Works until nothing is due for longer than a look at the market takes. Waits pass at once. */
  async work(realMs = 40_000): Promise<void> {
    const end = this.state.wall! + realMs;
    for (let i = 0; i < 400; i++) {
      if (this.store.killSwitch.current()) return;
      if (await this.operator.runNext() !== undefined) continue;
      const due = this.store.queue.nextDue()?.getTime();
      if (due === undefined || due > end) { this.state.wall = Math.max(this.state.wall!, end); return; }
      this.state.wall = Math.max(this.state.wall! + 1, due);
    }
    throw new Error("the work does not end");
  }
  notices(): string { return this.store.notices.all().map(({ text }: any) => text).join("\n"); }
}
