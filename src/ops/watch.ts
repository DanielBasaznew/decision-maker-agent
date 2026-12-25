import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { LONGEST_MS } from "../endpoint/endpoint.ts";
import { PULSE_MS, type Pulse } from "./health.ts";

/** level: critical rings the bell. warn is only printed. key: the same thing is told once. */
export interface Alert { key: string; level: "critical" | "warn"; text: string }
export interface Look { line: string; session: { run: string; state: string } | null; alerts: Alert[] }

/** When the time of a call is over. An event may be held for as long as Sim Hours waits for it, and every other call has a minute at most. */
const LATE_MS = 58_000;
const short = (text: string | null, most = 220) => (text ?? "").replace(/\s+/g, " ").slice(0, most);

/**
 * One look at the running operator, from outside: its sign of life and its database, opened so that nothing can be written. It asks no model, calls no service
 * and decides nothing.
 */
export function look(stateDir: string, now: Date): Look {
  const alerts: Alert[] = [];
  const critical = (key: string, text: string) => { alerts.push({ key, level: "critical", text }); };
  const warn = (key: string, text: string) => { alerts.push({ key, level: "warn", text }); };
  const file = join(stateDir, "operator-health.json");
  const pulse = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Pulse) : null;
  const silent = pulse === null ? Infinity : now.getTime() - Date.parse(pulse.at);
  if (silent > 3 * PULSE_MS) critical(`silent:${pulse?.at ?? ""}`, "the operator gives no sign of life. Look at terminal 1, and start it again the same way if it has ended");
  else if (pulse!.relay && !pulse!.relay.connected) critical(`relay:${pulse!.relay.last_error_at ?? ""}`, `no connection to the relay: ${short(pulse!.relay.last_error)}. It connects again by itself; a long gap costs events`);
  if (silent <= 3 * PULSE_MS && (pulse!.model !== "on" || pulse!.market !== true)) critical(`switches:${pulse!.started_at}`, "the operator runs without DMA_OPERATOR_MODEL=on or DMA_OPERATOR_MARKET=on");

  const path = join(stateDir, "operator.db");
  if (!existsSync(path)) return { line: "there is no database yet", session: null, alerts };
  const db = new DatabaseSync(path, { readOnly: true, timeout: 2_000 });
  const all = <T>(sql: string, ...values: string[]) => db.prepare(sql).all(...values) as T[];
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
  try {
    db.exec("BEGIN");
    const [session] = all<{ run: string; state: string; day: string | null; problem: string | null; since: string }>("SELECT run_id AS run, state, virtual_now AS day, world_problem AS problem, started_at AS since FROM sessions ORDER BY seq DESC LIMIT 1");
    const [stop] = all<{ id: number; stopped: number; by: string; reason: string }>("SELECT id, stopped, set_by AS by, reason FROM kill_switch ORDER BY id DESC LIMIT 1");
    if (session?.state === "open" && stop?.stopped) critical(`stop:${stop.id}`, `the kill switch is on in an open session (${short(stop.by, 60)}: ${short(stop.reason)}). Nothing is worked on: npm run owner -- resume "why"`);
    if (session?.state === "open" && session.problem) critical(`world:${session.run}`, `the market of this session cannot be reached: ${short(session.problem)}`);

    for (const { run, workflow, error, at } of all<{ run: string; workflow: string; error: string | null; at: string }>("SELECT run_id AS run, workflow, last_error AS error, updated_at AS at FROM runs WHERE state = 'failed'")) critical(`failed:${run}:${at}`, `work failed (${workflow}): ${short(error)}. The desk tries it twice more by itself`);
    for (const { id, state, error, what } of all<{ id: string; state: string; error: string | null; what: string }>("SELECT action_id AS id, state, last_error AS error, coalesce(payload_json ->> '$.tool', kind) || ' ' || scope AS what FROM action_ledger WHERE state = 'needs_owner' OR (state = 'uncertain' AND updated_at < ?)", ago(60_000))) critical(`act:${id}:${state}`, `${what} got no clear answer (${short(error)}). It is not sent again`);
    for (const { id, error, what } of all<{ id: string; error: string | null; what: string }>("SELECT action_id AS id, last_error AS error, coalesce(payload_json ->> '$.tool', kind) || ' ' || scope AS what FROM action_ledger WHERE state = 'failed'")) warn(`refused:${id}`, `${what} was refused: ${short(error)}`);
    for (const { ref, text } of all<{ ref: string; text: string }>("SELECT ref, text FROM owner_notices ORDER BY id")) {
      if (/^market:(?:form|failed|passages)|^event_kind|model_key/.test(ref)) critical(`notice:${ref}`, short(text, 400));
      else warn(`notice:${ref}`, short(text, 400));
    }
    for (const { id, tool, at } of all<{ id: string; tool: string | null; at: string }>("SELECT message_id AS id, tool, received_at AS at FROM endpoint_messages WHERE replied_at IS NULL AND received_at < CASE tool WHEN 'deliver' THEN ? ELSE ? END AND received_at > ?", ago(LONGEST_MS), ago(LATE_MS), ago(3_600_000))) critical(`late:${id}`, `${tool ?? "a call"} of ${at.slice(11, 19)} has no answer that arrived, and its time is over`);
    for (const { id, tool, status } of all<{ id: string; tool: string | null; status: string }>("SELECT message_id AS id, tool, reply_status AS status FROM endpoint_messages WHERE reply_status NOT IN ('accepted', 'duplicate') AND received_at > ?", session?.since ?? ago(3_600_000))) critical(`reply:${id}`, `the relay did not take the answer to ${tool ?? "a call"}: ${short(status, 60)}`);

    const calls = all<{ id: number; state: string; error: string | null }>("SELECT id, state, error FROM model_calls WHERE state <> 'open' AND started_at > ? ORDER BY id DESC LIMIT 4", ago(300_000));
    if (calls.length === 4 && calls.every(({ state }) => state !== "ok")) critical(`models:${Math.floor(now.getTime() / 300_000)}`, `the last four requests to the models failed: ${short(calls[0]!.error)}. Fixed patterns go on meanwhile`);
    for (const { model, at } of all<{ model: string; at: string }>("SELECT model, opened_at AS at FROM model_breakers WHERE opened_at IS NOT NULL")) warn(`breaker:${model}:${at}`, `${model} is paused after failures; the other model answers`);

    const n = (sql: string, ...values: string[]) => all<{ n: number }>(sql, ...values)[0]!.n;
    const stages = session ? all<{ lead: string; stage: string }>("SELECT substr(key, 9) AS lead, value_json ->> '$.stage' AS stage FROM market_facts WHERE substr(key, 1, 8) = 'outcome:' ORDER BY key").map(({ lead, stage }) => `${lead} ${stage}`) : [];
    const line = [
      session ? `session ${session.state}, ${session.day?.slice(0, 16) ?? "no time"}` : "no session yet",
      ...(session ? [stages.join(", ") || "no customer has a result yet", `${n("SELECT COUNT(*) AS n FROM inbound_events WHERE source = 'simhours'")} events`, `${n("SELECT COUNT(*) AS n FROM action_ledger WHERE state = 'succeeded'")} acts`, `${n("SELECT COUNT(*) AS n FROM runs WHERE state IN ('queued', 'running', 'waiting')")} open tasks`, `${n("SELECT COUNT(*) AS n FROM model_calls WHERE started_at >= ?", session.since)} model requests`] : []),
      stop?.stopped ? "STOPPED" : "", pulse?.relay?.connected ? "" : "NO RELAY",
    ].filter(Boolean).join(" | ");
    return { line, session: session ? { run: session.run, state: session.state } : null, alerts };
  } finally { db.close(); }
}
