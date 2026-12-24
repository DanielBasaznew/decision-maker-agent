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
 * The trace of a run, joined with what the model ledger recorded for each call. An attempt that brought no answer has a line of its own,
 * "model_attempt", also when the run stopped because of it. It comes from the ledger, so a crash cannot lose it. Like its source it holds names, counts,
 * reasons and references, and nothing that a prospect or a model wrote.
 */
export function exportTrace(store: Store, runId: string, gitSha: string): TraceLine[] {
  let about: Record<string, unknown> = {};
  const start = store.schedule.seen("cycle_start");
  const week = (at: string) => (start === undefined ? null : Math.floor((Date.parse(at) - Date.parse(start)) / WEEK_MS) + 1);
  const steps = store.agentRuns.steps(runId);
  const answered = new Set(steps.flatMap(({ kind, detail }) => (kind === "model" ? [String(detail["request"])] : [])));
  // Attempts that led to nothing: refused, unanswered or cut short, and answers that never reached a step because they were empty or the run ended first.
  const lost = store.db.all<ModelCallRow>("SELECT * FROM model_calls WHERE run_id = ? ORDER BY id", runId)
    .filter((call, _, all) => call.state !== "ok" || !answered.has(call.request_id) || all.some((later) => later.request_id === call.request_id && later.attempt > call.attempt));
  const lostLine = (call: ModelCallRow): TraceLine => ({
    trace_id: `${runId}/model-call-${call.id}`, run_id: runId, step: "model_attempt", sim_day: call.simulated_day, sim_week: week(`${call.simulated_day}T00:00:00.000Z`), timestamp: call.finished_at ?? call.started_at, git_sha: gitSha,
    ...about, agent_id: call.agent_id, model: call.model, request: call.request_id, attempt: call.attempt,
    result: call.state === "failed" ? "failed" : call.state === "ok" ? "answer not used" : "no answer, usage unknown", http_status: call.http_status, ...(call.error ? { reason: call.error } : {}),
    tokens_in: call.input_tokens, tokens_out: call.output_tokens, tokens_total: call.total_tokens, latency_ms: call.duration_ms, cost_usd: call.billing === "paid" ? call.cost_usd : 0, billing: call.billing,
  });
  const lines: TraceLine[] = steps.map(({ kind, detail, business_at, at }, index) => {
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
  for (const call of lost) {
    const line = lostLine(call);
    const place = lines.findIndex(({ timestamp, step }) => timestamp > line.timestamp || (timestamp === line.timestamp && step === "model"));
    lines.splice(place === -1 ? lines.length : place, 0, line);
  }
  return lines;
}
