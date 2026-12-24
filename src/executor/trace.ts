import type { ModelCallRow } from "../model/ledger.ts";
import { WEEK_MS } from "../schedule/progress.ts";
import type { Store } from "../store/store.ts";

/** One line of traces/<run>/steps.jsonl (planning/ACCEPTANCE_CRITERIA.md §3). Fields that do not apply to a step are left out. */
export interface TraceLine {
  trace_id: string;
  run_id: string;
  step: string;
  sim_day: string;
  /** The week of the owner's cycle, counted from 1. null: no cycle has started. */
  sim_week: number | null;
  timestamp: string;
  git_sha: string;
  [field: string]: unknown;
}

/**
 * The trace of a run, joined with what the model ledger recorded for each call. Like its source it holds names, counts,
 * reasons and references, and nothing that a prospect or a model wrote.
 */
export function exportTrace(store: Store, runId: string, gitSha: string): TraceLine[] {
  let about: Record<string, unknown> = {};
  const start = store.schedule.seen("cycle_start");
  const week = (at: string) => (start === undefined ? null : Math.floor((Date.parse(at) - Date.parse(start)) / WEEK_MS) + 1);
  return store.agentRuns.steps(runId).map(({ kind, detail, business_at, at }, index) => {
    if (kind === "started" || kind === "resumed") {
      const versions = detail["versions"] as Record<string, string>;
      about = {
        trigger: detail["trigger"], agent_id: detail["agent"], agent_version: versions[`agent:${String(detail["agent"])}`], owner_version: versions["owner"],
        product_versions: Object.fromEntries(Object.entries(versions).filter(([name]) => name.startsWith("product:"))),
      };
    }
    const line: TraceLine = { trace_id: `${runId}/${index + 1}`, run_id: runId, step: kind, sim_day: business_at.slice(0, 10), sim_week: week(business_at), timestamp: at, git_sha: gitSha, ...about };
    if (kind === "context") return { ...line, context_summary: detail };
    if (kind === "model") {
      const calls = store.db.all<ModelCallRow>("SELECT * FROM model_calls WHERE request_id = ? ORDER BY attempt", String(detail["request"]));
      const sum = (pick: (call: ModelCallRow) => number | null) => calls.reduce((total, call) => total + (pick(call) ?? 0), 0);
      // null where the provider reported nothing: an unknown count is not zero.
      const last = calls.at(-1);
      return {
        ...line, turn: detail["turn"], model: detail["model"], reported_model: last?.reported_model ?? null, stop: detail["stop"], attempts: calls.length, tokens_in: last?.input_tokens ?? null, tokens_out: last?.output_tokens ?? null,
        tokens_total: last?.total_tokens ?? null, latency_ms: sum((call) => call.duration_ms), cost_usd: last?.billing === "paid" ? last.cost_usd : 0, billing: last?.billing ?? null, proposed: detail["proposed"], rejected: detail["rejected"],
      };
    }
    if (kind === "tool") {
      const { tool, tier, status, action, external_id, replayed, reason, occasion, evidence, policy } = detail;
      return { ...line, action: tool, policy_tier: tier ?? null, result: replayed ? "done earlier" : status, ...(action ? { idempotency_key: action, external_id, occasion, evidence } : {}), ...(reason ? { reason } : {}), ...(policy ? { policy } : {}) };
    }
    return { ...line, detail: kind === "started" || kind === "resumed" ? { event: detail["event"], tools: detail["tools"], tools_not_built: detail["tools_not_built"] } : detail };
  });
}
