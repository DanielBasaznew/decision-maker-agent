// Pattern from Week 2 verified-delivery-harness, src/store/migrations.ts @ 4d20e97 (append-only list, one row per migration).
// Changed here: all of it runs in one transaction, so two processes can start together, and a changed migration or a
// database from newer code is refused.
import { sha256Hex, type Clock } from "../util.ts";
import type { Db } from "./db.ts";

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

/** Append-only. Never edit a migration that has been released; add a new one. */
export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "durable execution",
    sql: `
      -- Everything that starts work: a reply, an owner decision, a scheduled tick, a hand-off between agents.
      CREATE TABLE inbound_events (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        source          TEXT NOT NULL,
        event_id        TEXT NOT NULL,
        kind            TEXT NOT NULL,
        payload_json    TEXT NOT NULL,
        payload_sha256  TEXT NOT NULL,
        duplicate_count INTEGER NOT NULL DEFAULT 0,
        received_at     TEXT NOT NULL,
        UNIQUE (source, event_id)
      ) STRICT;

      -- One event starts one run. The run lasts until its work is finished, however many jobs that takes.
      CREATE TABLE runs (
        run_id      TEXT PRIMARY KEY,
        event       INTEGER NOT NULL UNIQUE REFERENCES inbound_events(id),
        workflow    TEXT NOT NULL,
        state       TEXT NOT NULL CHECK (state IN ('queued','running','waiting','succeeded','failed')),
        waiting_for TEXT,
        last_error  TEXT,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL,
        CHECK ((state = 'waiting') = (waiting_for IS NOT NULL))
      ) STRICT;
      CREATE INDEX runs_waiting ON runs(waiting_for) WHERE waiting_for IS NOT NULL;

      -- The queue. A job is one turn at moving a run forward; a run that waits, or is redriven, gets a new job.
      CREATE TABLE jobs (
        id               INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id           TEXT NOT NULL REFERENCES runs(run_id),
        state            TEXT NOT NULL CHECK (state IN ('pending','running','done','failed')),
        attempts         INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND max_attempts),
        max_attempts     INTEGER NOT NULL CHECK (max_attempts > 0),
        interruptions    INTEGER NOT NULL DEFAULT 0,
        run_after        TEXT NOT NULL,
        lease_owner      TEXT,
        lease_token      TEXT UNIQUE,
        lease_expires_at TEXT,
        last_error       TEXT,
        created_at       TEXT NOT NULL,
        updated_at       TEXT NOT NULL,
        CHECK ((state = 'running') = (lease_owner IS NOT NULL AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL))
      ) STRICT;
      CREATE UNIQUE INDEX one_open_job_per_run ON jobs(run_id) WHERE state IN ('pending','running');
      CREATE INDEX jobs_ready ON jobs(state, run_after);

      -- Append-only: a stage that has to be repeated gets a new row, and the old one stays.
      CREATE TABLE checkpoints (
        run_id      TEXT NOT NULL REFERENCES runs(run_id),
        seq         INTEGER NOT NULL,
        stage       TEXT NOT NULL,
        output_json TEXT NOT NULL,
        sha256      TEXT NOT NULL,
        created_at  TEXT NOT NULL,
        PRIMARY KEY (run_id, seq)
      ) STRICT;

      -- One row for each external effect we intend. action_id is also the idempotency key sent to the service.
      CREATE TABLE action_ledger (
        action_id              TEXT PRIMARY KEY,
        kind                   TEXT NOT NULL CHECK (kind IN ('message','approval_request','pilot_order')),
        scope                  TEXT NOT NULL,
        business_key           TEXT NOT NULL,
        service                TEXT NOT NULL,
        payload_json           TEXT NOT NULL,
        request_sha256         TEXT NOT NULL,
        registry_versions_json TEXT NOT NULL,
        run_id                 TEXT NOT NULL REFERENCES runs(run_id),
        state                  TEXT NOT NULL CHECK (state IN ('pending','in_progress','succeeded','failed','uncertain','needs_owner')),
        attempts               INTEGER NOT NULL DEFAULT 0,
        first_dispatched_at    TEXT,
        last_dispatched_at     TEXT,
        lease_token            TEXT,
        external_id            TEXT,
        result_json            TEXT,
        last_error             TEXT,
        created_at             TEXT NOT NULL,
        updated_at             TEXT NOT NULL,
        UNIQUE (kind, scope, business_key),
        CHECK ((state = 'in_progress') = (lease_token IS NOT NULL)),
        CHECK (state = 'pending' OR attempts > 0)
      ) STRICT;
      CREATE INDEX actions_by_state ON action_ledger(state);

      -- Written in the same transaction as the change it describes, and never updated.
      CREATE TABLE action_history (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        action_id   TEXT NOT NULL REFERENCES action_ledger(action_id),
        attempt     INTEGER NOT NULL,
        state       TEXT NOT NULL,
        note        TEXT NOT NULL,
        external_id TEXT,
        at          TEXT NOT NULL
      ) STRICT;
      CREATE INDEX history_by_action ON action_history(action_id, id);
    `,
  },
  {
    version: 2,
    name: "scoped memory",
    sql: `
      -- fact_id identifies the fact, entry_id one version of it. Replaced versions stay. Forgotten ones are deleted.
      CREATE TABLE memory_entries (
        seq           INTEGER PRIMARY KEY AUTOINCREMENT,
        entry_id      TEXT NOT NULL UNIQUE,
        fact_id       TEXT NOT NULL,
        version       INTEGER NOT NULL,
        scope         TEXT NOT NULL CHECK (scope IN ('prospect','operational','business')),
        prospect_id   TEXT,
        person_id     TEXT,
        kind          TEXT NOT NULL,
        fact_key      TEXT NOT NULL,
        value_json    TEXT NOT NULL,
        source_type   TEXT NOT NULL CHECK (source_type IN ('event','action','entry','run')),
        source_ref    TEXT NOT NULL,
        source_at     TEXT NOT NULL,
        confidence    TEXT NOT NULL CHECK (confidence IN ('confirmed','inferred')),
        written_by    TEXT NOT NULL,
        recorded_at   TEXT NOT NULL,
        status        TEXT NOT NULL CHECK (status IN ('active','superseded')),
        superseded_by TEXT,
        UNIQUE (fact_id, version),
        CHECK ((status = 'superseded') = (superseded_by IS NOT NULL)),
        CHECK (scope <> 'prospect' OR prospect_id IS NOT NULL),
        CHECK (scope <> 'business' OR prospect_id IS NULL),
        CHECK (person_id IS NULL OR prospect_id IS NOT NULL)
      ) STRICT;
      CREATE INDEX memory_lookup ON memory_entries(scope, prospect_id, status);
      CREATE INDEX memory_by_source ON memory_entries(source_type, source_ref);

      -- What remains of a forgotten entry: that it existed and who asked. A row without entry_id covers everything about
      -- the prospect or person up to that moment.
      CREATE TABLE memory_tombstones (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        entry_id     TEXT,
        fact_id      TEXT,
        prospect_id  TEXT NOT NULL,
        person_id    TEXT,
        forgotten_at TEXT NOT NULL,
        requested_by TEXT NOT NULL,
        request_ref  TEXT NOT NULL,
        CHECK ((entry_id IS NULL) = (fact_id IS NULL))
      ) STRICT;
      CREATE INDEX tombstones_by_prospect ON memory_tombstones(prospect_id);

      -- Append-only. The newest row for a team or person counts, and forgetting never touches it.
      CREATE TABLE prospect_controls (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        prospect_id TEXT NOT NULL,
        person_id   TEXT,
        opted_out   INTEGER NOT NULL CHECK (opted_out IN (0, 1)),
        source_ref  TEXT NOT NULL,
        recorded_by TEXT NOT NULL,
        recorded_at TEXT NOT NULL
      ) STRICT;
      CREATE INDEX controls_by_prospect ON prospect_controls(prospect_id, id);
    `,
  },
  {
    version: 3,
    name: "model calls",
    sql: `
      -- One row for each request to a model, written before it is sent. No prompt and no answer is stored.
      -- open: sent or about to be sent. unknown: it may have used tokens. failed: the provider certainly did no work.
      -- For open and unknown rows the reserved amounts count against the limits.
      CREATE TABLE model_calls (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id          TEXT NOT NULL,
        attempt             INTEGER NOT NULL CHECK (attempt > 0),
        agent_id            TEXT NOT NULL,
        run_id              TEXT REFERENCES runs(run_id),
        simulated_day       TEXT NOT NULL CHECK (simulated_day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        purpose             TEXT NOT NULL,
        provider            TEXT NOT NULL,
        model               TEXT NOT NULL,
        reported_model      TEXT,
        models_version      TEXT NOT NULL,
        state               TEXT NOT NULL CHECK (state IN ('open','ok','unknown','failed')),
        reserved_input      INTEGER NOT NULL,
        reserved_output     INTEGER NOT NULL,
        input_tokens        INTEGER,
        cached_input_tokens INTEGER,
        output_tokens       INTEGER,
        total_tokens        INTEGER,
        billing             TEXT NOT NULL CHECK (billing IN ('free_tier','subscription','paid')),
        cost_bound_usd      REAL,
        cost_usd            REAL,
        list_price_usd      REAL,
        pricing_source      TEXT NOT NULL,
        http_status         INTEGER,
        error               TEXT,
        provider_day        TEXT NOT NULL,
        started_at          TEXT NOT NULL,
        finished_at         TEXT,
        duration_ms         INTEGER,
        UNIQUE (request_id, attempt),
        CHECK ((state = 'open') = (finished_at IS NULL)),
        CHECK ((input_tokens IS NULL) = (total_tokens IS NULL) AND (output_tokens IS NULL) = (total_tokens IS NULL)),
        CHECK ((billing = 'paid') = (cost_bound_usd IS NOT NULL)),
        CHECK (billing = 'paid' OR cost_usd IS NULL)
      ) STRICT;
      CREATE INDEX calls_by_day ON model_calls(simulated_day, agent_id);
      CREATE INDEX calls_by_model ON model_calls(provider, model, started_at);
      CREATE INDEX calls_by_run ON model_calls(run_id);

      -- Set when a provider answers that a limit is reached. No request is sent to that model before the time given.
      CREATE TABLE model_blocks (
        provider TEXT NOT NULL,
        model    TEXT NOT NULL,
        scope    TEXT NOT NULL CHECK (scope IN ('minute','day')),
        until    TEXT NOT NULL,
        PRIMARY KEY (provider, model, scope)
      ) STRICT;
    `,
  },
  {
    version: 4,
    name: "waiting for a known time",
    sql: `
      -- How often a job was parked until a known time, for example until a model's daily quota opens again.
      ALTER TABLE jobs ADD COLUMN waits INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 5,
    name: "agent runs",
    sql: `
      -- One row for each run that an agent works on. generation changes when its graph state is discarded, so a worker that
      -- still holds the old state in memory cannot save it again. result_json is emptied when the prospect asks us to forget.
      CREATE TABLE agent_runs (
        run_id      TEXT PRIMARY KEY REFERENCES runs(run_id),
        agent_id    TEXT NOT NULL,
        prospect_id TEXT,
        generation  INTEGER NOT NULL DEFAULT 0,
        result_json TEXT,
        started_at  TEXT NOT NULL,
        finished_at TEXT
      ) STRICT;
      CREATE INDEX agent_runs_by_prospect ON agent_runs(prospect_id);

      -- Where LangGraph keeps the position of a run. It says how far a run has got, never what is true about the business.
      -- Written under the lease of the job, and deleted when the run succeeds or something it may have used is forgotten.
      CREATE TABLE graph_checkpoints (
        run_id        TEXT NOT NULL REFERENCES agent_runs(run_id),
        ns            TEXT NOT NULL,
        checkpoint_id TEXT NOT NULL,
        parent_id     TEXT,
        type          TEXT NOT NULL,
        checkpoint    BLOB NOT NULL,
        metadata      BLOB NOT NULL,
        sha256        TEXT NOT NULL,
        PRIMARY KEY (run_id, ns, checkpoint_id)
      ) STRICT;
      CREATE TABLE graph_writes (
        run_id        TEXT NOT NULL REFERENCES agent_runs(run_id),
        ns            TEXT NOT NULL,
        checkpoint_id TEXT NOT NULL,
        task_id       TEXT NOT NULL,
        idx           INTEGER NOT NULL,
        task_path     TEXT NOT NULL,
        channel       TEXT NOT NULL,
        type          TEXT NOT NULL,
        value         BLOB NOT NULL,
        sha256        TEXT NOT NULL,
        PRIMARY KEY (run_id, ns, checkpoint_id, task_id, idx)
      ) STRICT;

      -- What each run did and why, append-only. It names entries, rules and requests, and never repeats their content.
      CREATE TABLE trace_steps (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id      TEXT NOT NULL REFERENCES runs(run_id),
        kind        TEXT NOT NULL,
        detail_json TEXT NOT NULL,
        business_at TEXT NOT NULL,
        at          TEXT NOT NULL
      ) STRICT;
      CREATE INDEX trace_by_run ON trace_steps(run_id, id);
    `,
  },
  {
    version: 6,
    name: "retire stage checkpoints",
    sql: `
      -- LangGraph keeps the progress of a run since Step 10 (graph_checkpoints). Nothing reads or writes this table any more. It is
      -- kept, because migrations never delete what an older version recorded.
      ALTER TABLE checkpoints RENAME TO retired_stage_checkpoints;
    `,
  },
  {
    version: 7,
    name: "policy, approvals and kill switch",
    sql: `
      -- Who proposed an act, with which tool, and which stored event it answers. Never sent to a service. The policy checks it
      -- against the run before every send, and refuses an act without it.
      ALTER TABLE action_ledger ADD COLUMN basis_json TEXT;

      -- What the owner was asked, word for word, and the answer. The fingerprint covers the proposal and the versions of the
      -- records behind it, so an answer never covers anything else.
      CREATE TABLE approvals (
        seq             INTEGER PRIMARY KEY AUTOINCREMENT,
        approval_id     TEXT NOT NULL UNIQUE,
        action_id       TEXT NOT NULL,
        run_id          TEXT NOT NULL REFERENCES runs(run_id),
        prospect_id     TEXT,
        proposal_sha256 TEXT NOT NULL,
        proposal_json   TEXT,
        reasons_json    TEXT NOT NULL,
        wording_sha256  TEXT,
        state           TEXT NOT NULL CHECK (state IN ('pending','approved','used','rejected','expired','superseded')),
        requested_at    TEXT NOT NULL,
        expires_at      TEXT NOT NULL,
        decided_at      TEXT,
        decided_by      TEXT,
        command_id      TEXT,
        note            TEXT,
        CHECK ((decided_at IS NULL) = (decided_by IS NULL) AND (decided_at IS NULL) = (command_id IS NULL)),
        CHECK (state NOT IN ('approved','used','rejected') OR decided_at IS NOT NULL)
      ) STRICT;
      CREATE UNIQUE INDEX one_open_approval ON approvals(action_id) WHERE state IN ('pending','approved');
      CREATE INDEX approvals_by_wording ON approvals(wording_sha256);

      -- Append-only. The newest row counts. Only a verified command of the owner adds a row with stopped = 0.
      CREATE TABLE kill_switch (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        stopped    INTEGER NOT NULL CHECK (stopped IN (0, 1)),
        reason     TEXT NOT NULL,
        set_by     TEXT NOT NULL,
        command_id TEXT,
        at         TEXT NOT NULL,
        CHECK (stopped = 1 OR command_id IS NOT NULL)
      ) STRICT;

      -- Every command that claimed to come from the owner, also the refused ones. Append-only. A command takes effect once.
      CREATE TABLE owner_commands (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        command_id TEXT,
        sha256     TEXT NOT NULL,
        name       TEXT,
        result     TEXT NOT NULL CHECK (result IN ('done','repeated','refused')),
        note       TEXT NOT NULL,
        at         TEXT NOT NULL
      ) STRICT;
      CREATE UNIQUE INDEX one_effect_per_command ON owner_commands(command_id) WHERE result = 'done';

      -- Pilots that no longer take a place. An order without a row here takes one, unless it certainly was not placed.
      CREATE TABLE closed_pilots (
        action_id  TEXT PRIMARY KEY REFERENCES action_ledger(action_id),
        reason     TEXT NOT NULL,
        closed_by  TEXT NOT NULL,
        command_id TEXT NOT NULL,
        at         TEXT NOT NULL
      ) STRICT;
    `,
  },
  {
    version: 8,
    name: "offers",
    sql: `
      -- The prices a message stated, with the product version they come from. An offer holds as it was sent, whatever the registry
      -- says later. valid_until is null when the owner had set no validity.
      CREATE TABLE offers (
        action_id    TEXT NOT NULL REFERENCES action_ledger(action_id),
        product      TEXT NOT NULL,
        prospect_id  TEXT NOT NULL,
        version      TEXT NOT NULL,
        pricing_json TEXT NOT NULL,
        made_at      TEXT NOT NULL,
        valid_until  TEXT,
        PRIMARY KEY (action_id, product)
      ) STRICT;
      CREATE INDEX offers_by_prospect ON offers(prospect_id, product);
    `,
  },
  {
    version: 9,
    name: "operator endpoint",
    sql: `
      -- One row for each simulation that opened a session here. The newest one is current, and its virtual_now is our business time
      -- (null: it sent none that can be read). The token of the world is sealed, and removed when the session is over.
      CREATE TABLE sessions (
        seq           INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id        TEXT NOT NULL UNIQUE,
        request_json  TEXT NOT NULL,
        world_url     TEXT NOT NULL,
        world_token   TEXT,
        world_problem TEXT,
        virtual_now   TEXT,
        state         TEXT NOT NULL CHECK (state IN ('open','stopped','ended')),
        stop_reason   TEXT,
        started_at    TEXT NOT NULL,
        ended_at      TEXT,
        archive       TEXT,
        CHECK ((state = 'open') = (ended_at IS NULL)),
        CHECK (state <> 'ended' OR world_token IS NULL)
      ) STRICT;
      CREATE UNIQUE INDEX one_current_session ON sessions((1)) WHERE state <> 'ended';

      -- The first answer to each call that must not act twice. Any repeat gets it again, over either transport.
      CREATE TABLE contract_answers (
        session     TEXT NOT NULL,
        tool        TEXT NOT NULL,
        key         TEXT NOT NULL,
        sha256      TEXT NOT NULL,
        answer_json TEXT NOT NULL,
        repeats     INTEGER NOT NULL DEFAULT 0,
        at          TEXT NOT NULL,
        PRIMARY KEY (session, tool, key)
      ) STRICT;

      -- What arrived over a transport, stored before it is acknowledged. The item is sealed, because it can hold a token, and
      -- dropped once it is answered.
      CREATE TABLE endpoint_messages (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        transport    TEXT NOT NULL CHECK (transport IN ('relay','https')),
        message_id   TEXT NOT NULL,
        sha256       TEXT NOT NULL,
        tool         TEXT,
        sealed_item  TEXT,
        answer_json  TEXT,
        acked        INTEGER NOT NULL DEFAULT 0 CHECK (acked IN (0, 1)),
        reply_status TEXT,
        repeats      INTEGER NOT NULL DEFAULT 0,
        received_at  TEXT NOT NULL,
        answered_at  TEXT,
        replied_at   TEXT,
        UNIQUE (transport, message_id),
        CHECK ((answer_json IS NULL) = (sealed_item IS NOT NULL) AND (answer_json IS NULL) = (answered_at IS NULL)),
        CHECK ((reply_status IS NULL) = (replied_at IS NULL))
      ) STRICT;
      CREATE INDEX messages_to_do ON endpoint_messages(transport, id) WHERE reply_status IS NULL;

      -- Business time before which a job is not started. Real time is run_after.
      ALTER TABLE jobs ADD COLUMN due_at TEXT;
      -- Whom the event is about. Two runs about the same prospect never work at the same time.
      ALTER TABLE runs ADD COLUMN prospect_id TEXT;
      -- When it was really sent. How long a service remembers a key is measured in real time, whatever the simulation says.
      ALTER TABLE action_ledger ADD COLUMN first_sent_at TEXT;
      ALTER TABLE action_ledger ADD COLUMN last_sent_at TEXT;
      UPDATE action_ledger SET first_sent_at = first_dispatched_at, last_sent_at = last_dispatched_at;
      -- Set for the calls of an earlier session. They count against the limits of the provider and not against a new budget.
      ALTER TABLE model_calls ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 10,
    name: "pipeline",
    sql: `
      -- Teams we have found. A name and a domain are kept only as hashes, to recognise a second record of the same team.
      CREATE TABLE pipeline (
        prospect_id    TEXT PRIMARY KEY,
        name_key       TEXT NOT NULL,
        domain_key     TEXT,
        same_as        TEXT,
        confirmed_same INTEGER NOT NULL DEFAULT 0 CHECK (confirmed_same IN (0, 1)),
        found_at       TEXT NOT NULL,
        CHECK (confirmed_same = 0 OR same_as IS NOT NULL)
      ) STRICT;

      -- Which record of which directory belongs to which team.
      CREATE TABLE sightings (
        directory     TEXT NOT NULL,
        record        TEXT NOT NULL,
        prospect_id   TEXT NOT NULL REFERENCES pipeline(prospect_id),
        first_seen_at TEXT NOT NULL,
        PRIMARY KEY (directory, record)
      ) STRICT;

      -- Every change of a team's stage, with the products, facts and entries it rests on. Never what somebody wrote. detail_json is
      -- null after a request to forget. Decisions are made from the current entries again, not from here.
      CREATE TABLE pipeline_history (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        prospect_id TEXT NOT NULL REFERENCES pipeline(prospect_id),
        stage       TEXT NOT NULL CHECK (stage IN ('new','qualified','insufficient','rejected','possible_duplicate','closed')),
        product     TEXT,
        detail_json TEXT,
        run_id      TEXT,
        at          TEXT NOT NULL
      ) STRICT;
      CREATE INDEX history_by_team ON pipeline_history(prospect_id, id);
    `,
  },
  {
    version: 11,
    name: "delivery",
    sql: `
      -- What became of each order that a channel has accepted, as the channel last reported it. note is the channel's own text: only the
      -- owner reads it. problem says why the last question to the channel had no answer. Times are business time.
      CREATE TABLE deliveries (
        action_id   TEXT PRIMARY KEY REFERENCES action_ledger(action_id),
        prospect_id TEXT NOT NULL,
        product     TEXT NOT NULL,
        channel     TEXT NOT NULL,
        state       TEXT NOT NULL CHECK (state IN ('accepted','needs_documents','in_progress','owner_review','delivered','failed')),
        stage       TEXT,
        note        TEXT,
        release     TEXT,
        checks      INTEGER NOT NULL DEFAULT 0,
        problem     TEXT,
        checked_at  TEXT,
        changed_at  TEXT NOT NULL
      ) STRICT;
      CREATE INDEX deliveries_by_prospect ON deliveries(prospect_id);

      -- Every change of it. Append-only.
      CREATE TABLE delivery_history (
        id        INTEGER PRIMARY KEY AUTOINCREMENT,
        action_id TEXT NOT NULL REFERENCES deliveries(action_id),
        state     TEXT NOT NULL,
        stage     TEXT,
        at        TEXT NOT NULL
      ) STRICT;

      -- The queue of the channel manual-owner-review: orders that a person completes. The documents, the order and the report are emptied
      -- when the customer asks us to forget. report_sha256 is what the owner released, or has to name to release it.
      CREATE TABLE reviews (
        order_id       TEXT PRIMARY KEY,
        prospect_id    TEXT NOT NULL,
        order_json     TEXT,
        state          TEXT NOT NULL CHECK (state IN ('needs_documents','owner_review','delivered','failed')),
        documents_json TEXT,
        report         TEXT,
        report_sha256  TEXT,
        reason         TEXT,
        decided_by     TEXT,
        command_id     TEXT,
        received_at    TEXT NOT NULL,
        changed_at     TEXT NOT NULL,
        CHECK (state NOT IN ('delivered','failed') OR command_id IS NOT NULL),
        CHECK (state <> 'delivered' OR report_sha256 IS NOT NULL)
      ) STRICT;
    `,
  },
  {
    version: 12,
    name: "what the runtime tells the owner",
    sql: `
      CREATE TABLE owner_notices (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        ref         TEXT NOT NULL UNIQUE,
        kind        TEXT NOT NULL,
        prospect_id TEXT,
        text        TEXT NOT NULL,
        at          TEXT NOT NULL
      ) STRICT;
    `,
  },
  {
    version: 13,
    name: "the scheduler",
    sql: `
      -- What the scheduler has seen: the versions of the owner's records, and when the cycle began.
      CREATE TABLE schedule_state (name TEXT PRIMARY KEY, value TEXT NOT NULL, at TEXT NOT NULL) STRICT;

      -- Each look at the goal that found something new. run_id: the planning run it led to. null: no model was needed.
      CREATE TABLE heartbeats (
        id     INTEGER PRIMARY KEY AUTOINCREMENT,
        day    TEXT NOT NULL,
        digest TEXT NOT NULL,
        why    TEXT NOT NULL,
        run_id TEXT,
        at     TEXT NOT NULL,
        UNIQUE (day, digest)
      ) STRICT;

      -- What the lead expected to happen from made_at to until, and what came. baseline: how many there were at made_at. Business time can
      -- stand still, so moments alone do not tell what came first. expected and baseline are never changed.
      CREATE TABLE forecasts (
        week      INTEGER NOT NULL,
        measure   TEXT NOT NULL,
        expected  INTEGER NOT NULL CHECK (expected >= 0),
        baseline  INTEGER NOT NULL,
        actual    INTEGER,
        reason    TEXT,
        run_id    TEXT NOT NULL,
        made_at   TEXT NOT NULL,
        until     TEXT NOT NULL,
        scored_at TEXT,
        PRIMARY KEY (week, measure)
      ) STRICT;

      CREATE TABLE owner_reports (week INTEGER PRIMARY KEY, report_json TEXT NOT NULL, at TEXT NOT NULL) STRICT;

      -- 1: the job failed because its attempts were used up, not because it can never succeed.
      ALTER TABLE jobs ADD COLUMN exhausted INTEGER NOT NULL DEFAULT 0 CHECK (exhausted IN (0, 1));
    `,
  },
  {
    version: 14,
    name: "the circuit breaker of the model gateway",
    sql: `
      -- One row for each model that has failed, shared by all agents and processes. opened_at null: in use. Moments are real time.
      CREATE TABLE model_breakers (
        provider    TEXT NOT NULL,
        model       TEXT NOT NULL,
        failures    INTEGER NOT NULL,
        pauses      INTEGER NOT NULL DEFAULT 0,
        opened_at   TEXT,
        retry_at    TEXT,
        probe_call  INTEGER,
        probe_until TEXT,
        closed_at   TEXT,
        PRIMARY KEY (provider, model),
        CHECK ((opened_at IS NULL) = (retry_at IS NULL)),
        CHECK ((probe_call IS NULL) = (probe_until IS NULL))
      ) STRICT;
    `,
  },
  {
    version: 15,
    name: "acts in the market of a session",
    sql: `
      -- Built again, because SQLite cannot change a CHECK: "market" is new. Everything else is as before.
      CREATE TABLE action_ledger_new (
        action_id              TEXT PRIMARY KEY,
        kind                   TEXT NOT NULL CHECK (kind IN ('message','approval_request','pilot_order','market')),
        scope                  TEXT NOT NULL,
        business_key           TEXT NOT NULL,
        service                TEXT NOT NULL,
        payload_json           TEXT NOT NULL,
        request_sha256         TEXT NOT NULL,
        registry_versions_json TEXT NOT NULL,
        run_id                 TEXT NOT NULL REFERENCES runs(run_id),
        state                  TEXT NOT NULL CHECK (state IN ('pending','in_progress','succeeded','failed','uncertain','needs_owner')),
        attempts               INTEGER NOT NULL DEFAULT 0,
        first_dispatched_at    TEXT,
        last_dispatched_at     TEXT,
        lease_token            TEXT,
        external_id            TEXT,
        result_json            TEXT,
        last_error             TEXT,
        created_at             TEXT NOT NULL,
        updated_at             TEXT NOT NULL,
        basis_json             TEXT,
        first_sent_at          TEXT,
        last_sent_at           TEXT,
        UNIQUE (kind, scope, business_key),
        CHECK ((state = 'in_progress') = (lease_token IS NOT NULL)),
        CHECK (state = 'pending' OR attempts > 0)
      ) STRICT;
      INSERT INTO action_ledger_new (rowid, action_id, kind, scope, business_key, service, payload_json, request_sha256, registry_versions_json, run_id, state, attempts, first_dispatched_at, last_dispatched_at, lease_token, external_id, result_json, last_error, created_at, updated_at, basis_json, first_sent_at, last_sent_at)
        SELECT rowid, action_id, kind, scope, business_key, service, payload_json, request_sha256, registry_versions_json, run_id, state, attempts, first_dispatched_at, last_dispatched_at, lease_token, external_id, result_json, last_error, created_at, updated_at, basis_json, first_sent_at, last_sent_at FROM action_ledger;
      DROP TABLE action_ledger;
      ALTER TABLE action_ledger_new RENAME TO action_ledger;
      CREATE INDEX actions_by_state ON action_ledger(state);

      -- What the market of the current session has told us: its pages, people, customers and prices. Deleted with the session.
      CREATE TABLE market_facts (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, source TEXT NOT NULL, at TEXT NOT NULL) STRICT;
    `,
  },
];

export class MigrationError extends Error {}

/** Brings the database to the newest version. Returns the versions applied now. Nothing is applied when anything fails. */
export function migrate(db: Db, clock: Clock, migrations: readonly Migration[] = MIGRATIONS): number[] {
  // A table that others refer to can only be built again while SQLite does not follow the references. They are checked before the commit instead.
  db.exec("PRAGMA foreign_keys = OFF");
  try {
    return db.tx(() => apply(db, clock, migrations));
  } finally {
    db.exec("PRAGMA foreign_keys = ON");
  }
}

function apply(db: Db, clock: Clock, migrations: readonly Migration[]): number[] {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, sha256 TEXT NOT NULL, applied_at TEXT NOT NULL) STRICT");
  const applied = db.all<{ version: number; sha256: string }>("SELECT version, sha256 FROM schema_migrations ORDER BY version");
  for (const [index, row] of applied.entries()) {
    const known = migrations[index];
    if (known?.version !== row.version) throw new MigrationError(`the database has migration ${row.version}, which this code does not know; use the newer code`);
    if (sha256Hex(known.sql) !== row.sha256) throw new MigrationError(`migration ${row.version} was changed after it was applied; add a new migration instead`);
  }
  const now = migrations.slice(applied.length).map(({ version, name, sql }) => {
    db.exec(sql);
    db.run("INSERT INTO schema_migrations (version, name, sha256, applied_at) VALUES (?, ?, ?, ?)", version, name, sha256Hex(sql), clock().toISOString());
    return version;
  });
  if (now.length > 0 && db.get("PRAGMA foreign_key_check")) throw new MigrationError("a migration would leave rows that refer to nothing; nothing was changed");
  return now;
}
