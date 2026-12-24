// Adapted from Week 2 verified-delivery-harness, src/model/ledger.ts and ratelimit.ts @ 4d20e97.
// Changed here: agent, run and simulated day replace order and stage. The provider's rate limits are counted from the same
// rows as tokens and money, so one transaction checks everything and there is no second database to keep in step.
import type { KillSwitch } from "../safety/kill-switch.ts";
import type { Db } from "../store/db.ts";
import type { Clock } from "../util.ts";
import { Breaker, type Health } from "./breaker.ts";
import { ModelBudgetError, ModelInvalidRequestError, ModelPausedError, ModelRateLimitError } from "./errors.ts";
import type { Usage } from "./types.ts";

const MINUTE = 60_000;

export interface CallSpec {
  requestId: string;
  attempt: number;
  agentId: string;
  runId: string | null;
  simulatedDay: string;
  purpose: string;
  provider: string;
  model: string;
  modelsVersion: string;
  /** The most this attempt is expected to use. Counted until the real usage is known. */
  reservedInput: number;
  reservedOutput: number;
  billing: "free_tier" | "subscription" | "paid";
  costBoundUsd: number | null;
  pricingSource: string;
}

export interface CallLimits {
  agent: { tokensPerDay: number; usdPerDay: number };
  owner: { tokensPerDay: number; tokensPerCycle: number; cycleDays: number; usdPerDay: number; usdPerCycle: number };
  provider: { timeZone: string; requestsPerMinute: number; inputTokensPerMinute: number; requestsPerDay: number };
  /** All attempts this database may ever record. Used by the connection check. */
  totalRequests?: number;
}

export interface CallOutcome {
  state: "ok" | "unknown" | "failed";
  usage: Usage | null;
  costUsd: number | null;
  listPriceUsd: number | null;
  reportedModel?: string | null;
  httpStatus: number | null;
  error?: string;
  /** What this attempt says about the model, for the circuit breaker. */
  health: Health;
}

export interface ModelCallRow {
  id: number; request_id: string; attempt: number; agent_id: string; run_id: string | null; simulated_day: string; purpose: string;
  provider: string; model: string; reported_model: string | null; models_version: string; state: "open" | "ok" | "unknown" | "failed";
  reserved_input: number; reserved_output: number; input_tokens: number | null; cached_input_tokens: number | null; output_tokens: number | null; total_tokens: number | null;
  billing: CallSpec["billing"]; cost_bound_usd: number | null; cost_usd: number | null; list_price_usd: number | null; pricing_source: string;
  http_status: number | null; error: string | null; provider_day: string; started_at: string; finished_at: string | null; duration_ms: number | null;
}

/** Measured figures and reservations are never added together here. */
export interface CallTotals {
  requests: number;
  /** Requests that may have used tokens the provider did not report. */
  usageUnknown: number;
  /** Reported by the provider. */
  tokens: number;
  /** Reserved for the requests in usageUnknown. An upper estimate, not a measurement. */
  reservedTokens: number;
  /** Billed cost of paid models at their configured price. */
  costUsd: number;
  reservedUsd: number;
  /** An estimate: what the reported tokens would cost at the provider's paid price. Nobody was charged this. */
  listPriceUsd: number;
}

const USED_TOKENS = "CASE WHEN state = 'failed' THEN 0 ELSE COALESCE(total_tokens, reserved_input + reserved_output) END";
const USED_USD = "CASE WHEN state = 'failed' THEN 0 ELSE COALESCE(cost_usd, cost_bound_usd, 0) END";

export class ModelCalls {
  #db: Db;
  #clock: Clock;
  #switch: KillSwitch;
  readonly breaker: Breaker;

  constructor(db: Db, clock: Clock, killSwitch: KillSwitch) {
    this.breaker = new Breaker(db, clock);
    this.#db = db;
    this.#clock = clock;
    this.#switch = killSwitch;
  }

  /**
   * Checks every limit and records the attempt, in one transaction, so parallel calls and processes cannot overshoot.
   * Returns the row, or how long to wait for the provider's limit for each minute. Throws when waiting cannot help.
   */
  reserve(call: CallSpec, limits: CallLimits): { id: number } | { waitMs: number; why: string } {
    return this.#db.tx(() => {
      this.#switch.assertRunning();
      this.#checkOwnerLimits(call, limits);
      const now = this.#clock();
      const wait = this.#checkProviderLimits(call, limits.provider, now.getTime());
      if (wait) return wait;
      const open = this.breaker.admit(call.provider, call.model);
      if (typeof open === "object") throw new ModelPausedError(call.model, open.until);
      const { lastInsertRowid } = this.#db.run(
        `INSERT INTO model_calls (request_id, attempt, agent_id, run_id, simulated_day, purpose, provider, model, models_version, state, reserved_input, reserved_output, billing, cost_bound_usd, pricing_source, provider_day, started_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?)`,
        call.requestId, call.attempt, call.agentId, call.runId, call.simulatedDay, call.purpose, call.provider, call.model, call.modelsVersion, call.reservedInput, call.reservedOutput,
        call.billing, call.costBoundUsd, call.pricingSource, dayIn(now.getTime(), limits.provider.timeZone), now.toISOString());
      if (open === "probe") this.breaker.probe(call.provider, call.model, lastInsertRowid);
      return { id: lastInsertRowid };
    });
  }

  /** Returns "opened" when this attempt paused the model, and "closed" when it ended a pause. */
  finish(id: number, { state, usage, costUsd, listPriceUsd, reportedModel, httpStatus, error, health }: CallOutcome): "opened" | "closed" | undefined {
    return this.#db.tx(() => {
      const now = this.#clock();
      const { changes } = this.#db.run(
        `UPDATE model_calls SET state = ?, input_tokens = ?, cached_input_tokens = ?, output_tokens = ?, total_tokens = ?, cost_usd = ?, list_price_usd = ?, reported_model = ?, http_status = ?, error = ?,
           finished_at = ?, duration_ms = ? - CAST(round((julianday(started_at) - 2440587.5) * 86400000) AS INTEGER) WHERE id = ? AND state = 'open'`,
        state, usage?.inputTokens ?? null, usage?.cachedInputTokens ?? null, usage?.outputTokens ?? null, usage?.totalTokens ?? null, costUsd, listPriceUsd, reportedModel ?? null, httpStatus, error ?? null,
        now.toISOString(), now.getTime(), id);
      if (changes !== 1) throw new Error(`model call ${id} is not open`);
      const { provider, model } = this.#db.get<{ provider: string; model: string }>("SELECT provider, model FROM model_calls WHERE id = ?", id)!;
      return this.breaker.note(provider, model, id, health);
    });
  }

  /** The provider said a limit is reached. Later attempts wait, also in other processes and after a restart. */
  block(provider: string, model: string, scope: "minute" | "day", until: Date): void {
    this.#db.run("INSERT INTO model_blocks VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET until = MAX(until, excluded.until)", provider, model, scope, until.toISOString());
  }

  totals(filter: { runId?: string; agentId?: string; simulatedDay?: string } = {}): CallTotals {
    const [runId, agentId, day] = [filter.runId ?? null, filter.agentId ?? null, filter.simulatedDay ?? null];
    return this.#db.get<CallTotals>(
      `SELECT COUNT(*) AS requests, COALESCE(SUM(unmeasured), 0) AS usageUnknown, COALESCE(SUM(total_tokens), 0) AS tokens, COALESCE(SUM(unmeasured * (reserved_input + reserved_output)), 0) AS reservedTokens,
         COALESCE(SUM(cost_usd), 0) AS costUsd, COALESCE(SUM(unmeasured * cost_bound_usd), 0) AS reservedUsd, COALESCE(SUM(list_price_usd), 0) AS listPriceUsd
       FROM (SELECT *, (state <> 'failed' AND total_tokens IS NULL) AS unmeasured FROM model_calls WHERE (?1 IS NULL OR run_id = ?1) AND (?2 IS NULL OR agent_id = ?2) AND (?3 IS NULL OR simulated_day = ?3))`,
      runId, agentId, day)!;
  }

  /** Tokens and billed US dollars that count against the limits: measured, or reserved where nothing was reported. */
  used(simulatedDay: string, cycleDays: number, agentId: string): { agentTokens: number; dayTokens: number; cycleTokens: number; dayUsd: number; cycleUsd: number } {
    return this.#db.get(
      `SELECT COALESCE(SUM(today * mine * tokens), 0) AS agentTokens, COALESCE(SUM(today * tokens), 0) AS dayTokens, COALESCE(SUM(tokens), 0) AS cycleTokens, COALESCE(SUM(today * usd), 0) AS dayUsd, COALESCE(SUM(usd), 0) AS cycleUsd
       FROM (SELECT simulated_day = ?1 AS today, agent_id = ?3 AS mine, ${USED_TOKENS} AS tokens, ${USED_USD} AS usd FROM model_calls WHERE archived = 0 AND simulated_day > date(?1, ?2) AND simulated_day <= ?1)`,
      simulatedDay, `-${cycleDays} days`, agentId)!;
  }

  list(requestId: string): ModelCallRow[] {
    return this.#db.all<ModelCallRow>("SELECT * FROM model_calls WHERE request_id = ? ORDER BY attempt", requestId);
  }

  #checkOwnerLimits(call: CallSpec, { agent, owner, totalRequests }: CallLimits): void {
    if (this.#db.get<{ day: string | null }>("SELECT date(?) AS day", call.simulatedDay)?.day !== call.simulatedDay) throw new ModelInvalidRequestError(`the simulated day must be a date such as 2026-12-23`);
    const used = (sql: string, ...params: string[]) => this.#db.get<{ requests: number; tokens: number; usd: number }>(
      `SELECT COUNT(*) AS requests, COALESCE(SUM(${USED_TOKENS}), 0) AS tokens, COALESCE(SUM(${USED_USD}), 0) AS usd FROM model_calls ${sql}`, ...params)!;
    const day = used("WHERE simulated_day = ?", call.simulatedDay);
    const cycle = used("WHERE simulated_day > date(?1, ?2) AND simulated_day <= ?1", call.simulatedDay, `-${owner.cycleDays} days`);
    const own = used("WHERE simulated_day = ? AND agent_id = ?", call.simulatedDay, call.agentId);
    const tokens = call.reservedInput + call.reservedOutput;
    const need = (limit: string, spent: number, more: number, allowed: number, day: string | null = null) => {
      if (spent + more > allowed + 1e-9) throw new ModelBudgetError(limit, `${spent} used or reserved, up to ${more} more needed, ${allowed} allowed`, more <= allowed ? day : null);
    };
    need(`tokens of ${call.agentId} for ${call.simulatedDay}`, own.tokens, tokens, agent.tokensPerDay, call.simulatedDay);
    need(`tokens of all agents for ${call.simulatedDay}`, day.tokens, tokens, owner.tokensPerDay, call.simulatedDay);
    need("tokens of the cycle", cycle.tokens, tokens, owner.tokensPerCycle);
    if (call.billing === "paid") {
      const usd = call.costBoundUsd ?? Infinity;
      need(`US dollars of ${call.agentId} for ${call.simulatedDay}`, own.usd, usd, agent.usdPerDay);
      need(`US dollars for ${call.simulatedDay}`, day.usd, usd, owner.usdPerDay);
      need("US dollars of the cycle", cycle.usd, usd, owner.usdPerCycle);
    }
    if (totalRequests !== undefined) need("requests in total", used("").requests, 1, totalRequests);
  }

  #checkProviderLimits({ provider, model, reservedInput }: CallSpec, limits: CallLimits["provider"], now: number): { waitMs: number; why: string } | undefined {
    const blocks = this.#db.all<{ scope: "minute" | "day"; until: string }>("SELECT scope, until FROM model_blocks WHERE provider = ? AND model = ? AND until > ?", provider, model, new Date(now).toISOString());
    const daily = blocks.find((block) => block.scope === "day");
    if (daily) throw new ModelRateLimitError(model, "day", "the provider's daily quota is used up", new Date(daily.until));
    const today = this.#db.get<{ n: number }>("SELECT COUNT(*) AS n FROM model_calls WHERE provider = ? AND model = ? AND provider_day = ?", provider, model, dayIn(now, limits.timeZone))!.n;
    if (today >= limits.requestsPerDay) throw new ModelRateLimitError(model, "day", `our limit of ${limits.requestsPerDay} requests a day is reached`, nextDay(now, limits.timeZone));
    if (reservedInput > limits.inputTokensPerMinute) throw new ModelInvalidRequestError(`about ${reservedInput} input tokens can never fit ${limits.inputTokensPerMinute} a minute`);
    if (blocks[0]) return { waitMs: Date.parse(blocks[0].until) - now, why: "the provider asked us to slow down" };

    const recent = this.#db.all<{ at: string; tokens: number }>(
      "SELECT started_at AS at, COALESCE(input_tokens, reserved_input) AS tokens FROM model_calls WHERE provider = ? AND model = ? AND started_at > ? ORDER BY started_at", provider, model, new Date(now - MINUTE).toISOString());
    // The oldest requests leave the window first. Wait until enough of them have left.
    let tokens = recent.reduce((sum, row) => sum + row.tokens, reservedInput);
    for (const [index, row] of recent.entries()) {
      if (recent.length - index < limits.requestsPerMinute && tokens <= limits.inputTokensPerMinute) return index === 0 ? undefined : waitFor(recent[index - 1]!.at, now);
      tokens -= row.tokens;
    }
    return recent.length === 0 ? undefined : waitFor(recent.at(-1)!.at, now);
  }
}

function waitFor(at: string, now: number): { waitMs: number; why: string } {
  return { waitMs: Date.parse(at) + MINUTE - now + 1, why: "our limit for one minute is reached" };
}

// Ported from Week 2 verified-delivery-harness, src/model/ratelimit.ts (dayOf, nextReset) @ 4d20e97, unchanged in behaviour.
export function dayIn(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}

/** The next midnight in a time zone, found by halving, so changes to daylight saving are handled. */
export function nextDay(ms: number, timeZone: string): Date {
  const today = dayIn(ms, timeZone);
  let [low, high] = [ms, ms + 26 * 3_600_000];
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (dayIn(middle, timeZone) === today) low = middle; else high = middle;
  }
  return new Date(high);
}
