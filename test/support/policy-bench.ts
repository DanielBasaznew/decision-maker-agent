import { mockSandbox, mockTools, through } from "../../demo/agents/mock-tools.ts";
import { MockOwner } from "../../demo/agents/mock-owner.ts";
import { businessKey, type Occasion } from "../../src/actions/identity.ts";
import { OpenAiTransport } from "../../src/model/http.ts";
import { assembleOperator, type Operator, type OperatorParts } from "../../src/operator.ts";
import type { OpenRequest } from "../../src/owner/desk.ts";
import type { Act } from "../../src/policy/conditions.ts";
import type { ExternalService } from "../../src/actions/service.ts";
import { Memory } from "../../src/memory/memory.ts";
import { orderFor } from "../../src/policy/order.ts";
import { evaluate, type PolicyDecision } from "../../src/policy/decision.ts";
import type { RegistryData } from "../../src/registry/schema.ts";
import { actionId } from "../../src/store/actions.ts";
import { AgentBench } from "./agent-bench.ts";
import { KEY, registryWith } from "./mock-provider.ts";
import { silent } from "./state.ts";

export const HARNESS = "delivery-harness";
export const TEAM = "larch-labs";
const TOOL = { message: ["outreach", "send_message"], pilot_order: ["pilot", "submit_pilot_order"], approval_request: ["lead", "ask_owner"], internal: ["conversation", "save_memory"] } as const;

/** The agents of AgentBench under the real operator: policy gate, approvals, kill switch and owner desk. */
export class PolicyBench extends AgentBench {
  readonly owner = new MockOwner(this.scenario.registry.owner.id, () => this.store.wall());
  #acts = 0;

  /** A new operator on the same database, as after a restart. */
  operator(options: Partial<OperatorParts> = {}): Operator {
    const { store } = this;
    this.dropHistory();
    return assembleOperator({
      store, registry: () => this.scenario.registry, tools: mockTools(this.service), sandbox: mockSandbox(this.service, this.scenario.registry), transport: new OpenAiTransport(this.provider.url, KEY), ownerKey: this.owner.key, log: silent,
      gateway: { sleep: async (ms) => { this.scenario.ahead += ms; }, timeoutMs: 5_000, maxAttempts: 2 }, sendTimeoutMs: 500, schedule: this.scheduled, ...options, worker: { leaseMs: 60_000, retryBaseMs: 1, stopCheckMs: 20, ...options.worker },
    });
  }

  /** The mock service as the delivery channel of the first product. */
  get channel(): ExternalService { return through(this.service, this.scenario.registry.product(HARNESS).delivery_channel); }

  /** True for tests that are about reminders. Elsewhere time passes for other reasons. */
  reminders = false;

  /** True for tests that are about the scheduler. Its planning would get in the way of the others. */
  scheduled = false;

  dropHistory(): void {
    if (!this.reminders) this.store.db.run("UPDATE jobs SET state = 'done' WHERE state = 'pending' AND run_id IN (SELECT run_id FROM runs WHERE workflow = 'follow_up')");
    this.store.db.run("UPDATE jobs SET state = 'done' WHERE state = 'pending' AND run_id IN (SELECT run_id FROM runs WHERE workflow = 'test')");
  }

  /** The seeded order of this prospect takes the only place. Most tests are not about that. */
  freePlaces(): void {
    this.store.db.run("INSERT OR IGNORE INTO closed_pilots (action_id, reason, closed_by, command_id, at) SELECT action_id, 'test', 'test', 'test', '' FROM action_ledger WHERE kind = 'pilot_order' AND state = 'succeeded'");
  }

  /** The owner's records change, as if a new version had been released. */
  change(change: (data: RegistryData) => void): void {
    this.scenario.registry = registryWith(change);
  }

  /** An act as the runtime would build it, in a run of its own. */
  act(kind: Exclude<Act["kind"], "market">, payload: unknown, change: { agent?: string; tool?: string; occasion?: Occasion; prospect?: string | null; product?: string | null; service?: string } = {}): Act {
    const { agent = TOOL[kind][0], tool = TOOL[kind][1], prospect = kind === "approval_request" ? null : TEAM, product = null, service = kind === "pilot_order" ? this.scenario.registry.product(HARNESS).delivery_channel : this.service.name } = change;
    const eventId = `act-${++this.#acts}`;
    const { runId } = this.store.queue.accept({ source: "runtime", eventId, kind: "t", payload: {} }, { workflow: "test", maxAttempts: 1 });
    this.store.agentRuns.start(runId, agent, prospect);
    const occasion = change.occasion ?? { source: "runtime", eventId };
    const id = kind === "internal" ? null : actionId(kind, prospect ?? "owner", businessKey(this.store.db, tool, occasion));
    return { id, kind, runId, scope: prospect, service: kind === "internal" ? null : service, payload, basis: { agent, tool, occasion, product, evidence: [] } };
  }

  message(text: string, change: Parameters<PolicyBench["act"]>[2] & { person?: string | null } = {}): Act {
    const { person = "ada", ...rest } = change;
    return this.act("message", { person, text }, rest);
  }

  /** The order that carries out the agreement on record. */
  order(change: Record<string, unknown> = {}, rest: Parameters<PolicyBench["act"]>[2] = {}): Act {
    const prospect = rest?.prospect ?? TEAM;
    const made = orderFor(new Memory(this.store, this.scenario.registry), prospect, HARNESS);
    // Where there is no order, the test is about one that somebody made up.
    const { version, pricing: { currency, pilot } } = this.scenario.registry.product(HARNESS);
    const order = "order" in made ? made.order : { customer: prospect, product: HARNESS, version, price: { currency, amount: pilot.amount }, work: made.agreement?.specification.value.scope ?? "x", agreed_on: made.agreement?.specification.value.agreed_on ?? "2027-01-04", requirements: [] };
    return this.act("pilot_order", { ...order, ...change }, { occasion: { ...made.agreement!.event, product: HARNESS }, ...rest });
  }

  judge(act: Act): PolicyDecision {
    return this.store.db.tx(() => evaluate(this.store, this.scenario.registry, act, new Set(mockSandbox(this.service, this.scenario.registry))));
  }

  /** The rules that keep the act from happening now, with what they lead to. */
  verdict(act: Act): string[] {
    return [...new Set(this.judge(act).findings.map(({ rule, outcome }) => `${rule} ${outcome}`))].sort();
  }

  /** The one question the owner has to answer. */
  question(operator: Operator): OpenRequest {
    const [request, ...others] = operator.desk.requests();
    if (!request || others.length > 0) throw new Error(`expected one request, found ${others.length + (request ? 1 : 0)}`);
    return request;
  }

  ledger(): { state: string; attempts: number; action_id: string }[] {
    return this.store.db.all("SELECT state, attempts, action_id FROM action_ledger WHERE run_id IN (SELECT run_id FROM agent_runs) ORDER BY rowid");
  }
}
