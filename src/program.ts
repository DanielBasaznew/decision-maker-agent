import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { AddressInfo } from "node:net";
import type { Config, EndpointConfig } from "./config.ts";
import { READERS } from "./market/knowledge.ts";
import { endOfWork } from "./market/report.ts";
import type { MarketParts } from "./market/work.ts";
import { byName, type Channels } from "./delivery/channel.ts";
import { FactoryChannel } from "./delivery/factory.ts";
import { OwnerReviewChannel } from "./delivery/owner-review.ts";
import { Endpoint } from "./endpoint/endpoint.ts";
import { createFrontDoor } from "./endpoint/front-door.ts";
import { Reception } from "./endpoint/reception.ts";
import { appendLine, CALLS, evidenceDir, READS, snapshotWeek, writeJson } from "./ops/evidence.ts";
import { gitSha, PULSE_MS, writePulse, type Pulse } from "./ops/health.ts";
import { PermanentError } from "./errors.ts";
import { WorkLoop } from "./jobs/loop.ts";
import type { EventReader } from "./jobs/market.ts";
import { redact, type Logger } from "./log.ts";
import type { Transport } from "./model/types.ts";
import { assembleOperator, type Operator } from "./operator.ts";
import { checkPolicy } from "./policy/decision.ts";
import { registryReader, type Registry } from "./registry/load.ts";
import { RelayConnection } from "./relay/connection.ts";
import { RelayWorker } from "./relay/worker.ts";
import { localKey, SecretBox } from "./secrets.ts";
import { openLocalServices, SERVICE_NAMES, type Services } from "./services/local.ts";
import { Store } from "./store/store.ts";
import { describeWorldPatiently } from "./world/catalogue.ts";
import { worldProblem } from "./world/destination.ts";
import { coreTools } from "./tools/core.ts";
import { pilotTools } from "./tools/pilot.ts";
import { salesTools } from "./tools/sales.ts";

/** Without DMA_OPERATOR_MODEL=on there is no way to send a request. */
const NO_MODEL: Transport = {
  external: false,
  send: async () => { throw new PermanentError("this program may not send requests to a model (DMA_OPERATOR_MODEL is off)"); },
};

export interface ProgramOptions {
  readers?: Readonly<Record<string, EventReader>>;
  /** Default: none, so nothing is sent to a model. */
  transport?: Transport;
  /** Only records what Sim Hours sends and which tools its world offers. The work loop does not begin, so there is no agent, plan, act or model request. */
  capture?: boolean;
  /** Works in the market of the session (src/market/), and not on our own business. */
  market?: boolean;
  /** The approval of its owner counts for people whom their brief wants to be asked and who cannot be reached. Default: no. */
  ownerStandsIn?: boolean;
  /** For tests, which have no world. */
  describeWorld?: typeof describeWorldPatiently;
  /** For tests, which have a world on this machine. */
  worldProblem?: typeof worldProblem;
}

export interface OpenOperator { store: Store; registry: () => Registry; services: Services; channels: Channels; operator: Operator; close: () => void }

/** The operator on the state in this folder, with local services only. The endpoint and the owner's command line both use it. */
export function openOperator({ stateDir, registryDir }: Pick<Config, "stateDir" | "registryDir">, log: Logger, { readers = {}, transport = NO_MODEL, market = false, ownerStandsIn = false, worldProblem: problem = worldProblem }: ProgramOptions = {}): OpenOperator {
  const registry = registryReader(registryDir);
  checkPolicy(registry());
  const ownerKey = localKey(stateDir, "owner");
  log.registerSecret(ownerKey);
  const store = Store.forMarket(join(stateDir, "operator.db"));
  const { services, close } = openLocalServices(stateDir, () => store.sessions.current()?.run_id ?? "");
  // The harness is not connected: Sim Hours has given us no access to a world for an order (src/delivery/README.md).
  const channels = byName(new FactoryChannel({ access: () => null, clock: store.clock, wall: store.wall }), new OwnerReviewChannel(store));
  const operator = assembleOperator({ store, registry, tools: [...coreTools(services), ...salesTools(services), ...pilotTools(services, channels)], sandbox: [...SERVICE_NAMES, ...Object.keys(channels)], channels, transport, ownerKey, log, readers, ...(market ? { market: { ...marketOf(store, stateDir, log, problem), ownerStandsIn } } : {}),
    onWeekOver: (week) => { if (snapshotWeek(store, registry(), stateDir, week)) log.info("the memory of the week is kept", { week }); } });
  return { store, registry, services, channels, operator, close: () => { store.close(); close(); } };
}

/** The world of the open session for the desk of the market, as long as its token can be used. What it answers to reads is kept as evidence. */
function marketOf(store: Store, stateDir: string, log: Logger, problem: typeof worldProblem): Pick<MarketParts, "access" | "onRead"> {
  const box = new SecretBox(localKey(stateDir, "state"));
  return {
    access: () => {
      const session = store.sessions.current();
      if (session?.state !== "open" || !session.world_token || session.world_problem !== null || problem(session.world_url, expiryOf(session.request_json), store.wall())) return null;
      const token = box.open(session.world_token);
      log.registerSecret(token);
      return { session: session.run_id, url: session.world_url, token };
    },
    onRead: (read) => {
      try { appendLine(join(evidenceDir(stateDir, store.sessions.current()?.run_id ?? ""), READS), redact({ at: new Date().toISOString(), ...read }, log.secrets)); } catch (error) { log.warn("an answer of the market could not be kept as evidence", { error }); }
    },
  };
}

export interface RunningEndpoint { endpoint: Endpoint; address: string; stop: () => Promise<void> }

/** Customers of a market are worked on side by side: a person there may take 45 seconds for an answer, or give none. */
const MARKET_AT_ONCE = 4;

/** Starts the endpoint. It answers the operator contract over one transport and works on what it was given. */
export async function startEndpoint(config: Config, transport: EndpointConfig, log: Logger, options: ProgramOptions = {}): Promise<RunningEndpoint> {
  const unlock = lock(config.stateDir);
  const { store, registry, operator, close } = openOperator(config, log, options);
  const stateKey = localKey(config.stateDir, "state");
  log.registerSecret(stateKey);
  const box = new SecretBox(stateKey);
  const { name, version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { name: string; version: string };
  const identity = { name, version };
  const { capture = false, market = false } = options;
  const loop = new WorkLoop({ runNext: (signal) => operator.runNext(signal), nextDue: () => store.queue.nextDue(), now: store.wall, log, atOnce: market ? MARKET_AT_ONCE : 1 });
  const problemOf = options.worldProblem ?? worldProblem;
  const over = new AbortController();
  const recordWorld = async ({ runId, url, token }: { runId: string; url: string; token: string }): Promise<void> => {
    const world = await (options.describeWorld ?? describeWorldPatiently)({ url, token }, { stop: over.signal, failed: (error, last) => log.warn(`the tools of the world could not be listed; ${last ? "that was the last try, and a restart tries again" : "it is tried again"}`, { session: runId, error }) });
    if (!world) return;
    writeJson(worldFile(runId), { session: runId, read_at: new Date().toISOString(), note: "Listed only. No tool was called.", ...(JSON.parse(log.scrub(JSON.stringify(world))) as object) });
    log.info("the tools of the world are recorded; none was called", { session: runId, tools: world.tools.map((tool) => tool.name) });
  };
  const worldFile = (runId: string) => join(evidenceDir(config.stateDir, runId), "world-tools.json");
  const onWorld = (world: { runId: string; url: string; token: string }) => { recordWorld(world).catch((error: unknown) => log.warn("the tools of the world could not be recorded", { session: world.runId, error })); };
  const endpoint = new Endpoint({ store, registry, loop, box, log, identity, readable: capture ? [] : Object.keys({ ...options.readers, ...(market ? READERS : {}) }), onWorld, worldProblem: problemOf, recordsOnly: capture, ...(market ? { answerAfterWork: { endOf: (eventId: string) => endOfWork(store, eventId), over: over.signal } } : {}), ...(capture ? { onCall: ({ runId, ...call }) => {
    try {
      const session = store.sessions.byRun(runId ?? "")?.run_id ?? store.sessions.current()?.run_id ?? "before-any";
      appendLine(join(evidenceDir(config.stateDir, session), CALLS), redact({ at: new Date().toISOString(), envelope_run: runId, ...call }, log.secrets));
    } catch (error) { log.error("a call could not be recorded", { tool: call.tool, error }); }
  } } : {}) });
  const reception = new Reception({ store, endpoint, box, log });
  const stop = store.killSwitch.current();
  if (stop) log.warn("the kill switch is on: events are kept and nothing is worked on", { by: stop.set_by, reason: stop.reason });

  let relayStatus: () => Pulse["relay"] = () => null;
  let address: string;
  let hangUp: () => Promise<void>;
  if (transport.transport === "relay") {
    const connection = new RelayConnection(transport.url, transport.key, log);
    const relay = new RelayWorker({ connection, inbox: store.inbox, reception, log });
    relay.start();
    relayStatus = () => relay.status();
    address = transport.url;
    hangUp = () => relay.stop();
  } else {
    const server = createFrontDoor({ key: transport.signingKey, reception, identity, wall: store.wall, log });
    // Only this machine. What ends TLS runs here too, or forwards to here.
    await new Promise<void>((resolve, reject) => server.once("error", reject).listen(transport.port, "127.0.0.1", resolve));
    address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
    hangUp = () => new Promise((resolve) => { server.close(() => resolve()); server.closeIdleConnections(); });
  }
  // After a restart in the middle of a session the tools may still be missing.
  const session = store.sessions.current();
  if (session?.state === "open" && session.world_token && session.world_problem === null && !problemOf(session.world_url, expiryOf(session.request_json), store.wall()) && !existsSync(worldFile(session.run_id))) {
    const token = box.open(session.world_token);
    log.registerSecret(token);
    onWorld({ runId: session.run_id, url: session.world_url, token });
  }
  if (capture) log.warn("this session is only recorded (DMA_OPERATOR_CAPTURE is on): no agent, plan, act or model request is begun");
  else loop.start();
  const [started, sha, model] = [new Date().toISOString(), gitSha(), options.transport ? "on" as const : "off" as const];
  const beat = () => { try { writePulse(config.stateDir, { capture, market, pid: process.pid, git_sha: sha, started_at: started, at: new Date().toISOString(), model, transport: transport.transport, relay: relayStatus() }); } catch (error) { log.warn("the sign of life could not be written", { error }); } };
  beat();
  const pulse = setInterval(beat, PULSE_MS);
  if (model === "off" && !capture) log.warn("no request to the model is allowed (DMA_OPERATOR_MODEL is off): events are stored, and no agent can work");
  log.info("operator endpoint started", { git_sha: sha, model, capture, market, transport: transport.transport, address, session: store.sessions.current()?.run_id ?? null });
  return { endpoint, address, stop: async () => { over.abort(); clearInterval(pulse); await hangUp(); await loop.stop(); close(); unlock(); } };
}

/** From what start_session said. An empty text counts as unreadable. */
const expiryOf = (request: string): string => String((JSON.parse(request) as { world?: { expires_at?: unknown } }).world?.expires_at ?? "");

/** One endpoint for each state folder. SQLite gives the lock back when the process ends, however it ends. */
function lock(dir: string): () => void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, "endpoint-lock.db");
  // A moment of patience, because "health" tries the same lock.
  const db = new DatabaseSync(path, { timeout: 500 });
  chmodSync(path, 0o600);
  try {
    db.exec("BEGIN EXCLUSIVE");
  } catch {
    db.close();
    throw new Error(`another operator endpoint is already running on ${dir}`);
  }
  return () => db.close();
}
