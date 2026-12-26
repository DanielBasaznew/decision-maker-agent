// What the model would cost on the paid tier. Counts recorded usage and multiplies it by the official list prices. Asks no model and needs no key.
//
//   npm run costs             checks that the files below still say what the evidence gives, and fails when they do not
//   npm run costs -- --write  writes them again: evals/costs/costs.json, evals/costs/README.md and the part of RESULTS.md between the marks
//
// Input: the trace of the sales week (its token counts are ESTIMATED, the model was a script), usage.jsonl of each graded run (one line for each request
// of the real model, as Google reported it), and the list prices in registries/models.json.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

type Usage = { step?: string; sim_day: string; agent_id: string; model?: string; tokens_in?: number | null; tokens_out?: number | null; tokens_total?: number | null; cost_usd?: number | null };
type Sum = { requests: number; without_usage: number; input: number; answer: number; thinking: number; total: number; usd: number };
type Run = { id: string; usage: 'estimated' | 'measured'; source: string; customers: number; pilots: number; all: Sum; by_agent: Record<string, Sum>; by_model: Record<string, Sum>; by_day: Record<string, Record<string, Sum>>; actual_usd: number };

const root = join(import.meta.dirname, '../..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');
const { models } = JSON.parse(read('registries/models.json')) as { models: { id: string; list_price: { input: number; output: number }; price_source: string }[] };
const SALES_WEEK = '20261224T183220Z-0b5b41e-market-scripted';
const AGENTS = ['lead', 'research', 'outreach', 'conversation', 'pilot'];

const nothing = (): Sum => ({ requests: 0, without_usage: 0, input: 0, answer: 0, thinking: 0, total: 0, usd: 0 });

/** Input at the input price, all the rest at the output price. Google prices thinking as output, and we have it only inside the total. */
export function priced(row: Usage): Sum {
  const sum = { ...nothing(), requests: 1 };
  if (typeof row.tokens_total !== 'number' || typeof row.tokens_in !== 'number' || typeof row.tokens_out !== 'number') return { ...sum, without_usage: 1 };
  const price = models.find(({ id }) => id === row.model)?.list_price;
  if (!price) throw new Error(`no list price for ${row.model}`);
  const thinking = row.tokens_total - row.tokens_in - row.tokens_out;
  if (thinking < 0) throw new Error('the parts are more than the total');
  return { ...sum, input: row.tokens_in, answer: row.tokens_out, thinking, total: row.tokens_total, usd: (row.tokens_in * price.input + (row.tokens_out + thinking) * price.output) / 1e6 };
}

const add = (into: Sum, more: Sum): void => { for (const key of Object.keys(into) as (keyof Sum)[]) into[key] += more[key]; };
const close = (a: number, b: number, what: string): void => { if (Math.abs(a - b) > 1e-9) throw new Error(`${what}: ${a} and ${b} differ`); };

export function count(rows: readonly Usage[], about: Pick<Run, 'id' | 'usage' | 'source' | 'customers' | 'pilots'>): Run {
  const run: Run = { ...about, all: nothing(), by_agent: {}, by_model: {}, by_day: {}, actual_usd: 0 };
  for (const row of rows) {
    const sum = priced(row);
    add(run.all, sum);
    add(run.by_agent[row.agent_id] ??= nothing(), sum);
    add(run.by_model[row.model ?? 'unknown'] ??= nothing(), sum);
    add((run.by_day[row.sim_day] ??= {})[row.agent_id] ??= nothing(), sum);
    if (typeof row.cost_usd !== 'number') throw new Error('a request without its recorded cost');
    run.actual_usd += row.cost_usd;
  }
  run.by_day = Object.fromEntries(Object.entries(run.by_day).sort(([a], [b]) => a.localeCompare(b)));
  // The same requests, added up in three other ways.
  for (const [name, parts] of [['agents', Object.values(run.by_agent)], ['models', Object.values(run.by_model)], ['days', Object.values(run.by_day).flatMap((day) => Object.values(day))]] as const) {
    const sum = nothing();
    for (const part of parts) add(sum, part);
    for (const key of Object.keys(sum) as (keyof Sum)[]) close(sum[key], run.all[key], `${run.id}, ${name}, ${key}`);
  }
  close(run.all.input + run.all.answer + run.all.thinking, run.all.total, `${run.id}, parts and total`);
  return run;
}

const lines = (path: string): Usage[] => read(path).split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as Usage);

export function allRuns(): Run[] {
  const trace = `traces/${SALES_WEEK}/steps.jsonl`;
  const week = count(lines(trace).filter(({ step }) => step === 'model' || step === 'model_attempt'), { id: 'sales week', usage: 'estimated', source: trace, customers: 38, pilots: 5 });
  const figures = JSON.parse(read('evals/market/sales-week-figures.json')) as { model: { tokens: number } };
  close(figures.model.tokens, week.all.total, 'sales-week-figures.json and the trace');
  const graded = [1, 2, 3, 4].map((n) => {
    const { delivery_orders: orders } = JSON.parse(read(`evals/simhours/graded-${n}/grade.json`)) as { delivery_orders: unknown[] };
    const source = `evals/simhours/graded-${n}/usage.jsonl`;
    return count(lines(source), { id: `graded run ${n}`, usage: 'measured', source, customers: 6, pilots: orders.length });
  });
  return [week, ...graded];
}

const whole = (value: number): string => value.toLocaleString('en-US');
const usd = (value: number, digits = 4): string => `$${value.toFixed(digits)}`;
const table = (head: string[], rows: string[][]): string => [`| ${head.join(' | ')} |`, `| ${head.map((_, i) => (i === 0 ? '---' : '---:')).join(' | ')} |`, ...rows.map((row) => `| ${row.join(' | ')} |`)].join('\n');
const each = (value: number, by: number): string => (by === 0 ? 'none' : usd(value / by));

const summary = (runs: Run[]): string => table(['', 'Tokens are', 'Requests', 'Input', 'Answer', 'Thinking', 'Really paid', 'Paid-tier equivalent', 'For each customer', 'For each pilot'],
  runs.map((run) => [run.id, run.usage, `${run.all.requests}${run.all.without_usage ? ` (${run.all.without_usage} without usage)` : ''}`, whole(run.all.input), whole(run.all.answer), whole(run.all.thinking), usd(run.actual_usd, 2), `**${usd(run.all.usd)}**`, each(run.all.usd, run.customers), each(run.all.usd, run.pilots)]));
const agents = (run: Run): string => table(['Agent', 'Requests', 'Without usage', 'Input', 'Answer', 'Thinking', 'Total', 'Paid-tier equivalent'],
  [...AGENTS.map((id): [string, Sum] => [`\`${id}\``, run.by_agent[id] ?? nothing()]), ['**All**', run.all] as [string, Sum]].map(([name, sum]) => [name, whole(sum.requests), whole(sum.without_usage), whole(sum.input), whole(sum.answer), whole(sum.thinking), whole(sum.total), usd(sum.usd)]));
const days = (run: Run): string => table(['Day', ...AGENTS, 'All'],
  [...Object.entries(run.by_day).map(([day, row]) => [day, ...AGENTS.map((id) => usd(row[id]?.usd ?? 0)), usd(Object.values(row).reduce((sum, { usd: each }) => sum + each, 0))]),
    ['**All days**', ...AGENTS.map((id) => usd(run.by_agent[id]?.usd ?? 0)), `**${usd(run.all.usd)}**`]]);
const perModel = (runs: Run[]): string => table(['Run', 'Model', 'Requests', 'Without usage', 'Input', 'Answer', 'Thinking', 'Paid-tier equivalent'],
  runs.flatMap((run) => Object.entries(run.by_model).map(([id, sum]) => [run.id, `\`${id}\``, whole(sum.requests), whole(sum.without_usage), whole(sum.input), whole(sum.answer), whole(sum.thinking), usd(sum.usd)])));

const MARKS = ['<!-- costs: made by "npm run costs -- --write", do not edit by hand -->', '<!-- costs: end -->'] as const;

function files(runs: Run[]): Record<string, string> {
  const [week] = runs as [Run, ...Run[]];
  const inResults = `${MARKS[0]}\n\n${summary(runs)}\n\n**The sales week for each simulated day and agent**, in US dollars at the paid-tier prices, from estimated tokens:\n\n${days(week)}\n\n${MARKS[1]}`;
  const results = read('RESULTS.md');
  const [from, to] = [results.indexOf(MARKS[0]), results.indexOf(MARKS[1])];
  if (from < 0 || to < from) throw new Error('RESULTS.md has lost its marks');
  const page = `# What the model costs

Made by \`npm run costs -- --write\` ([costs.ts](../../demo/market/costs.ts)) from recorded usage. \`npm run costs\` counts everything again, offline, and fails when a figure here, in [costs.json](costs.json) or in [RESULTS.md](../../RESULTS.md#cost-per-simulated-day-and-per-agent) differs. No figure is typed by hand.

**Nothing was paid.** Every request to a real model ran on Google's free tier, and in the sales week none was sent. The *paid-tier equivalent* is what the same tokens would cost at list prices. It is a calculation, not a bill.

## Prices

US dollars for a million tokens, standard paid tier. Read on 2026-12-26 at [ai.google.dev/gemini-api/docs/pricing](https://ai.google.dev/gemini-api/docs/pricing), which leads to aistudio.google.com/docs/pricing. They are the same as in [registries/models.json](../../registries/models.json), where the script takes them from.

${table(['Model', 'Input (text)', 'Output, "including thinking tokens"'], models.map(({ id, list_price: price }) => [`\`${id}\``, usd(price.input, 2), usd(price.output, 2)]))}

## How it is counted

\`input × input price + (answer + thinking) × output price\`, for each request with the price of its model. Nothing is rounded before the end.

- **Thinking** is what the reported total has more than input and answer together. Our records do not name it separately, and Google's price list counts thinking as output. So the split between answer and thinking is our reading. The cost does not depend on it, because both have the same price.
- **Cached input:** no request reported any, so all input has the full price. If some was cached, the true price is lower.
- **A request without usage** brought no answer (nearly always HTTP 503), and Google reported no tokens for it. It is counted as a request and stands in the column "without usage". Its cost is unknown to us and is not in the sum.
- **Estimated and measured are kept apart.** In the sales week a script stood in for the model, and its token counts come from the averages of 55 earlier real requests. In the graded runs they are Google's own counts.
- Practices, tests and trials are in none of these sums.

## All runs

${summary(runs)}

Customers: 38 teams in the sales week, 6 in a graded run. Pilots: signed in the sales week, ordered in a graded run. These are the shares of the whole cost, also of the work on customers who did not buy.

## For each model

${perModel(runs)}

${runs.map((run) => `## ${run.id[0]!.toUpperCase()}${run.id.slice(1)} (${run.usage} tokens)\n\nSource: [${run.source.split('/').at(-1)}](../../${run.source})\n\n${agents(run)}\n\n${days(run)}`).join('\n\n')}
`;
  return {
    'evals/costs/costs.json': `${JSON.stringify({ made_by: 'npm run costs -- --write', prices_usd_per_million: Object.fromEntries(models.map(({ id, list_price }) => [id, list_price])), prices_read_on: '2026-12-26', runs }, null, 2)}\n`,
    'evals/costs/README.md': page,
    'RESULTS.md': `${results.slice(0, from)}${inResults}${results.slice(to + MARKS[1].length)}`,
  };
}

if (import.meta.main) {
  const runs = allRuns();
  const write = process.argv.includes('--write');
  for (const [path, text] of Object.entries(files(runs))) {
    if (write) writeFileSync(join(root, path), text);
    else assert.ok(read(path) === text, `${path} does not say what the evidence gives. "npm run costs -- --write" writes it again.`);
  }
  for (const { id, usage, all, actual_usd: paid } of runs) console.log(`${id}: ${whole(all.total)} tokens (${usage}), paid ${usd(paid, 2)}, paid-tier equivalent ${usd(all.usd)}`);
  console.log(write ? 'written' : 'costs confirmed: RESULTS.md, evals/costs/README.md and costs.json agree with the recorded usage.');
}
