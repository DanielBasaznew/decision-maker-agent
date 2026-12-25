import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { exportTrace } from "../executor/trace.ts";
import { marketReport, marketTalk } from "../market/report.ts";
import { renderMemory } from "../memory/files.ts";
import { Memory } from "../memory/memory.ts";
import type { Registry } from "../registry/load.ts";
import { achieved } from "../schedule/progress.ts";
import { reportText, type OwnerReport } from "../schedule/report.ts";
import type { ActionRow, ActBasis } from "../store/actions.ts";
import { Store } from "../store/store.ts";
import { sha256Hex } from "../util.ts";
import { CALLS, evidenceDir, READS } from "./evidence.ts";
import { events, usage } from "./observe.ts";

/**
 * Writes down what happened in a session: every step, message, decision, order, report and event, and the memory. It reads a copy, so the operator may
 * run, and a database that was kept when a later session began (sessions/ in the state folder) works as well. It judges nothing. The conversations
 * and events hold what the simulated people wrote.
 */
export async function exportEvidence({ stateDir, database = join(stateDir, "operator.db"), target, registry, gitSha }: { stateDir: string; database?: string; target: string; registry: Registry; gitSha: string }): Promise<string[]> {
  if (existsSync(target)) throw new Error(`${target} exists already; evidence is never overwritten`);
  if (!existsSync(database)) throw new Error(`there is no database ${database}`);
  const work = mkdtempSync(join(tmpdir(), "dma-export-"));
  const written: string[] = [];
  try {
    const source = new DatabaseSync(database, { timeout: 5_000 });
    try { await backup(source, join(work, "copy.db")); } finally { source.close(); }
    const store = Store.forMarket(join(work, "copy.db"));
    try {
      const { db } = store;
      // A kept database belongs to the session that it holds, and in the current one that is the newest too.
      const session = store.sessions.current();
      const memory = new Memory(store, registry);
      const put = (file: string, content: string) => { mkdirSync(dirname(join(target, file)), { recursive: true }); writeFileSync(join(target, file), content); written.push(file); };
      const json = (file: string, value: unknown) => put(file, `${JSON.stringify(value, null, 2)}\n`);
      const lines = (file: string, rows: readonly unknown[]) => put(file, rows.map((row) => `${JSON.stringify(row)}\n`).join(""));
      const count = (sql: string) => Object.fromEntries(db.all<{ name: string; n: number }>(sql).map(({ name, n }) => [name, n]));
      const steps = db.all<{ run_id: string }>("SELECT run_id FROM agent_runs ORDER BY rowid").flatMap(({ run_id }) => exportTrace(store, run_id, gitSha));

      json("summary.json", {
        session: session ? { run_id: session.run_id, state: session.state, started_at: session.started_at, ended_at: session.ended_at, virtual_now: session.virtual_now, stop_reason: session.stop_reason, world_problem: session.world_problem } : null,
        exported_with: { git_sha: gitSha, note: "The version of the code that made this export. The log says from which version the operator ran.", registry_versions: registry.versions },
        goal: { counted_by_the_operator: achieved(memory), targets: registry.owner.goal.measures.map(({ id, target: wanted }) => ({ id, target: wanted })) },
        runs: count("SELECT state AS name, COUNT(*) AS n FROM runs GROUP BY state"), waiting_for: count("SELECT waiting_for AS name, COUNT(*) AS n FROM runs WHERE state = 'waiting' GROUP BY waiting_for"),
        acts: count("SELECT kind || ' ' || state AS name, COUNT(*) AS n FROM action_ledger GROUP BY kind, state"), approvals: count("SELECT state AS name, COUNT(*) AS n FROM approvals GROUP BY state"),
        model: {
          by_day_and_agent: db.all("SELECT simulated_day AS day, agent_id AS agent, COUNT(*) AS requests, SUM(state <> 'ok') AS without_an_answer, SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens, SUM(total_tokens) AS total_tokens FROM model_calls WHERE archived = 0 GROUP BY 1, 2 ORDER BY 1, 2"),
          limits_on_the_last_day: usage(store, registry).tokens, paid_usd: usage(store, registry).paid_usd,
        },
        kill_switch: db.all("SELECT stopped, set_by, reason, at FROM kill_switch ORDER BY id"), trace_steps: steps.length,
      });
      lines("steps.jsonl", steps);
      lines("conversations.jsonl", [
        ...memory.actions("message").filter(({ state }) => state === "succeeded").map(({ last_dispatched_at, scope, payload_json, basis_json, action_id }: ActionRow) => {
          const { text, person } = JSON.parse(payload_json) as { text: string; person?: string | null };
          return { at: last_dispatched_at!, team: scope, from: "operator", person: person ?? null, tool: (JSON.parse(basis_json ?? "null") as ActBasis | null)?.tool ?? null, action: action_id, text };
        }),
        ...memory.prospects().flatMap((team) => memory.thread(team).filter(({ direction }) => direction === "received").map((turn) => ({ at: turn.at, team, from: "prospect", person: turn.person, text: turn.text }))),
        ...marketTalk(store),
      ].sort((a, b) => a.at.localeCompare(b.at)));
      lines("events.jsonl", db.all<{ event_id: string; kind: string; received_at: string; duplicate_count: number; payload_json: string }>("SELECT event_id, kind, received_at, duplicate_count, payload_json FROM inbound_events WHERE source = 'simhours' ORDER BY id").map(({ payload_json, ...row }) => ({ ...row, payload: (JSON.parse(payload_json) as { payload: unknown }).payload })));
      json("event-forms.json", events(store, stateDir));
      json("acts.json", db.all<Record<string, unknown>>("SELECT action_id, kind, scope, state, attempts, external_id, last_error, first_dispatched_at, last_dispatched_at FROM action_ledger ORDER BY rowid"));
      json("market.json", marketReport(store));
      json("owner.json", {
        approvals: db.all("SELECT approval_id, action_id, state, requested_at, expires_at, decided_at, decided_by, note FROM approvals ORDER BY rowid"),
        commands: db.all("SELECT command_id, name, result, note, at FROM owner_commands ORDER BY rowid"), notices: store.notices.all(),
      });
      const { deliveries, reviews } = store;
      json("deliveries.json", deliveries.all().map((row) => ({ ...row, history: deliveries.history(row.action_id) })));
      for (const { order_id, report } of reviews.all()) if (report) put(`deliverables/${order_id}.md`, report);
      for (const { week, report_json } of db.all<{ week: number; report_json: string }>("SELECT week, report_json FROM owner_reports ORDER BY week")) put(`reports/week-${week}.txt`, `${reportText(JSON.parse(report_json) as OwnerReport)}\n`);
      for (const [file, content] of renderMemory(memory)) put(`memory/at-export/${file}`, content);
      if (session) {
        const kept = evidenceDir(stateDir, session.run_id);
        if (existsSync(join(kept, "memory"))) cpSync(join(kept, "memory"), join(target, "memory"), { recursive: true });
        for (const file of [CALLS, READS]) if (existsSync(join(kept, file))) put(file, readFileSync(join(kept, file), "utf8"));
        if (existsSync(join(kept, "world-tools.json"))) put("world-tools.json", readFileSync(join(kept, "world-tools.json"), "utf8"));
      }
    } finally { store.close(); }
    const all = readdirSync(target, { recursive: true, withFileTypes: true }).filter((item) => item.isFile()).map((item) => relative(target, join(item.parentPath, item.name))).sort();
    writeFileSync(join(target, "manifest.json"), `${JSON.stringify({ made_at: new Date().toISOString(), database: relative(stateDir, database), files: Object.fromEntries(all.map((file) => [file, sha256Hex(readFileSync(join(target, file)))])) }, null, 2)}\n`);
    return all;
  } finally { rmSync(work, { recursive: true, force: true }); }
}
