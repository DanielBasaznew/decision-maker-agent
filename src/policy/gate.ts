import { NotAuthorizedError, TimedWaitError, WaitError } from "../errors.ts";
import type { ProposedCall, ToolGate, Verdict } from "../executor/gate.ts";
import type { Registry } from "../registry/load.ts";
import { withoutName } from "../schedule/corrections.ts";
import { actionId, type ActBasis, type ActionRow } from "../store/actions.ts";
import { approvalKey, proposalHash, type ApprovalRow, type Proposal } from "../store/approvals.ts";
import type { RunState } from "../store/queue.ts";
import type { Store } from "../store/store.ts";
import { newWording, openPilots, overBudget, Facts, type Act } from "./conditions.ts";
import { checkPolicy, evaluate, type PolicyDecision } from "./decision.ts";
import { judgeMarket, judgeSessionTool } from "./market.ts";
import { wordingHash } from "./text.ts";

export const capacityKey = (product: string): string => `capacity:${product}`;
const LIVE: RunState[] = ["queued", "running", "waiting"];

/** What a trace keeps of a decision. */
const inTrace = ({ outcome, findings, checked, versions, notify }: PolicyDecision) => ({ outcome, findings, checked, versions, notify });
const reasons = ({ outcome, findings }: PolicyDecision) => findings.filter((finding) => finding.outcome === outcome).map(({ rule, explanation }) => `${rule}: ${explanation}`).join("; ");

/**
 * The one place that decides what an agent may do. It is asked twice: decide() before a tool runs, where the run can still
 * wait for the owner, and authorize() in the transaction that starts a send. Both apply every rule again to the newest
 * records, so neither an old yes nor another path to the ledger is enough. Callers provide the transaction.
 */
export class PolicyGate implements ToolGate {
  #store: Store;
  #registry: () => Registry;
  #sandbox: ReadonlySet<string>;

  /** registry: read again for each decision. sandbox: the services that reach nobody outside. */
  constructor({ store, registry, sandbox }: { store: Store; registry: () => Registry; sandbox: readonly string[] }) {
    checkPolicy(registry());
    this.#store = store;
    this.#registry = registry;
    this.#sandbox = new Set(sandbox);
  }

  decide(call: ProposedCall): Verdict {
    const registry = this.#current(call.registry.versions);
    const { runId, agent, prospect, tool, product, act } = call;
    // A use in the market of a session is judged by the records of that market, and each act that it leads to is judged again in authorize().
    if (tool.session_market) {
      const { decision, waits } = judgeSessionTool(this.#store, registry, call);
      const policy = inTrace(decision);
      if (decision.outcome === "deny") return { verdict: "refuse", reason: reasons(decision), policy };
      return waits ? { verdict: "wait", ...waits, policy } : { verdict: "allow", policy };
    }
    const basis: ActBasis = act?.basis ?? { agent: agent.id, tool: tool.id, occasion: { source: "", eventId: "" }, product, evidence: [] };
    const proposed: Act = act
      ? { id: actionId(act.kind, act.scope, act.key), kind: act.kind, runId, scope: act.scope === "owner" ? null : act.scope, service: act.service, payload: act.payload, basis }
      : { id: null, kind: "internal", runId, scope: prospect, service: null, payload: call.input, basis };
    const decision = evaluate(this.#store, registry, proposed, this.#sandbox);
    const policy = inTrace(decision);
    const refuse = (reason: string): Verdict => ({ verdict: "refuse", reason, policy });
    if (decision.outcome === "deny") return refuse(reasons(decision));
    if (decision.outcome === "hold") {
      const { product: wanted } = basis.occasion;
      return { verdict: "wait", waitFor: capacityKey(wanted!), reason: reasons(decision), policy, stillWaiting: () => !this.#hasPlace(wanted!, proposed.id) };
    }
    if (proposed.id === null) return decision.outcome === "allow" ? { verdict: "allow", policy } : refuse(`${tool.id} would need an approval, and only acts that reach somebody can get one`);
    return this.#answer(proposed, decision, registry, refuse, policy);
  }

  /**
   * For ActionRunner, in the transaction that marks the act as being sent. Throws unless it may be sent now. An approval is used
   * up here, so the use and the send are one step.
   */
  readonly authorize = (row: ActionRow): void => {
    const again = (why: string) => new TimedWaitError("policy", why, this.#store.wall());
    const repeat = row.state === "uncertain";
    let registry: Registry;
    try {
      registry = this.#current(JSON.parse(row.registry_versions_json) as Record<string, string>);
    } catch (error) {
      // A repeat keeps the content that was sent, so it is judged as it is.
      if (!repeat || !(error instanceof TimedWaitError)) throw error;
      registry = this.#registry();
    }
    const basis = JSON.parse(row.basis_json ?? "null") as ActBasis | null;
    if (!basis) throw new NotAuthorizedError("nobody is on record as having proposed this act");
    if (row.kind === "market") {
      const judged = judgeMarket(this.#store, registry, row);
      if (judged.outcome !== "allow") {
        // Only the limit of tokens of this simulated day stands against it. The customer's case is not over for that: it goes on with the next day.
        const day = judged.findings.every(({ condition }) => condition === "budget_exceeded") ? this.#dayUsedUp(registry, basis.agent) : null;
        throw day === null ? new NotAuthorizedError(reasons(judged)) : new WaitError(`budget:${day}`, reasons(judged), () => this.#dayUsedUp(registry, basis.agent) === day);
      }
      this.#store.agentRuns.addStep(row.run_id, "authorized", { action: row.action_id, tool: basis.tool, approval: null, policy: inTrace(judged), notify: judged.notify });
      return;
    }
    const act: Act = { id: row.action_id, kind: row.kind, runId: row.run_id, scope: row.scope === "owner" ? null : row.scope, service: row.service, payload: JSON.parse(row.payload_json), basis };
    const decision = evaluate(this.#store, registry, act, this.#sandbox);
    if (decision.outcome === "deny") throw new NotAuthorizedError(reasons(decision));
    const { approvals, agentRuns, offers } = this.#store;
    let approval: ApprovalRow | undefined;
    if (decision.outcome !== "allow") {
      approval = decision.outcome === "approval" ? approvals.latest(row.action_id, proposalHash(this.#proposal(act, decision))) : undefined;
      // Usually decide() has seen to this. If it changed since, the run starts again and waits in the proper way.
      if (!approval || !approvals.use(approval.approval_id)) throw repeat ? new NotAuthorizedError(reasons(decision)) : again(`not allowed any more: ${reasons(decision)}`);
    }
    if (act.kind === "message" && !repeat) {
      const { reading } = new Facts(this.#store, registry, act, registry.agent(basis.agent), this.#sandbox);
      const stated = registry.products.filter(({ id }) => reading.prices.includes(`PRICE-${id}-pilot`));
      offers.record(row.action_id, act.scope!, stated, registry.owner.limits.offer_valid_days);
    }
    agentRuns.addStep(row.run_id, "authorized", { action: row.action_id, tool: basis.tool, approval: approval?.approval_id ?? null, policy: inTrace(decision), notify: decision.notify });
  };

  /** The simulated day whose limit of tokens is used up. null: there is room, or a new day does not help. */
  #dayUsedUp(registry: Registry, agent: string): string | null {
    const over = overBudget(this.#store, registry, registry.agent(agent), this.#store.clock());
    return over.every(({ day }) => day !== null) ? over[0]?.day ?? null : null;
  }

  /**
   * Closes requests whose time is over or whose records have changed, and wakes what waited for them or for a place that is
   * free now. It looks at the database only, so it does not matter which process noticed or missed a change.
   */
  refresh(): void {
    const { db, approvals, queue } = this.#store;
    const registry = this.#registry();
    db.tx(() => {
      for (const row of approvals.inState("pending", "approved")) {
        const versions = (JSON.parse(row.proposal_json ?? "null") as Proposal | null)?.versions ?? {};
        const changed = Object.keys(versions).filter((name) => registry.versions[name] !== versions[name]);
        if (approvals.isExpired(row)) approvals.close(row.approval_id, "expired", "no answer or no use in time");
        else if (changed.length > 0) approvals.close(row.approval_id, "superseded", `changed since: ${changed.join(", ")}`);
        else continue;
        queue.resume(approvalKey(row.approval_id));
      }
      for (const { id } of registry.products) if (this.#hasPlace(id, null)) queue.resume(capacityKey(id));
    });
  }

  #answer(act: Act, decision: PolicyDecision, registry: Registry, refuse: (reason: string) => Verdict, policy: Record<string, unknown>): Verdict {
    const { approvals, queue } = this.#store;
    const proposal = this.#proposal(act, decision);
    const hash = proposalHash(proposal);
    const wait = (row: ApprovalRow): Verdict => ({
      verdict: "wait", waitFor: approvalKey(row.approval_id), reason: `waits for the owner's approval ${row.approval_id}. ${reasons(decision)}`, policy,
      stillWaiting: () => { const now = approvals.get(row.approval_id)!; return now.state === "pending" && !approvals.isExpired(now); },
    });
    const open = approvals.openFor(act.id!);
    if (open && open.proposal_sha256 !== hash) {
      // Two runs with different content for one act: the owner answers the first, and the other cannot push it aside.
      if (open.run_id !== act.runId && LIVE.includes(queue.run(open.run_id)!.state)) return refuse("another run has already asked the owner about this act, with other content");
      // One turn with two contents for one act. Without this, each would push the other aside for ever.
      const asked = JSON.parse(open.proposal_json ?? "null") as Proposal | null;
      if (open.run_id === act.runId && open.state === "pending" && !approvals.isExpired(open) && asked && Object.entries(asked.versions).every(([name, version]) => registry.versions[name] === version)) return refuse("the owner is already asked about other content for this act, and there is only one for each task");
      approvals.close(open.approval_id, "superseded", "the proposal or the records behind it have changed");
    } else if (open && approvals.isExpired(open)) approvals.close(open.approval_id, "expired", "no answer or no use in time");
    if (decision.outcome === "allow") return { verdict: "allow", policy };

    const last = approvals.latest(act.id!, hash);
    if (last?.state === "pending") return wait(last);
    // used: it was sent with this approval, and certainly not applied.
    if ((last?.state === "approved" || last?.state === "used") && !approvals.isExpired(last)) return { verdict: "allow", policy };
    if (last?.state === "rejected") return refuse(`the owner has rejected exactly this proposal. Their reason: ${withoutName(last.note ?? "none given", { registry })}`);
    if (last?.state === "expired" && last.decided_at === null && last.run_id === act.runId) return refuse("the owner has not answered in time");
    const wording = act.kind === "message" ? newWording(new Facts(this.#store, registry, act, registry.agent(act.basis.agent), this.#sandbox)) : [];
    return wait(approvals.request({
      runId: act.runId, prospect: act.scope, proposal, reasons: decision.findings, wording: wording.length > 0 ? wordingHash(wording) : null, validHours: registry.owner.limits.approval_valid_hours,
    }));
  }

  #proposal({ id, kind, scope, service, payload, basis }: Act, { versions, authority }: PolicyDecision): Proposal {
    const { agent, tool, occasion: { source, eventId } } = basis;
    return { action: id!, kind, scope: scope ?? "owner", service: service!, payload, agent, tool, occasion: `${source}/${eventId}`, versions, authority };
  }

  #hasPlace(product: string, except: string | null): boolean {
    return openPilots(this.#store, product, except).length < this.#registry().product(product).capacity.concurrent_pilots;
  }

  /** The newest records. If the proposal was made with others, the run starts again with these. */
  #current(versions: Readonly<Record<string, string>>): Registry {
    const registry = this.#registry();
    const changed = [...new Set([...Object.keys(registry.versions), ...Object.keys(versions)])].filter((name) => registry.versions[name] !== versions[name]);
    if (changed.length > 0) throw new TimedWaitError("registry", `the owner's records have changed: ${changed.join(", ")}`, this.#store.wall());
    return registry;
  }
}
