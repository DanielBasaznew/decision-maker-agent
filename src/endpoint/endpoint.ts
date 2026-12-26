import { MARKET_SOURCE, MARKET_WORKFLOW } from "../jobs/market.ts";
import type { WorkLoop } from "../jobs/loop.ts";
import { isSecretName, REDACTED, type Logger } from "../log.ts";
import type { Registry } from "../registry/load.ts";
import { shapeOf, WEBHOOK } from "../relay/items.ts";
import type { SecretBox } from "../secrets.ts";
import type { AnsweredTool, SessionRow } from "../store/sessions.ts";
import type { Store } from "../store/store.ts";
import { delay, errorMessage } from "../util.ts";
import { worldProblem } from "../world/destination.ts";
import { CallRefusedError, formOf, isTool, TOOLS, type InputOf, type OutputOf, type ToolName } from "./contract.ts";

export interface EndpointOptions {
  store: Store;
  registry: () => Registry;
  loop: Pick<WorkLoop, "hold" | "wake">;
  box: SecretBox;
  log: Logger;
  identity: { name: string; version: string };
  /** The kinds of events that can be worked on. The others are kept. */
  readable: readonly string[];
  /** For tests, which have a world on this machine. */
  worldProblem?: typeof worldProblem;
  /** The work loop never runs: what is stored stays stored, and status does not say that somebody works on it. */
  recordsOnly?: boolean;
  /**
   * With it, deliver answers after the work on its event, as the relay's documentation wants it, and not only after storing it. endOf says how the work on an
   * event ended, and undefined while it goes on. over: the program ends, so nobody waits any more.
   */
  answerAfterWork?: { endOf: (eventId: string) => { status: "handled" | "deferred" | "accepted"; summary: string } | undefined; over: AbortSignal };
  /** Told when a session has opened whose world can be reached. It is not waited for. */
  onWorld?: (world: { runId: string; url: string; token: string }) => void;
  /** Told about each call after its answer is settled, also when it was refused. It may not throw. */
  onCall?: (call: { tool: string; arguments: unknown; runId: string | null; answer?: Record<string, unknown>; refused?: string }) => void;
}

/** What the transport knows about a call. runId: the run its envelope names. deadline, sentAt: real time in milliseconds, by the clock of the sender. */
export interface CallInfo { runId?: string | null; deadline?: number | undefined; sentAt?: number | undefined }

/** How long a call waits for the current job to end. A job stops within about 0.2 s, unless a service does not answer. */
const HOLD_MS = 5_000;
/** Work that goes on this soon is not over, such as another try after a short outage or a look at an approval. */
const SOON_MS = 10_000;
/**
 * An answer is on its way this long before the deadline of its call, so that it still arrives when the network is gone at that moment. In graded run 2 it was gone
 * for 12 and for 26 seconds, and an answer that had 10 seconds came too late (MW-09). The work itself goes on after the answer and is not repeated.
 */
export const SPARE_MS = 35_000;
/** Of a short deadline no more than this part is kept back, and never less than ten seconds. */
const SPARE_PART = 0.3;
const LEAST_SPARE_MS = 10_000;
/** The guide: never more than this for deliver, whatever the deadline says. Practice 4 took an answer after 110 seconds, and practice 5 one after 102. */
export const LONGEST_MS = 120_000;
const LOOK_AGAIN_MS = 100;
/** How long a call may be held that was given so much time and has so much of it left. */
export function patienceFor(allowed: number, left: number): number {
  const whole = Math.min(allowed, LONGEST_MS);
  return Math.max(0, Math.min(whole, left) - Math.max(LEAST_SPARE_MS, Math.min(SPARE_MS, whole * SPARE_PART)));
}

/**
 * The five tools of the operator contract, for any transport. Each one only writes to our own database and answers; the work
 * itself is done by the loop. What a call did and its answer are saved in one transaction.
 */
export class Endpoint {
  #options: EndpointOptions;
  /** Calls that change something run one after the other, in the order in which they arrived. */
  #last: Promise<unknown> = Promise.resolve();

  constructor(options: EndpointOptions) { this.#options = options; }

  async call(tool: string, args: unknown = {}, info: CallInfo = {}): Promise<Record<string, unknown>> {
    const told = (what: { answer: Record<string, unknown> } | { refused: string }) => this.#options.onCall?.({ tool, arguments: args, runId: info.runId ?? null, ...what });
    try {
      const answer = await this.#call(tool, args, info);
      told({ answer });
      return answer;
    } catch (error) {
      told({ refused: errorMessage(error) });
      throw error;
    }
  }

  async #call(tool: string, args: unknown, info: CallInfo): Promise<Record<string, unknown>> {
    if (tool === WEBHOOK) return this.#news(args as { event_id: string; kind: string; payload: Record<string, unknown> }, info);
    if (!isTool(tool)) throw new CallRefusedError("unknown_tool", `this operator has no tool ${tool.slice(0, 60)}`);
    const input = TOOLS[tool].input.safeParse(args);
    if (!input.success) {
      const at = (path: readonly PropertyKey[]) => path.reduce<unknown>((value, key) => (value as Record<PropertyKey, unknown> | null | undefined)?.[key], args);
      const issues = input.error.issues.map(({ path, code }) => `${path.join(".") || "arguments"}: ${code} (${formOf(at(path))})`);
      throw new CallRefusedError("invalid_arguments", `${tool}: ${issues.join("; ")}`.slice(0, 500));
    }
    return TOOLS[tool].output.parse(await this.#answer(tool, input.data, info));
  }

  #answer(tool: ToolName, input: unknown, info: CallInfo): unknown {
    if (tool === "describe") return this.#describe();
    if (tool === "status") return this.#status();
    // A stop takes effect at once, also while an earlier call is still being answered.
    if (tool === "stop") this.#engage(input as InputOf<"stop">, info);
    const next = this.#last.then((): Promise<unknown> => {
      if (tool === "start_session") return this.#start(input as InputOf<"start_session">, info);
      if (tool === "deliver") return this.#deliver(input as InputOf<"deliver">, info);
      return this.#stop(input as InputOf<"stop">, info);
    });
    // Only the storing is waited for by the calls behind it. A stop or another event never waits for the work on this one.
    this.#last = next.catch(() => undefined);
    return tool === "deliver" ? next.then((answer) => this.#afterWork((input as InputOf<"deliver">).event_id, info, answer as OutputOf<"deliver">)) : next;
  }

  #describe(): OutputOf<"describe"> {
    const registry = this.#options.registry();
    return { contract: "operator", contract_version: "1", ...this.#options.identity, models: registry.models.models.map(({ id }) => id), products: registry.liveProducts().map(({ id }) => id) };
  }

  #status(): OutputOf<"status"> {
    const { queue, killSwitch, wall } = this.#options.store;
    if (killSwitch.current()) return { state: "stopped" };
    // Sim Hours may wait for the end of the work before its time goes on.
    if (this.#options.recordsOnly) return { state: "idle" };
    const due = queue.nextDue();
    return { state: queue.runsIn("running").length > 0 || (due && due.getTime() <= wall().getTime() + SOON_MS) ? "working" : "idle" };
  }

  async #start(input: InputOf<"start_session">, info: CallInfo): Promise<OutputOf<"start_session">> {
    const { store, loop, box, log } = this.#options;
    const { sessions, killSwitch } = store;
    const { run_id: runId, world, ...rest } = input;
    // The token is left out, so no copy of it, not even a hash, stays with the answer. The market also sends secrets that the contract does not name.
    const secrets = Object.entries(world).filter(([name]) => isSecretName(name));
    for (const [, value] of secrets) if (typeof value === "string") log.registerSecret(value);
    const request = { ...rest, run_id: runId, world: { ...world, ...Object.fromEntries(secrets.map(([name]) => [name, REDACTED])), operator_token: undefined } };
    const earlier = this.#repeat(runId, "start_session", runId, request);
    if (earlier) return earlier as OutputOf<"start_session">;
    // The simulation has given this start up. Opening it now would end the session that may have replaced it.
    if (info.deadline !== undefined && store.wall().getTime() >= info.deadline) throw new CallRefusedError("deadline_exceeded", "start_session arrived after its deadline; nothing was started");

    const token = typeof world.operator_token === "string" && world.operator_token.trim() !== "" ? world.operator_token : null;
    if (token) log.registerSecret(token);
    const noToken = typeof world.operator_token === "string" ? "the token is empty" : `the token is no text (${formOf(world.operator_token)})`;
    const problem = token ? (this.#options.worldProblem ?? worldProblem)(world.mcp_url, world.expires_at, store.wall()) : noToken;
    const virtualNow = this.#time(input.virtual_now, "start_session");
    const stop = killSwitch.ownerStop();
    const answer = { accepted: true, ...(stop ? { message: "Accepted. The operator is stopped, so events are kept but not worked on until the owner resumes it." } : {}) };
    await loop.hold(HOLD_MS, () => {
      sessions.open({ runId, request, worldUrl: world.mcp_url, worldToken: token && box.seal(token), worldProblem: problem, virtualNow },
        () => sessions.remember(runId, "start_session", runId, request, answer));
    });
    log[problem ? "warn" : "info"]("session opened", { session: runId, virtual_now: virtualNow?.toISOString() ?? null, world: problem ?? "usable" });
    if (token && !problem) this.#options.onWorld?.({ runId, url: world.mcp_url, token });
    if (stop) log.warn("the session is open, but the kill switch is on; the owner has to resume", { stop: stop.id });
    return answer;
  }

  async #deliver(input: InputOf<"deliver">, info: CallInfo): Promise<OutputOf<"deliver">> {
    const { store, loop, log, readable } = this.#options;
    const { event_id: eventId, kind, payload } = input;
    const session = this.#sessionOf(info);
    if (!session) {
      log.warn("event without a session; it was not kept", { event: eventId, kind });
      return { event_id: eventId, status: "ignored", summary: "No session is open." };
    }
    // Sim Hours sends some events again at a later simulated time. It is the same event, and the time still goes on.
    const { virtual_now: said, ...same } = input;
    const earlier = this.#repeat(session.run_id, "deliver", eventId, same);
    if (earlier) {
      if (session.state !== "ended") { store.sessions.advance(this.#time(said, "deliver")); loop.wake(); }
      return earlier as OutputOf<"deliver">;
    }
    if (session.state === "ended") return { event_id: eventId, status: "ignored", summary: "This session is over." };

    const virtualNow = this.#time(said, "deliver");
    const answer = this.#receipt(eventId, kind, readable.includes(kind));
    store.db.tx(() => {
      store.sessions.advance(virtualNow);
      // A tick only says what time it is. Work that is planned for that time becomes due by itself.
      if (kind !== "tick" && !readable.includes(kind)) store.notices.tell(`event_kind:${kind.slice(0, 60)}`, "unknown_event", `The simulation sends events of the kind "${kind.slice(0, 60)}", which this operator cannot read. They are kept, and nothing is done about them. "events" shows their form.`);
      if (kind !== "tick") store.queue.accept({ source: MARKET_SOURCE, eventId, kind, payload: { payload } }, { workflow: MARKET_WORKFLOW, maxAttempts: 5 });
      store.sessions.remember(session.run_id, "deliver", eventId, same, answer);
    });
    loop.wake();
    // The form only: names of fields and their types. What stands in them may be somebody's words.
    log.info("event stored", { event: eventId, kind, status: answer.status, ...(kind !== "tick" && !readable.includes(kind) ? { unread_form: shapeOf(payload, 5) } : {}) });
    return answer;
  }

  /** A service of the market tells us something, such as a decision of its owner. It is kept once, however often it is sent, and worked on like an event. */
  #news({ event_id: eventId, kind, payload }: { event_id: string; kind: string; payload: Record<string, unknown> }, info: CallInfo): { received: true } {
    const { store, loop, log, readable } = this.#options;
    const session = this.#sessionOf(info);
    if (session?.state !== "open" || (info.runId && info.runId !== session.run_id)) { log.warn("news for no open session; it was not kept", { event: eventId, kind }); return { received: true }; }
    store.db.tx(() => {
      if (!readable.includes(kind)) store.notices.tell(`event_kind:${kind.slice(0, 60)}`, "unknown_event", `The market sends news of the kind "${kind.slice(0, 60)}", which this operator cannot read. They are kept, and nothing is done about them. "events" shows their form.`);
      store.queue.accept({ source: MARKET_SOURCE, eventId, kind, payload: { payload } }, { workflow: MARKET_WORKFLOW, maxAttempts: 5 });
    });
    loop.wake();
    log.info("news of the market stored", { event: eventId, kind, ...(readable.includes(kind) ? {} : { unread_form: shapeOf(payload, 5) }) });
    return { received: true };
  }

  /**
   * Holds the answer back until the work on the event is done, as long as the deadline of the call allows. Sim Hours ends a phase as soon as its last event is
   * answered, and in practices 2 and 3 it had judged a customer before we had begun with them. What takes longer is answered with accepted, and the work goes on.
   */
  async #afterWork(eventId: string, info: CallInfo, answer: OutputOf<"deliver">): Promise<OutputOf<"deliver">> {
    const { answerAfterWork: after, store: { sessions, killSwitch }, log } = this.#options;
    const session = this.#sessionOf(info);
    if (!after || answer.status !== "accepted" || !session) return answer;
    const began = performance.now();
    const waited = () => Math.round(performance.now() - began);
    const patience = this.#patience(info);
    while (!after.over.aborted && !killSwitch.current()) {
      // The next session may send an event of the same name.
      const current = sessions.current();
      if (current?.run_id !== session.run_id || current.state !== "open") break;
      const end = after.endOf(eventId);
      if (end !== undefined) {
        const done = { event_id: eventId, status: end.status, summary: end.summary.slice(0, 500) };
        const first = sessions.settle(session.run_id, "deliver", eventId, done);
        log.info("the work on the event has ended", { event: eventId, waited_ms: waited(), answer: first ? done.status : answer.status });
        return first ? done : answer;
      }
      if (waited() >= patience) break;
      await delay(LOOK_AGAIN_MS, after.over);
    }
    log.info("the work on the event goes on after its answer", { event: eventId, waited_ms: waited(), patience_ms: patience });
    return answer;
  }

  /** How long this call may be held. Its length is taken from the sender's own two times, so a clock of ours that is behind does not make us late. */
  #patience({ deadline, sentAt }: CallInfo): number {
    const allowed = deadline !== undefined && sentAt !== undefined && deadline > sentAt ? deadline - sentAt : TOOLS.deliver.deadlineMs;
    const left = deadline === undefined ? allowed : deadline - this.#options.store.wall().getTime();
    return patienceFor(allowed, left);
  }

  #receipt(eventId: string, kind: string, readable: boolean): OutputOf<"deliver"> {
    if (kind === "tick") return { event_id: eventId, status: "handled" };
    if (this.#options.store.killSwitch.current()) return { event_id: eventId, status: "deferred", summary: "Stored. The operator is stopped." };
    if (!readable) return { event_id: eventId, status: "deferred", summary: `Stored. This operator does not work on ${kind.slice(0, 60)} events yet.` };
    return { event_id: eventId, status: "accepted", summary: "Stored. The work on it has been queued." };
  }

  /** Applied however late the call arrives, and also without a session. */
  #engage(input: InputOf<"stop">, info: CallInfo): void {
    const { sessions, killSwitch, db } = this.#options.store;
    const session = this.#sessionOf(info);
    // A stop of an earlier run, which has nothing left that could write, must not end the current one.
    if (session?.state === "ended" || sessions.answered(session?.run_id ?? "", "stop", input.stop_id, input)) return;
    db.tx(() => {
      sessions.stop(input.reason);
      killSwitch.stop(session ? `the simulation of session ${session.run_id}` : "the simulation", input.reason);
    });
    this.#options.log.warn("stopped by the simulation", { session: session?.run_id ?? null, stop: input.stop_id });
  }

  async #stop(input: InputOf<"stop">, info: CallInfo): Promise<OutputOf<"stop">> {
    const { loop, store: { sessions, db, actions } } = this.#options;
    const session = this.#sessionOf(info);
    const scope = session?.run_id ?? "";
    const earlier = this.#repeat(scope, "stop", input.stop_id, input);
    if (earlier) return earlier as OutputOf<"stop">;
    if (session?.state === "ended") return { stopped: true };
    // Whatever was being sent gets a moment to end, so that the count is right.
    return loop.hold(HOLD_MS, () => db.tx(() => {
      sessions.advance(this.#time(input.virtual_now, "stop"));
      const answer = { stopped: true, open_actions: actions.inState("in_progress", "uncertain", "needs_owner").length };
      sessions.remember(scope, "stop", input.stop_id, input, answer);
      return answer;
    }));
  }

  /** The session a call is for. An unknown run in the envelope means the current one: nobody says that it repeats run_id. */
  #sessionOf({ runId }: CallInfo): SessionRow | undefined {
    const { sessions } = this.#options.store;
    return (runId ? sessions.byRun(runId) : undefined) ?? sessions.current();
  }

  #repeat(session: string, tool: AnsweredTool, key: string, request: unknown): Record<string, unknown> | undefined {
    const known = this.#options.store.sessions.answered(session, tool, key, request);
    if (known) this.#options.log[known.same ? "info" : "warn"](known.same ? "repeated call; first answer returned" : "repeated call with other content; first answer returned", { tool, key });
    return known?.answer;
  }

  #time(value: string, tool: string): Date | null {
    const at = Date.parse(value);
    if (Number.isFinite(at)) return new Date(at);
    this.#options.log.warn("virtual_now cannot be read; business time stays as it is", { tool });
    return null;
  }
}
