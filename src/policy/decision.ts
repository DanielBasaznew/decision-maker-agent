import { businessKey } from "../actions/identity.ts";
import { PermanentError } from "../errors.ts";
import { internalReference } from "../messages/wording.ts";
import type { Registry } from "../registry/load.ts";
import type { Rule, Tier } from "../registry/schema.ts";
import { actionId } from "../store/actions.ts";
import type { Store } from "../store/store.ts";
import { errorMessage } from "../util.ts";
import { CONDITIONS, Facts, FORMS, openPilots, untruePhrases, type Act, type Authority } from "./conditions.ts";

/**
 * deny       it may never happen like this, whoever approves it
 * hold       it waits until the condition ends, and the owner is told
 * approval   it waits for the owner's answer to exactly this proposal
 */
export type PolicyOutcome = "deny" | "hold" | "approval" | "allow";

/** One reason. It holds references and words of ours, never what a prospect or a model wrote. */
export interface Finding {
  /** RULE-…, or "runtime" for a fixed check, or "agent:<id>" for the tier in the agent's record. */
  rule: string;
  condition: string;
  outcome: PolicyOutcome;
  explanation: string;
  evidence: string[];
}

export interface PolicyDecision {
  outcome: PolicyOutcome;
  findings: Finding[];
  /** Every rule that was looked at, also those that found nothing. */
  checked: string[];
  /** The records the decision rests on. */
  versions: Record<string, string>;
  /** What the owner's approval has to allow. */
  authority: Authority[];
  /** The owner is told that it happened. */
  notify: boolean;
}

const ORDER: PolicyOutcome[] = ["deny", "hold", "approval", "allow"];
/** Which kind of tool may cause which kind of act. */
const KIND_OF_TOOL = { internal: "internal", owner_contact: "approval_request", prospect_contact: "message", pilot_order: "pilot_order" } as const;

/**
 * Stops the program when the registry asks for something that this code cannot enforce: an unknown condition, or one that
 * cannot judge the kind of act a rule applies it to. Otherwise the rule would look active and do nothing.
 */
export function checkPolicy(registry: Registry): void {
  for (const rule of registry.rules) {
    for (const { when } of rule.effects) {
      const condition = Object.hasOwn(CONDITIONS, when) ? CONDITIONS[when] : undefined;
      if (!condition) throw new PermanentError(`${rule.id} uses ${when}, which this program cannot recognise`);
      const kinds = rule.applies_to.flatMap((kind) => (kind === "every_action" ? Object.values(KIND_OF_TOOL) : [KIND_OF_TOOL[kind]]));
      const unread = kinds.find((kind) => !condition.reads.includes(kind));
      if (unread) throw new PermanentError(`${rule.id} applies ${when} to ${unread}, which it cannot judge`);
    }
  }
}

/** Applies every rule to one act. It reads our records and changes nothing. No model takes part. */
export function evaluate(store: Store, registry: Registry, act: Act, sandbox: ReadonlySet<string>): PolicyDecision {
  const versions: Record<string, string> = { rules: registry.versions["rules"]!, owner: registry.versions["owner"]! };
  const stop = (explanation: string): PolicyDecision => ({
    outcome: "deny", findings: [{ rule: "runtime", condition: "invalid_act", outcome: "deny", explanation, evidence: [] }], checked: ["runtime"], versions, authority: [], notify: false,
  });
  const wrong = problemWith(store, registry, act);
  if (wrong !== undefined) return stop(wrong);

  const agent = registry.agent(act.basis.agent);
  const facts = new Facts(store, registry, act, agent, sandbox);
  const untrue = act.kind === "message" ? untruePhrases(facts) : undefined;
  if (untrue !== undefined) return stop(untrue);
  for (const product of facts.products) versions[`product:${product}`] = registry.product(product).version;
  const findings: Finding[] = [];
  const authority = new Set<Authority>();
  const checked: string[] = ["runtime"];
  let notify = false;
  const add = (rule: string, condition: string, tier: Tier, held: boolean, needs: Authority, explanation: string, evidence: string[]) => {
    if (tier === "act") return;
    if (tier === "act_and_notify") { notify = true; return; }
    if (tier === "await_approval") {
      const may = registry.owner.approves.includes(needs);
      if (may) authority.add(needs);
      findings.push({ rule, condition, outcome: may ? "approval" : "deny", explanation: may ? explanation : `${explanation}; the owner's record gives nobody the authority for ${needs}`, evidence });
    } else findings.push({ rule, condition, outcome: held ? "hold" : "deny", explanation, evidence });
  };

  const { tier } = agent.tools.find(({ tool }) => tool === act.basis.tool)!;
  add(`agent:${agent.id}`, "tool_tier", tier, false, act.kind === "pilot_order" ? "pilot_order" : "rule_exception", `${act.basis.tool} needs the owner's approval in this agent's record`, [`agent:${agent.id} ${agent.version}`]);
  for (const rule of registry.rules.filter((candidate) => applies(candidate, facts))) {
    checked.push(rule.id);
    for (const effect of rule.effects) {
      const { check, authority: needs } = CONDITIONS[effect.when]!;
      for (const { explanation, evidence } of check(facts)) add(rule.id, effect.when, effect.tier, effect.then === "hold_and_notify_owner", needs, explanation, evidence);
    }
  }
  const outcome = ORDER.find((candidate) => findings.some((finding) => finding.outcome === candidate)) ?? "allow";
  return { outcome, findings, checked, versions, authority: [...authority].sort(), notify: notify || outcome === "hold" };
}

function applies(rule: Rule, { act, agent, products }: Facts): boolean {
  const [scope, target] = rule.scope.split(":");
  if (scope === "product" && !products.includes(target!)) return false;
  if (scope === "agent" && agent.id !== target) return false;
  return rule.applies_to.some((kind) => kind === "every_action" || KIND_OF_TOOL[kind] === act.kind);
}

/**
 * Fixed checks that no registry entry can switch off: is this act what it says it is? They compare it with the run, the
 * event and the registry, so a changed or invented record is refused even when every rule would let it pass.
 */
function problemWith(store: Store, registry: Registry, { id, kind, runId, scope, service, payload, basis }: Act): string | undefined {
  const agent = registry.agents.find((candidate) => candidate.id === basis.agent);
  if (agent?.status !== "active") return `there is no active agent ${basis.agent}`;
  const tool = registry.catalog.tools.find((candidate) => candidate.id === basis.tool);
  if (!tool || !agent.tools.some((entry) => entry.tool === tool.id)) return `${agent.id} has no tool ${basis.tool}`;
  if (KIND_OF_TOOL[tool.kind] !== kind) return `${tool.id} cannot cause a ${kind}`;
  const run = store.agentRuns.get(runId);
  if (run?.agent_id !== agent.id || (kind === "internal" || kind === "approval_request" ? run.prospect_id ?? "owner" : run.prospect_id) !== (scope ?? "owner")) return "the act does not belong to the agent and the prospect of its run";
  if (basis.product !== null && !registry.products.some((product) => product.id === basis.product)) return "the task names an unknown product";
  if (kind === "internal") return undefined;

  let expected: string;
  try {
    expected = actionId(kind, scope ?? "owner", businessKey(store.db, basis.tool, basis.occasion));
  } catch (error) {
    return errorMessage(error);
  }
  if (id !== expected) return "the identity of the act does not match its tool and occasion";
  const { source, eventId } = basis.occasion;
  if (!store.db.get(
    `SELECT 1 FROM inbound_events e WHERE source = ? AND event_id = ? AND (EXISTS (SELECT 1 FROM runs WHERE run_id = ? AND event = e.id)
       OR CASE WHEN json_valid(payload_json) THEN payload_json ->> '$.prospect' = ? END)`, source, eventId, runId, scope)) return "the event it answers belongs to somebody else";
  const form = FORMS[kind].safeParse(payload);
  if (!form.success) return `the content of a ${kind} is not in its fixed form`;

  if (kind === "message") {
    const { person, text } = FORMS.message.parse(payload);
    if (person !== null && !isKnown(store, scope!, person)) return "the recipient is not on record for this prospect";
    if (internalReference(text)) return "the text shows an internal name of our records";
  }
  if (kind === "pilot_order") {
    const order = FORMS.pilot_order.parse(payload);
    const product = registry.products.find((candidate) => candidate.id === order.product);
    if (product?.status !== "live") return `${order.product} is not on sale`;
    const states = (version: string, { currency, pilot }: typeof product.pricing) => order.version === version && order.price.currency === currency && order.price.amount === pilot.amount;
    if (!states(product.version, product.pricing) && !store.offers.communicated(scope!, product.id).some((offer) => states(offer.version, offer.pricing))) {
      return `the order states neither the current version and price of ${product.id} nor those of an offer that this customer has received`;
    }
    if (service !== product.delivery_channel) return `${product.id} is delivered through ${product.delivery_channel}, and the order names ${service}`;
    // Another acceptance, however it came about, is no second pilot while the first one is open.
    const other = openPilots(store, product.id, id, scope).find((action) => store.actions.get(action)!.basis_json !== null);
    if (other) return `this customer has an open pilot of ${product.id} already (action ${other}); the owner closes it before another one`;
  }
  return undefined;
}

function isKnown(store: Store, prospect: string, person: string): boolean {
  return store.db.get(
    `SELECT 1 FROM memory_entries WHERE prospect_id = ?1 AND person_id = ?2 UNION ALL
     SELECT 1 FROM inbound_events WHERE CASE WHEN json_valid(payload_json) THEN payload_json ->> '$.prospect' = ?1 AND payload_json ->> '$.person' = ?2 END LIMIT 1`, prospect, person) !== undefined;
}
