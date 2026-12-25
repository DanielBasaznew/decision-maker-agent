import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { Db } from "../../src/store/db.ts";
import { migrate, MigrationError, MIGRATIONS } from "../../src/store/migrations.ts";
import { claimOne, event, order, State } from "../support/state.ts";

const LATEST = MIGRATIONS.length;
let state: State;
beforeEach(() => { state = new State(); });
afterEach(() => state.remove());

describe("database migrations", () => {
  it("create the tables once and keep the data after reopening", () => {
    const first = state.open();
    const { lease, run } = claimOne(first);
    first.queue.fenced(lease, () => { first.agentRuns.start(run.run_id, "pilot", null); first.actions.record(run.run_id, order()); });
    first.close();

    const again = state.open();
    assert.deepEqual(migrate(again.db, state.clock), []);
    assert.deepEqual(again.db.all<{ name: string }>("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((t) => t.name),
      ["action_history", "action_ledger", "agent_runs", "approvals", "closed_pilots", "contract_answers", "deliveries", "delivery_history", "endpoint_messages", "forecasts", "graph_checkpoints", "graph_writes", "heartbeats", "inbound_events", "jobs", "kill_switch", "market_facts", "memory_entries", "memory_tombstones", "model_blocks", "model_breakers", "model_calls", "offers", "owner_commands", "owner_notices", "owner_reports", "pipeline", "pipeline_history", "prospect_controls", "retired_stage_checkpoints", "reviews", "runs", "schedule_state", "schema_migrations", "sessions", "sightings", "trace_steps"]);
    assert.equal(again.queue.run(run.run_id)?.state, "running");
    assert.equal(again.agentRuns.get(run.run_id)?.agent_id, "pilot");
    assert.equal(again.actions.inState("pending").length, 1);
    assert.equal(again.queue.accept(event("e1"), { workflow: "test", maxAttempts: 3 }).duplicate, true);
  });

  it("apply only what is new, and nothing at all when one fails", () => {
    const { db } = state.open();
    const next = { version: LATEST + 1, name: "more", sql: "ALTER TABLE runs ADD COLUMN extra TEXT" };
    const broken = { version: LATEST + 2, name: "broken", sql: "CREATE TABLE extra (x); INSERT INTO nowhere VALUES (1)" };
    assert.throws(() => migrate(db, state.clock, [...MIGRATIONS, next, broken]), /no such table: nowhere/);
    assert.deepEqual(db.all("SELECT version FROM schema_migrations").length, LATEST);
    assert.deepEqual(migrate(db, state.clock, [...MIGRATIONS, next]), [LATEST + 1]);
  });

  it("keep every act and its history when the ledger is built again (15), and refuse to leave a row that refers to nothing", () => {
    const db = new Db(state.path);
    migrate(db, state.clock, MIGRATIONS.slice(0, 14));
    const at = "2026-12-24T08:00:00Z";
    db.run("INSERT INTO inbound_events (source, event_id, kind, payload_json, payload_sha256, received_at) VALUES ('mail', 'e1', 'reply', '{}', 'x', ?)", at);
    db.run("INSERT INTO runs (run_id, event, workflow, state, created_at, updated_at) VALUES ('r1', 1, 'test', 'succeeded', ?, ?)", at, at);
    db.run("INSERT INTO action_ledger (action_id, kind, scope, business_key, service, payload_json, request_sha256, registry_versions_json, run_id, state, attempts, created_at, updated_at, basis_json) VALUES ('a1', 'message', 'team', 'k', 'mail', '{}', 'x', '{}', 'r1', 'succeeded', 1, ?, ?, '{\"agent\":\"a\"}')", at, at);
    db.run("INSERT INTO action_history (action_id, attempt, state, note, at) VALUES ('a1', 1, 'succeeded', 'n', ?)", at);
    const before = db.all("SELECT * FROM action_ledger");
    const broken = { version: 15, name: "broken", sql: "DELETE FROM action_ledger" };
    assert.throws(() => migrate(db, state.clock, [...MIGRATIONS.slice(0, 14), broken]), /refer to nothing/);
    assert.deepEqual(migrate(db, state.clock, MIGRATIONS.slice(0, 15)), [15]);
    assert.deepEqual(db.all("SELECT * FROM action_ledger"), before);
    assert.throws(() => db.run("INSERT INTO action_history (action_id, attempt, state, note, at) VALUES ('nobody', 1, 'succeeded', 'n', ?)", at), /FOREIGN KEY/);
    db.close();
  });

  it("refuse a changed migration and a database written by newer code", () => {
    const { db } = state.open();
    assert.throws(() => migrate(db, state.clock, [{ ...MIGRATIONS[0]!, sql: "SELECT 1" }, ...MIGRATIONS.slice(1)]), /migration 1 was changed/);
    migrate(db, state.clock, [...MIGRATIONS, { version: LATEST + 1, name: "newer", sql: "SELECT 1" }]);
    assert.throws(() => state.open(), MigrationError);
  });

  it("reject rows that break the state rules", () => {
    const { db, queue } = state.open();
    const { runId } = queue.accept(event("e1"), { workflow: "test", maxAttempts: 3 });
    assert.throws(() => db.run("UPDATE jobs SET state = 'running'"), /CHECK/);
    assert.throws(() => db.run("UPDATE runs SET state = 'lost'"), /CHECK/);
    assert.throws(() => db.run("UPDATE runs SET state = 'waiting'"), /CHECK/);
    assert.throws(() => db.run("INSERT INTO jobs (run_id, state, max_attempts, run_after, created_at, updated_at) VALUES (?, 'pending', 1, '', '', '')", runId), /UNIQUE/);
    assert.throws(() => db.run("INSERT INTO agent_runs (run_id, agent_id, started_at) VALUES ('nobody', 'a', '')"), /FOREIGN KEY/);
  });
});

describe("an existing Step 7 database", () => {
  it("gets the new tables and keeps its runs and its old checkpoints", () => {
    const db = new Db(state.path);
    assert.deepEqual(migrate(db, state.clock, MIGRATIONS.slice(0, 1)), [1]);
    db.run("INSERT INTO inbound_events (source, event_id, kind, payload_json, payload_sha256, received_at) VALUES ('mail', 'e1', 'reply', '{}', 'x', '')");
    db.run("INSERT INTO runs (run_id, event, workflow, state, created_at, updated_at) VALUES ('r1', 1, 'w', 'failed', '', '')");
    db.run("INSERT INTO checkpoints VALUES ('r1', 1, 'draft', '{\"n\":1}', 'hash', '')");
    db.close();
    const store = state.open();
    assert.equal(store.queue.run("r1")?.state, "failed");
    assert.deepEqual(store.db.all("SELECT * FROM memory_entries"), []);
    assert.equal(store.db.get<{ stage: string; output_json: string }>("SELECT * FROM retired_stage_checkpoints")?.output_json, '{"n":1}');
  });
});

describe("Db.close", () => {
  it("can be repeated", () => {
    const db = new Db(state.path);
    db.close();
    db.close();
  });
});
