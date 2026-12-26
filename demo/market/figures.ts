// Counts the figures of RESULTS.md and AUTONOMY.md again from the recorded sales week. Reads only.
//
//   node demo/market/figures.ts <run id> [new file]
//
// Every figure comes from traces/<run id>/steps.jsonl. The messages are also counted in
// evals/market/<run id>/conversations.jsonl, and the script fails when the two differ.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

type Finding = { condition: string; rule: string | null };
type Policy = { outcome: string; findings: Finding[] };
type Step = {
  trace_id: string; step: string; sim_day: string; agent_id: string; trigger: string;
  action?: string; policy_tier?: string | null; result?: string; policy?: Policy; reason?: string;
  idempotency_key?: string; evidence?: string[]; tokens_total?: number; cost_usd?: number | null;
  detail?: { action?: string; tool?: string; approval?: string | null; wait_for?: string; policy?: Policy; event?: string };
  context_summary?: { compacted: boolean; size: { budgetTokens: number; estimatedTokens: number } };
};
type Claim = { id: string; claim: string; evidence: { repository: string; commit: string; path: string }[] };

const root = join(import.meta.dirname, '../..');
const [runId, output] = process.argv.slice(2);
if (runId === undefined || !/^[\w-]+$/.test(runId)) throw new Error('name the run: node demo/market/figures.ts <run id> [new file]');

const lines = <T>(path: string): T[] =>
  readFileSync(join(root, path), 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as T);
const steps = lines<Step>(`traces/${runId}/steps.jsonl`);
const messages = lines<{ from: string; tool?: string }>(`evals/market/${runId}/conversations.jsonl`);

const count = (values: Iterable<string>): Record<string, number> => {
  const seen: Record<string, number> = {};
  for (const value of values) seen[value] = (seen[value] ?? 0) + 1;
  return Object.fromEntries(Object.entries(seen).sort(([a], [b]) => a.localeCompare(b)));
};

// What was done outside the program: each act once, with its key.
const acts = steps.filter((step) => step.idempotency_key !== undefined);
const keys = new Set(acts.map((act) => act.idempotency_key));
const told = new Set(['send_message', 'send_reply', 'send_status_update', 'ask_discovery_question', 'book_call']);
const sent = acts.filter((act) => told.has(act.action ?? ''));
const sentInConversations = messages.filter((message) => message.from === 'operator').length;
if (sent.length !== sentInConversations) throw new Error(`${sent.length} messages in the trace, ${sentInConversations} in the conversations`);
if (keys.size !== acts.length) throw new Error(`${acts.length} acts have only ${keys.size} different keys`);

const tools = steps.filter((step) => step.step === 'tool');
const byTool: Record<string, { tier: string; done: number; refused: number; failed: number; done_earlier: number; first_trace: string }> = {};
for (const step of tools) {
  const entry = byTool[step.action ?? ''] ??= { tier: '', done: 0, refused: 0, failed: 0, done_earlier: 0, first_trace: '' };
  if (step.policy_tier) entry.tier = step.policy_tier;
  if (step.result === 'done') { entry.done += 1; entry.first_trace ||= step.trace_id; }
  else if (step.result === 'refused') entry.refused += 1;
  else if (step.result === 'done earlier') entry.done_earlier += 1;
  else entry.failed += 1;
}

const waited = new Map<string, { tool: string; because: string; trace: string }>();
for (const step of steps) {
  const waitFor = step.detail?.wait_for;
  if (step.step !== 'waiting' || waitFor?.startsWith('approval:') !== true || waited.has(waitFor)) continue;
  waited.set(waitFor, {
    tool: step.detail?.tool ?? '',
    because: (step.detail?.policy?.findings ?? []).map((finding) => finding.rule ?? finding.condition).join(', '),
    trace: step.trace_id,
  });
}
const withApproval = steps.filter((step) => step.step === 'authorized' && typeof step.detail?.approval === 'string');

// Claims: only EV- entries are claims about a product. Limits and prices are references too.
const claims = new Map<string, Claim>();
for (const product of ['delivery-harness', 'spec-readiness-audit']) {
  const record = JSON.parse(readFileSync(join(root, `registries/products/${product}.json`), 'utf8')) as { capabilities: Claim[] };
  for (const claim of record.capabilities) claims.set(claim.id, claim);
}
const references = count(sent.flatMap((act) => act.evidence ?? []).filter((id) => /^(EV|LIMIT|PRICE|TIME|ABOUT)-/.test(id)));
const claimed = Object.entries(references).filter(([id]) => id.startsWith('EV-')).map(([id, times]) => {
  const claim = claims.get(id);
  if (claim === undefined) throw new Error(`${id} was sent and stands in no product record`);
  return { id, times, claim: claim.claim, evidence: claim.evidence.map(({ repository, commit, path }) => `${repository}@${commit.slice(0, 7)}:${path}`) };
});

const requests = steps.filter((step) => step.tokens_total !== undefined);
const cost: Record<string, Record<string, number>> = {};
const byAgent: Record<string, { requests: number; tokens: number; usd: number }> = {};
for (const { sim_day: day, agent_id: agent, tokens_total: tokens = 0, cost_usd: usd } of requests) {
  const row = cost[day] ??= {};
  row[agent] = (row[agent] ?? 0) + tokens;
  row['all'] = (row['all'] ?? 0) + tokens;
  const total = byAgent[agent] ??= { requests: 0, tokens: 0, usd: 0 };
  total.requests += 1;
  total.tokens += tokens;
  total.usd += usd ?? 0;
}

// The records of two agents can stand in another order than their days.
const costByDay = Object.fromEntries(Object.entries(cost).sort(([a], [b]) => a.localeCompare(b)));

const contexts: Record<string, { contexts: number; budget: number; largest: number; compacted: number }> = {};
for (const step of steps) {
  const summary = step.context_summary;
  if (summary === undefined) continue;
  const entry = contexts[step.agent_id] ??= { contexts: 0, budget: 0, largest: 0, compacted: 0 };
  entry.contexts += 1;
  entry.budget = Math.max(entry.budget, summary.size.budgetTokens);
  entry.largest = Math.max(entry.largest, summary.size.estimatedTokens);
  if (summary.compacted) entry.compacted += 1;
}

const figures = {
  run_id: runId,
  made_by: `node demo/market/figures.ts ${runId}`,
  steps: steps.length,
  messages: { sent: sent.length, by_tool: count(sent.map((act) => act.action ?? '')), received: messages.length - sentInConversations },
  acts: { confirmed: acts.length, different_keys: keys.size, by_tool: count(acts.map((act) => act.action ?? '')) },
  tools: byTool,
  approvals: {
    requests_that_waited: waited.size,
    by_tool_and_reason: count([...waited.values()].map((entry) => `${entry.tool}: ${entry.because}`)),
    acts_released_by_an_approval: count(withApproval.map((step) => step.detail?.tool ?? '')),
    first_traces: Object.fromEntries([...waited.values()].reverse().map((entry) => [entry.tool, entry.trace])),
  },
  claims: claimed,
  references,
  contexts,
  model: { requests: requests.length, tokens: requests.reduce((sum, step) => sum + (step.tokens_total ?? 0), 0), by_agent: byAgent, tokens_by_day_and_agent: costByDay },
};

const text = `${JSON.stringify(figures, null, 2)}\n`;
if (output === undefined) process.stdout.write(text);
else writeFileSync(output, text, { flag: 'wx' });
