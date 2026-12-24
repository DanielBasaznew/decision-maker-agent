import type { ActionRunner } from "../actions/runner.ts";
import type { ExternalService } from "../actions/service.ts";
import { Discovery, type Candidate, type NotReady, type OwnerQuestion } from "../discovery/discovery.ts";
import { OWNER_ANSWER_WORKFLOW } from "../discovery/intake.ts";
import { reviewCommand } from "../delivery/owner-review.ts";
import { checkSoon, type DeliveryTracking } from "../delivery/tracking.ts";
import { correct, corrections, type Correction } from "../schedule/corrections.ts";
import { currentWeek, forecastPlan } from "../schedule/progress.ts";
import type { OwnerReport } from "../schedule/report.ts";
import { Memory } from "../memory/memory.ts";
import type { Entry } from "../memory/schema.ts";
import type { Finding } from "../policy/decision.ts";
import { capacityKey, type PolicyGate } from "../policy/gate.ts";
import type { Registry } from "../registry/load.ts";
import { Sales, type AcceptedOffer, type SalesPlan } from "../sales/sales.ts";
import type { ActionRow, ActionState } from "../store/actions.ts";
import { approvalKey, type ApprovalState, type Proposal } from "../store/approvals.ts";
import type { Notice } from "../store/notices.ts";
import type { RunState } from "../store/queue.ts";
import type { Store } from "../store/store.ts";
import type { SwitchRow } from "../safety/kill-switch.ts";
import { errorMessage, fingerprint } from "../util.ts";
import { NotOwnerError, OwnerProof, type OwnerBoundary, type OwnerCommand } from "./boundary.ts";

export interface Answer { result: "done" | "repeated" | "refused"; note: string }

/** A question for the owner, with everything they decide about. approve and reject have to name approval and proposal_sha256. */
export interface OpenRequest {
  approval: string; proposal_sha256: string; proposal: Proposal; reasons: Finding[]; requested_at: string; expires_at: string;
  /** For an order: the whole message with which the customer accepted. Code has checked its wording; only a person can see what it means. */
  their_message?: string;
  /** What they have written since, oldest first. */
  later_messages?: string[];
}

export interface Status {
  /** The current simulation, if one has opened a session. world: why its address or token cannot be used, or null. */
  session: { run: string; state: string; virtual_now: string | null; world: string | null } | null;
  stop: SwitchRow | null;
  runs: Partial<Record<RunState, number>>;
  waiting_for: Record<string, number>;
  acts: Partial<Record<ActionState, number>>;
  approvals: Partial<Record<ApprovalState, number>>;
  /** Runs that ended without a result, with the acts they had carried out. redrive() continues one after the cause is repaired. */
  failed: { run: string; agent: string | null; prospect: string | null; why: string | null; done: number }[];
  /** Acts whose result is unknown. They are looked up or settled, and never sent again blindly. */
  unclear: { action: string; kind: string; scope: string; state: ActionState; why: string | null }[];
}

/**
 * Where the owner's commands arrive and where they see what is going on. A command takes effect once, in one transaction with
 * its entry in the log. Everything it can do is listed in boundary.ts, and nothing else in the program can do it.
 */
export class OwnerDesk {
  #store: Store;
  #registry: () => Registry;
  #boundary: OwnerBoundary;
  #gate: PolicyGate;
  #actions: ActionRunner;
  #tracking: DeliveryTracking;

  constructor(parts: { store: Store; registry: () => Registry; boundary: OwnerBoundary; gate: PolicyGate; actions: ActionRunner; tracking: DeliveryTracking }) {
    this.#store = parts.store;
    this.#registry = parts.registry;
    this.#boundary = parts.boundary;
    this.#gate = parts.gate;
    this.#actions = parts.actions;
    this.#tracking = parts.tracking;
  }

  /** Never throws for a wrong command: the sender gets the reason, and the log keeps the attempt. */
  receive(input: unknown): Answer {
    const { db } = this.#store;
    let hash = "unreadable";
    let command: OwnerCommand | undefined;
    try {
      hash = fingerprint(input);
      const verified = this.#boundary.verify(input);
      command = verified.command;
      this.#gate.refresh();
      return db.tx((): Answer => {
        const earlier = db.get<{ sha256: string }>("SELECT sha256 FROM owner_commands WHERE command_id = ? AND result = 'done'", command!.id);
        if (earlier && earlier.sha256 !== hash) throw new Error("this command ID was already used for another command");
        if (earlier) return this.#log(command, hash, { result: "repeated", note: "it already took effect; nothing was done again" });
        // Logged first, so that two processes cannot both carry it out.
        const answer = this.#log(command, hash, { result: "done", note: command!.name });
        this.#carryOut(verified.proof, command!);
        return answer;
      });
    } catch (error) {
      if (error instanceof NotOwnerError || command) return db.tx(() => this.#log(command, hash, { result: "refused", note: errorMessage(error).slice(0, 300) }));
      throw error;
    }
  }

  #carryOut(proof: OwnerProof, { name }: OwnerCommand): void {
    const { db, approvals, queue, killSwitch, actions } = this.#store;
    if (name === "approve" || name === "reject") {
      const { approval, proposal, reason } = OwnerProof.read(proof, name);
      const row = approvals.get(approval);
      if (row?.proposal_sha256 !== proposal) throw new Error("the request does not exist, or it is about another proposal");
      const by = { owner: proof.owner, commandId: proof.commandId, note: reason };
      if (!approvals.decide(approval, name === "approve" ? "approved" : "rejected", by, this.#registry().owner.limits.approval_valid_hours)) throw new Error(`the request is ${row.state}; it can no longer be decided this way`);
      queue.resume(approvalKey(approval));
    } else if (name === "stop") killSwitch.stop(proof.owner, OwnerProof.read(proof, name).reason, proof.commandId);
    else if (name === "resume") killSwitch.resume(proof);
    else if (name === "settle") this.#actions.resolve(proof);
    else if (name === "lift_opt_out") {
      const memory = new Memory(this.#store, this.#registry());
      memory.liftOptOut(proof);
      new Discovery(memory).sync(OwnerProof.read(proof, name).prospect);
    } else if (name === "answer") this.#answer(proof);
    else if (name === "correct") {
      queue.accept({ source: "owner", eventId: proof.commandId, kind: "owner_correction", payload: OwnerProof.read(proof, name) }, { workflow: OWNER_ANSWER_WORKFLOW, maxAttempts: 3 });
      correct(new Memory(this.#store, this.#registry()), proof);
    }
    else if (name === "duplicate") {
      const { prospect, same } = OwnerProof.read(proof, name);
      if (!this.#store.pipeline.decide(prospect, same)) throw new Error(`${prospect} is not a possible duplicate that waits for your answer`);
      new Discovery(new Memory(this.#store, this.#registry())).sync(prospect);
    }
    else if (name === "add_document" || name === "release_report" || name === "decline_order") checkSoon(this.#store, reviewCommand(this.#store, this.#registry(), proof, name), `owner:${proof.commandId}`);
    else if (name === "start_again") new Sales(new Memory(this.#store, this.#registry())).startAgain(proof);
    else if (name === "continue_run") queue.redrive(OwnerProof.read(proof, name).run);
    else {
      const { action, reason } = OwnerProof.read(proof, name);
      const order = actions.get(action);
      if (order?.kind !== "pilot_order" || order.state === "pending" || order.state === "failed") throw new Error("this is not a pilot that takes a place");
      const { changes } = db.run("INSERT OR IGNORE INTO closed_pilots (action_id, reason, closed_by, command_id, at) VALUES (?, ?, ?, ?, ?)", action, reason, proof.owner, proof.commandId, this.#store.clock().toISOString());
      if (changes === 0) throw new Error("this pilot is already closed");
      queue.resume(capacityKey((JSON.parse(order.payload_json) as { product: string }).product));
    }
  }

  #answer(proof: OwnerProof): void {
    const { question: id, answer } = OwnerProof.read(proof, "answer");
    const registry = this.#registry();
    const question = registry.discovery.owner_questions.find((entry) => entry.id === id)?.question;
    if (!question) throw new Error(`there is no question ${id}`);
    const event = { source: "owner", eventId: proof.commandId };
    this.#store.queue.accept({ ...event, kind: "owner_answer", payload: { question: id, answer } }, { workflow: OWNER_ANSWER_WORKFLOW, maxAttempts: 3 });
    const memory = new Memory(this.#store, registry);
    const old = (memory.entries({ kinds: ["owner_answer"] }) as Entry<"owner_answer">[]).find(({ key }) => key === id);
    memory.write({ kind: "owner_answer", key: id, value: { question, answer }, source: { event }, confidence: "confirmed", ...(old ? { replaces: old.id } : {}) }, { by: proof.owner, prospect: null });
  }

  #log(command: OwnerCommand | undefined, hash: string, answer: Answer): Answer {
    this.#store.db.run("INSERT INTO owner_commands (command_id, sha256, name, result, note, at) VALUES (?, ?, ?, ?, ?, ?)",
      command?.id ?? null, hash, command?.name ?? null, answer.result, answer.note, this.#store.wall().toISOString());
    return answer;
  }

  // ---- Reading. All of it works while the kill switch is on. --------------------------------------

  /** What waits for a decision, oldest first. */
  requests(): OpenRequest[] {
    return this.#store.approvals.inState("pending").filter((row) => row.proposal_json !== null && !this.#store.approvals.isExpired(row)).map((row) => ({
      approval: row.approval_id, proposal_sha256: row.proposal_sha256, proposal: JSON.parse(row.proposal_json!) as Proposal, reasons: JSON.parse(row.reasons_json) as Finding[],
      requested_at: row.requested_at, expires_at: row.expires_at, ...this.#theirMessage(JSON.parse(row.proposal_json!) as Proposal),
    }));
  }

  #theirMessage({ kind, scope, occasion }: Proposal): { their_message?: string; later_messages?: string[] } {
    if (kind !== "pilot_order") return {};
    const event = this.#store.db.get<{ text: string }>("SELECT payload_json ->> '$.text' AS text FROM inbound_events WHERE source || '/' || event_id = ?", occasion);
    if (!event) return {};
    const [source, ...id] = occasion.split("/");
    const later = new Memory(this.#store, this.#registry()).messagesSince(scope, { source: source!, eventId: id.join("/") });
    return { their_message: event.text, ...(later.length > 0 ? { later_messages: later } : {}) };
  }

  /** Every order that was placed and how it stands, the reports to read, and accepted offers that cannot be ordered now. */
  deliveries() {
    const { deliveries, reviews } = this.#store;
    return {
      orders: deliveries.all().map((row) => ({ ...row, history: deliveries.history(row.action_id) })),
      reviews: reviews.all().map((row) => ({ order: row.order_id, prospect: row.prospect_id, state: row.state, documents: reviews.documents(row).map(({ name, sha256 }) => ({ name, sha256 })), report: row.report, report_sha256: row.report_sha256, reason: row.reason, decided_by: row.decided_by })),
      cannot_be_ordered_now: this.#tracking.waiting(),
    };
  }

  /** What the runtime reports without being asked, such as a delivery that failed. */
  reported(): Notice[] { return this.#store.notices.all(); }

  /** Acts at the level "act and notify", and requests that wait for a free place. */
  notices(): { run: string; at: string; detail: Record<string, unknown> }[] {
    return this.#store.db.all<{ run_id: string; business_at: string; detail_json: string }>("SELECT run_id, business_at, detail_json FROM trace_steps WHERE detail_json ->> '$.notify' = 1 ORDER BY id")
      .map(({ run_id, business_at, detail_json }) => ({ run: run_id, at: business_at, detail: JSON.parse(detail_json) as Record<string, unknown> }));
  }

  /** What was found and what it means: the plan, the teams that may be written to, why the others may not, and the questions for the owner. */
  pipeline(): { plan: SalesPlan; accepted_offers: AcceptedOffer[]; ready_for_outreach: Candidate[]; not_ready: NotReady[]; questions: OwnerQuestion[] } {
    const memory = new Memory(this.#store, this.#registry());
    const [discovery, sales] = [new Discovery(memory), new Sales(memory)];
    return { plan: sales.plan(), accepted_offers: sales.accepted(), ready_for_outreach: discovery.readyForOutreach(), not_ready: discovery.notReady(), questions: discovery.ownerQuestions() };
  }

  /** What starts by itself, and when: work planned for a business time, and runs that wait for a real one. */
  schedule() {
    const { db, schedule, clock, timeIsKnown } = this.#store;
    const memory = new Memory(this.#store, this.#registry());
    return {
      business_time: clock().toISOString(), time_is_known: timeIsKnown(), cycle_start: schedule.seen("cycle_start") ?? null, week: currentWeek(memory) ?? null,
      planned: db.all("SELECT r.workflow AS what, r.prospect_id AS prospect, j.due_at AS at FROM jobs j JOIN runs r USING (run_id) WHERE j.state = 'pending' AND j.due_at > ? ORDER BY j.due_at, j.id", clock().toISOString()),
      paused_until: db.all("SELECT r.run_id AS run, r.waiting_for, j.run_after AS real_time FROM jobs j JOIN runs r USING (run_id) WHERE j.state = 'pending' AND r.state = 'waiting' ORDER BY j.run_after"),
      heartbeats_today: schedule.heartbeats(clock().toISOString().slice(0, 10)),
      forecast: forecastPlan(memory),
    };
  }

  /** The report about a week, or the newest one. */
  weekly(week?: number): OwnerReport | undefined { return this.#store.schedule.lastReport<OwnerReport>(week); }

  /** What the owner wants the agents to do differently, as it holds now. */
  corrections(): Correction[] { return corrections(new Memory(this.#store, this.#registry())); }

  status(): Status {
    const { db, killSwitch, actions, sessions } = this.#store;
    const session = sessions.current();
    const count = <K extends string>(sql: string) => Object.fromEntries(db.all<{ name: K; n: number }>(sql).map(({ name, n }) => [name, n])) as Record<K, number>;
    return {
      session: session ? { run: session.run_id, state: session.state, virtual_now: session.virtual_now, world: session.world_problem } : null,
      stop: killSwitch.current() ?? null,
      runs: count<RunState>("SELECT state AS name, COUNT(*) AS n FROM runs GROUP BY state"),
      waiting_for: count("SELECT waiting_for AS name, COUNT(*) AS n FROM runs WHERE state = 'waiting' GROUP BY waiting_for"),
      acts: count<ActionState>("SELECT state AS name, COUNT(*) AS n FROM action_ledger GROUP BY state"),
      approvals: count<ApprovalState>("SELECT state AS name, COUNT(*) AS n FROM approvals GROUP BY state"),
      failed: db.all(
        `SELECT r.run_id AS run, a.agent_id AS agent, a.prospect_id AS prospect, r.last_error AS why,
           (SELECT COUNT(*) FROM action_ledger l WHERE l.run_id = r.run_id AND l.state = 'succeeded') AS done
         FROM runs r LEFT JOIN agent_runs a USING (run_id) WHERE r.state = 'failed' ORDER BY r.updated_at, r.run_id`),
      unclear: actions.inState("in_progress", "uncertain", "needs_owner").map(({ action_id, kind, scope, state, last_error }) => ({ action: action_id, kind, scope, state, why: last_error })),
    };
  }

  /** Asks the service what became of an unclear act. It sends nothing. */
  lookUp(action: string, service: ExternalService): Promise<ActionRow> {
    return this.#actions.lookUp(action, service);
  }
}
