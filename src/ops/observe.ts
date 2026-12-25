import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { dayIn } from "../model/ledger.ts";
import type { Registry } from "../registry/load.ts";
import { shapeOf } from "../relay/items.ts";
import type { Store } from "../store/store.ts";
import type { WorldTool } from "../world/catalogue.ts";
import { CALLS, evidenceDir } from "./evidence.ts";

/** Tokens and requests against each limit, and what the provider did. day: a simulated day, by default the newest one with a request. */
export function usage(store: Store, registry: Registry, day?: string) {
  const { db, wall, modelCalls } = store;
  const { provider, limits, models } = registry.models;
  const { model: owner } = registry.owner.limits;
  const simulatedDay = day ?? db.get<{ day: string | null }>("SELECT MAX(simulated_day) AS day FROM model_calls WHERE archived = 0")?.day ?? store.clock().toISOString().slice(0, 10);
  const of = (id: string) => modelCalls.used(simulatedDay, registry.owner.goal.cycle_weeks * 7, id);
  const total = of("");
  const quotaDay = dayIn(wall().getTime(), limits.time_zone);
  const since = new Date(wall().getTime() - 60_000).toISOString();
  const requests = db.get<{ sent: number; failed: number }>("SELECT COUNT(*) AS sent, COALESCE(SUM(state <> 'ok'), 0) AS failed FROM model_calls WHERE provider = ? AND provider_day = ?", provider.id, quotaDay)!;
  return {
    simulated_day: simulatedDay,
    tokens: {
      shared: { used: total.dayTokens, limit: owner.tokens_per_day }, cycle: { used: total.cycleTokens, limit: owner.tokens_per_cycle },
      agents: Object.fromEntries(registry.agents.map(({ id, budget }) => [id, { used: of(id).agentTokens, limit: budget.tokens_per_day }])),
    },
    provider: {
      // Counted here only. Another program that uses the same project is not seen.
      quota_day: `${quotaDay} (${limits.time_zone})`, requests_today: { sent: requests.sent, without_an_answer: requests.failed },
    },
    // The provider counts each model for itself.
    models: models.map(({ id, limits: own }) => {
      const limit = { ...limits, ...own };
      const { today } = db.get<{ today: number }>("SELECT COUNT(*) AS today FROM model_calls WHERE provider = ? AND model = ? AND provider_day = ?", provider.id, id, quotaDay)!;
      const minute = db.get<{ requests: number; input: number }>("SELECT COUNT(*) AS requests, COALESCE(SUM(COALESCE(input_tokens, reserved_input)), 0) AS input FROM model_calls WHERE model = ? AND started_at > ?", id, since)!;
      const breaker = modelCalls.breaker.all().find(({ model }) => model === id);
      return { model: id, today: `${today} of ${limit.requests_per_day} requests`, last_minute: `${minute.requests} of ${limit.requests_per_minute} requests, ${minute.input} of ${limit.input_tokens_per_minute} input tokens`, paused_since: breaker?.opened_at ?? null, next_try: breaker?.retry_at ?? null, blocked_until: db.get<{ until: string }>("SELECT MAX(until) AS until FROM model_blocks WHERE model = ? AND until > ?", id, wall().toISOString())?.until ?? null };
    }),
    last_failures: db.all("SELECT started_at AS at, agent_id AS agent, http_status, error FROM model_calls WHERE state IN ('failed', 'unknown') ORDER BY id DESC LIMIT 5"),
    paid_usd: total.cycleUsd,
  };
}

/** What Sim Hours has sent, by kind, with the form of what nothing here can read yet, and the tools that its world has offered. */
export function events(store: Store, stateDir: string) {
  const { db, sessions } = store;
  const kinds = db.all<{ kind: string; n: number; first: string; last: string }>("SELECT kind, COUNT(*) AS n, MIN(received_at) AS first, MAX(received_at) AS last FROM inbound_events WHERE source = 'simhours' GROUP BY kind ORDER BY kind");
  const session = sessions.current();
  const file = session && join(evidenceDir(stateDir, session.run_id), "world-tools.json");
  const calls = session && join(evidenceDir(stateDir, session.run_id), CALLS);
  return {
    kinds: kinds.map(({ kind, ...row }) => {
      const waiting = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM runs WHERE waiting_for = ?", `reader:${kind}`)!.n;
      const queued = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM runs r JOIN inbound_events e ON e.id = r.event WHERE e.source = 'simhours' AND e.kind = ? AND r.state = 'queued'", kind)!.n;
      const forms = new Map(db.all<{ p: string }>("SELECT payload_json AS p FROM inbound_events WHERE source = 'simhours' AND kind = ? ORDER BY id LIMIT 200", kind).map(({ p }) => { const form = shapeOf((JSON.parse(p) as { payload: unknown }).payload, 5); return [JSON.stringify(form), form]; }));
      return { kind, ...row, cannot_be_read: waiting, not_looked_at_yet: queued, forms: [...forms.values()] };
    }),
    ...(calls && existsSync(calls) ? { every_call: calls } : {}),
    world_tools: file && existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { tools: WorldTool[] }).tools.map(({ name, input_schema }) => ({ name, input: Object.keys((input_schema as { properties?: object }).properties ?? {}) })) : "none recorded",
  };
}

/** The newest steps of the agents, oldest first, in one line each. No words of a prospect or a model stand in them. */
export function activity(store: Store, count = 20): string[] {
  return store.db.all<{ at: string; business_at: string; run: string; agent: string | null; prospect: string | null; kind: string; detail: string }>(
    "SELECT s.at, s.business_at, s.run_id AS run, a.agent_id AS agent, a.prospect_id AS prospect, s.kind, s.detail_json AS detail FROM trace_steps s LEFT JOIN agent_runs a USING (run_id) ORDER BY s.id DESC LIMIT ?", count).reverse()
    .map(({ at, business_at, run, agent, prospect, kind, detail }) => {
      const { tool, status, reason, turn, action } = JSON.parse(detail) as Record<string, unknown>;
      return [at.slice(11, 19), `(day ${business_at.slice(0, 10)})`, agent ?? "-", prospect ?? "-", kind, tool ?? (turn !== undefined ? `turn ${String(turn)}` : ""), status ?? "", action ?? "", reason ? `: ${String(reason).slice(0, 160)}` : "", run].filter((part) => part !== "").join(" ");
    });
}

/** Runs and jobs that are not finished. */
export function jobs(store: Store) {
  return store.db.all("SELECT r.run_id AS run, r.state, r.workflow AS what, a.agent_id AS agent, r.prospect_id AS prospect, r.waiting_for, j.attempts, j.run_after AS not_before, j.due_at AS due_in_business_time, r.last_error AS last_error FROM runs r JOIN jobs j ON j.id = (SELECT MAX(id) FROM jobs WHERE run_id = r.run_id) LEFT JOIN agent_runs a ON a.run_id = r.run_id WHERE r.state NOT IN ('succeeded', 'cancelled') ORDER BY r.rowid");
}
