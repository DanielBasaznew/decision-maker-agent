import { MARKET_SOURCE, MARKET_WORKFLOW } from "../jobs/market.ts";
import type { WorkLoop } from "../jobs/loop.ts";
import { isSecretName, REDACTED, type Logger } from "../log.ts";
import type { Registry } from "../registry/load.ts";
import { shapeOf } from "../relay/items.ts";
import type { SecretBox } from "../secrets.ts";
import type { AnsweredTool, SessionRow } from "../store/sessions.ts";
import type { Store } from "../store/store.ts";
import { errorMessage } from "../util.ts";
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
  /** Told when a session has opened whose world can be reached. It is not waited for. */
  onWorld?: (world: { runId: string; url: string; token: string }) => void;
  /** Told about each call after its answer is settled, also when it was refused. It may not throw. */
  onCall?: (call: { tool: string; arguments: unknown; runId: string | null; answer?: Record<string, unknown>; refused?: string }) => void;
}

/** What the transport knows about a call. runId: the run its envelope names. deadline: real time in milliseconds. */
export interface CallInfo { runId?: string | null; deadline?: number | undefined }

/** How long a call waits for the current job to end. A job stops within about 0.2 s, unless a service does not answer. */
const HOLD_MS = 5_000;
/** Work that goes on this soon is not over, such as another try after a short outage or a look at an approval. */
const SOON_MS = 10_000;

/**
 * The five tools of the operator contract, for any transport. Each one only writes to our own database and answers; the work
 * itself is done by the loop afterwards. What a call did and its answer are saved in one transaction.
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
    this.#last = next.catch(() => undefined);
    return next;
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
