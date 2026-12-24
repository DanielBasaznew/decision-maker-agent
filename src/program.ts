import { chmodSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { AddressInfo } from "node:net";
import type { Config, EndpointConfig } from "./config.ts";
import { byName, type Channels } from "./delivery/channel.ts";
import { FactoryChannel } from "./delivery/factory.ts";
import { OwnerReviewChannel } from "./delivery/owner-review.ts";
import { Endpoint } from "./endpoint/endpoint.ts";
import { createFrontDoor } from "./endpoint/front-door.ts";
import { Reception } from "./endpoint/reception.ts";
import { PermanentError } from "./errors.ts";
import { WorkLoop } from "./jobs/loop.ts";
import type { EventReader } from "./jobs/market.ts";
import type { Logger } from "./log.ts";
import type { Transport } from "./model/types.ts";
import { assembleOperator, type Operator } from "./operator.ts";
import { checkPolicy } from "./policy/decision.ts";
import { loadRegistry, type Registry } from "./registry/load.ts";
import { RelayConnection } from "./relay/connection.ts";
import { RelayWorker } from "./relay/worker.ts";
import { localKey, SecretBox } from "./secrets.ts";
import { openLocalServices, SERVICE_NAMES, type Services } from "./services/local.ts";
import { Store } from "./store/store.ts";
import { coreTools } from "./tools/core.ts";
import { pilotTools } from "./tools/pilot.ts";
import { salesTools } from "./tools/sales.ts";

/** No model request is approved for this program (CLAUDE.md, Models), so there is no way to send one. */
const NO_MODEL: Transport = {
  external: false,
  send: async () => { throw new PermanentError("this program may not send requests to a model yet"); },
};

export interface OpenOperator { store: Store; registry: () => Registry; services: Services; channels: Channels; operator: Operator; close: () => void }

/** The operator on the state in this folder, with local services only. The endpoint and the owner's command line both use it. */
export function openOperator({ stateDir, registryDir }: Pick<Config, "stateDir" | "registryDir">, log: Logger, readers: Readonly<Record<string, EventReader>> = {}): OpenOperator {
  const registry = () => loadRegistry(registryDir);
  checkPolicy(registry());
  const ownerKey = localKey(stateDir, "owner");
  log.registerSecret(ownerKey);
  const store = Store.forMarket(join(stateDir, "operator.db"));
  const { services, close } = openLocalServices(stateDir, () => store.sessions.current()?.run_id ?? "");
  // The harness is not connected: Sim Hours has given us no access to a world for an order (src/delivery/README.md).
  const channels = byName(new FactoryChannel({ access: () => null, clock: store.clock, wall: store.wall }), new OwnerReviewChannel(store));
  const operator = assembleOperator({ store, registry, tools: [...coreTools(services), ...salesTools(services), ...pilotTools(services, channels)], sandbox: [...SERVICE_NAMES, ...Object.keys(channels)], channels, transport: NO_MODEL, ownerKey, log, readers });
  return { store, registry, services, channels, operator, close: () => { store.close(); close(); } };
}

export interface RunningEndpoint { endpoint: Endpoint; address: string; stop: () => Promise<void> }

/** Starts the endpoint. It answers the operator contract over one transport and works on what it was given. */
export async function startEndpoint(config: Config, transport: EndpointConfig, log: Logger, readers: Readonly<Record<string, EventReader>> = {}): Promise<RunningEndpoint> {
  const unlock = lock(config.stateDir);
  const { store, registry, operator, close } = openOperator(config, log, readers);
  const stateKey = localKey(config.stateDir, "state");
  log.registerSecret(stateKey);
  const box = new SecretBox(stateKey);
  const { name, version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { name: string; version: string };
  const identity = { name, version };
  const loop = new WorkLoop({ runNext: (signal) => operator.runNext(signal), nextDue: () => store.queue.nextDue(), now: store.wall, log });
  const endpoint = new Endpoint({ store, registry, loop, box, log, identity, readable: Object.keys(readers) });
  const reception = new Reception({ store, endpoint, box, log });
  const stop = store.killSwitch.current();
  if (stop) log.warn("the kill switch is on: events are kept and nothing is worked on", { by: stop.set_by, reason: stop.reason });

  let address: string;
  let hangUp: () => Promise<void>;
  if (transport.transport === "relay") {
    const connection = new RelayConnection(transport.url, transport.key, log);
    const relay = new RelayWorker({ connection, inbox: store.inbox, reception, log });
    relay.start();
    address = transport.url;
    hangUp = () => relay.stop();
  } else {
    const server = createFrontDoor({ key: transport.signingKey, reception, identity, wall: store.wall, log });
    // Only this machine. What ends TLS runs here too, or forwards to here.
    await new Promise<void>((resolve, reject) => server.once("error", reject).listen(transport.port, "127.0.0.1", resolve));
    address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
    hangUp = () => new Promise((resolve) => { server.close(() => resolve()); server.closeIdleConnections(); });
  }
  loop.start();
  log.info("operator endpoint started", { transport: transport.transport, address, session: store.sessions.current()?.run_id ?? null });
  return { endpoint, address, stop: async () => { await hangUp(); await loop.stop(); close(); unlock(); } };
}

/** One endpoint for each state folder. SQLite gives the lock back when the process ends, however it ends. */
function lock(dir: string): () => void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, "endpoint-lock.db");
  const db = new DatabaseSync(path);
  chmodSync(path, 0o600);
  try {
    db.exec("BEGIN EXCLUSIVE");
  } catch {
    db.close();
    throw new Error(`another operator endpoint is already running on ${dir}`);
  }
  return () => db.close();
}
