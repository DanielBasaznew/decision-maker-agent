import type { ExternalService } from "../../src/actions/service.ts";
import { MESSAGE_WORKFLOW } from "../../src/jobs/market.ts";
import type { Operator, OperatorParts } from "../../src/operator.ts";
import { Sales } from "../../src/sales/sales.ts";
import { coreTools } from "../../src/tools/core.ts";
import { salesTools } from "../../src/tools/sales.ts";
import { call, finish, lastResults, offered, say, turnOf } from "./agent-bench.ts";
import type { Claimed } from "../../src/discovery/discovery.ts";
import { DiscoveryBench, GOOD, GOOD_FINDINGS, listing } from "./discovery-bench.ts";

type Calls = ReturnType<typeof call>[];
/** By a tool that only this agent has. */
const AGENTS = { pilot: "submit_pilot_order", lead: "delegate_task", outreach: "send_message", conversation: "send_reply" } as const;
export type AgentName = keyof typeof AGENTS | "research";

/** The real operator with the real tools of Steps 12 to 14. A test says what each agent proposes in its next task. */
export class SalesBench extends DiscoveryBench {
  #next = new Map<AgentName, Calls[]>();
  /** What the runtime answered to the proposals, newest task last. That a customer still waits is no answer to a proposal. */
  readonly answers: string[] = [];
  #messages = 0;

  constructor() {
    super();
    this.reminders = true;
    this.provider.script = (body) => {
      const tools = offered(body);
      const agent = (Object.keys(AGENTS) as (keyof typeof AGENTS)[]).find((name) => tools.includes(AGENTS[name])) ?? "research";
      if (turnOf(body) > 1 && !JSON.stringify(body.messages.at(-1)).includes("Nobody has answered")) this.answers.push(...lastResults(body));
      const turns = this.#next.get(agent) ?? [];
      return say(...(turns.shift() ?? [finish()]));
    };
  }

  override operator(options: Partial<OperatorParts> = {}): Operator {
    const service: ExternalService = this.service;
    return super.operator({ tools: [...coreTools({ approvals: service }), ...salesTools({ mail: service, calendar: service, approvals: service })], ...options });
  }

  get sales(): Sales { return new Sales(this.scenario.memory); }

  /** One list of calls for each turn. After them the agent finishes. */
  will(agent: AgentName, ...turns: Calls[]): void { this.#next.set(agent, [...turns, [finish()]]); }

  /** A team that fits the first product, found and read by the agents. */
  async fitting(company: string, more: Omit<Claimed, "source">[] = [], text = GOOD): Promise<string> {
    const { prospect } = this.receive(listing(company, { text }));
    await this.work();
    this.will("research", [call("record_findings", { findings: [...GOOD_FINDINGS, ...more].map((finding) => ({ ...finding, source: null })), not_stated: [] })]);
    this.lead().delegate(prospect);
    await this.work();
    return prospect;
  }

  /** A message of the team arrives, and everything that is due is worked on. */
  async writes(prospect: string, text: string, person: string | null = "ada"): Promise<void> {
    this.scenario.now += 3_600_000;
    this.store.queue.accept({ source: "mail", eventId: `m${++this.#messages}`, kind: "message", payload: { prospect, person, text } }, { workflow: MESSAGE_WORKFLOW, maxAttempts: 3 });
    await this.work();
  }

  /** The owner says yes to everything that waits, and the work goes on. */
  async approve(): Promise<number> {
    const { desk } = this.operator();
    const requests = desk.requests();
    for (const request of requests) this.owner.approve(desk, request);
    await this.work();
    return requests.length;
  }

  /** What the outside has received: messages to teams, newest last. */
  sent(prospect?: string): { tool: string; person: string | null; text: string }[] {
    return this.scenario.memory.actions("message", prospect).filter(({ state, basis_json }) => state === "succeeded" && basis_json !== null).sort((a, b) => a.last_dispatched_at!.localeCompare(b.last_dispatched_at!))
      .map(({ payload_json, basis_json }) => ({ tool: (JSON.parse(basis_json!) as { tool: string }).tool, ...(JSON.parse(payload_json) as { person: string | null; text: string }) }));
  }
}

export const first = (change: Record<string, unknown> = {}) => call("send_message", { template: "first-contact", observation: "specifiable-backlog", claim: "EV-P1-02", question: "written-spec", ...change });
export const reply = (text: string) => call("send_reply", { text });
