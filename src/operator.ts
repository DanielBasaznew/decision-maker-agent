import { LISTING_WORKFLOW, listingWorkflow, OWNER_ANSWER_WORKFLOW, ownerAnswerWorkflow } from "./discovery/intake.ts";
import { ActionRunner } from "./actions/runner.ts";
import type { Channels } from "./delivery/channel.ts";
import { DeliveryTracking } from "./delivery/tracking.ts";
import { AGENT_WORKFLOW, AgentExecutor } from "./executor/executor.ts";
import { Toolbox, type AgentTool } from "./executor/tools.ts";
import { ACT_MS } from "./market/wire.ts";
import { MarketDesk } from "./market/desk.ts";
import type { MarketParts } from "./market/work.ts";
import { MARKET_WORKFLOW, marketWorkflow, MESSAGE_WORKFLOW, messageWorkflow, type EventReader } from "./jobs/market.ts";
import { Worker } from "./jobs/worker.ts";
import type { Logger } from "./log.ts";
import { ModelGateway, type GatewayOptions } from "./model/gateway.ts";
import type { Transport } from "./model/types.ts";
import { OwnerBoundary } from "./owner/boundary.ts";
import { OwnerDesk } from "./owner/desk.ts";
import { PolicyGate } from "./policy/gate.ts";
import type { Registry } from "./registry/load.ts";
import { Scheduler } from "./schedule/scheduler.ts";
import { afterRun, FOLLOW_UP_WORKFLOW, followUpWorkflow } from "./sales/follow-up.ts";
import type { RunState } from "./store/queue.ts";
import type { Store } from "./store/store.ts";

/** In real time. Some work follows from it, such as another try after an outage. */
const LOOK_AGAIN_MS = 30_000;

export interface OperatorParts {
  store: Store;
  /** Read again for each run, decision and send. */
  registry: () => Registry;
  tools: readonly AgentTool[];
  /** Names of the services that reach nobody outside. An act through any other service is refused. */
  sandbox: readonly string[];
  transport: Transport;
  /** The key of the adapter that recognises the owner. */
  ownerKey: string;
  log: Logger;
  /** The delivery channels that exist here, by their ID in the catalog. A product whose channel is missing or not ready is not ordered. Default: none. */
  channels?: Channels;
  /** Which kinds of market events we can read, and how. Events of any other kind are kept until there is a reader. Default: none. */
  readers?: Readonly<Record<string, EventReader>>;
  gateway?: GatewayOptions;
  worker?: { leaseMs?: number; retryBaseMs?: number; stopCheckMs?: number };
  sendTimeoutMs?: number;
  /** false: nothing is started by the time, the goal or a changed record. For tests and demonstrations of something else. */
  schedule?: boolean;
  /** Works in the market of a Sim Hours session (src/market/). It replaces readers and the schedule of our own business. Default: none. */
  market?: Pick<MarketParts, "access" | "onRead" | "timeoutMs" | "ownerStandsIn" | "agents">;
  /** Told after the end of a week of the cycle is stored, for example to keep a snapshot. A failure of it is logged and changes nothing. */
  onWeekOver?: (week: number) => void;
}

export interface Operator {
  /** Works on the next run that is due. */
  runNext(shutdown?: AbortSignal): Promise<RunState | "lost" | undefined>;
  desk: OwnerDesk;
}

/**
 * In a market a call of deliver has to be answered in less than two minutes, and one request that hangs for a minute takes half of that. On 2026-12-26 the first
 * model never needed more than 9 seconds for an answer and the second one never more than 24, and what had taken longer never came. Asking again repeats no act.
 */
const MARKET_ANSWER_MS = 25_000;

/**
 * Puts the parts together. This is the only place that makes an ActionRunner, and it always gets the policy gate, so there is
 * no other way to a service. The runner and the gate stay in here; nobody else gets them.
 */
export function assembleOperator({ store, registry, tools, sandbox, transport, ownerKey, log, readers = {}, channels = {}, gateway, worker: options, market, sendTimeoutMs = market && ACT_MS + 5_000, schedule = !market, onWeekOver }: OperatorParts): Operator {
  const gate = new PolicyGate({ store, registry, sandbox });
  const actions = new ActionRunner(store, { authorize: gate.authorize, ...(sendTimeoutMs ? { sendTimeoutMs } : {}) });
  const boundary = new OwnerBoundary({ key: ownerKey, ownerId: () => registry().owner.id, wall: store.wall });
  const gatewayOf = (current: Registry) => new ModelGateway({ registry: current, store, transport, log }, { ...(market ? { timeoutMs: MARKET_ANSWER_MS } : {}), ...gateway });
  const marketDesk = market && new MarketDesk({ store, registry, actions, gateway: gatewayOf, log, ...market });
  const afterOwn = afterRun(store, registry);
  const executor = new AgentExecutor({
    store, registry, gate, actions, log, tools: new Toolbox([...tools, ...marketDesk?.tools ?? []]), gateway: gatewayOf,
    onFinished: (runId, task) => { if (task.market) marketDesk?.afterRun(runId, task); else afterOwn(runId, task.prospect); },
    ...(marketDesk ? { assignment: marketDesk.assignment } : {}),
  });
  const tracking = new DeliveryTracking({ store, registry, channels, actions });
  const scheduler = new Scheduler({ store, registry, onWeekOver: (week) => {
    try { onWeekOver?.(week); } catch (error) { log.error("what follows the end of a week failed", { week, error }); }
  } });
  const worker = new Worker({ store, log, workflows: {
    ...tracking.workflows, ...scheduler.workflows,
    [AGENT_WORKFLOW]: executor.workflow, [MARKET_WORKFLOW]: marketWorkflow(store, readers), [MESSAGE_WORKFLOW]: messageWorkflow(store, registry),
    [LISTING_WORKFLOW]: listingWorkflow(store, registry), [OWNER_ANSWER_WORKFLOW]: ownerAnswerWorkflow(store, registry), [FOLLOW_UP_WORKFLOW]: followUpWorkflow(store, registry),
    ...marketDesk?.workflows,
  }, ...options });
  /** What new work can follow from. While it is the same, there is nothing to look for, so an idle operator only reads this. */
  const state = () => [store.db.version(), store.clock().getTime(), Math.floor(store.wall().getTime() / LOOK_AGAIN_MS)].join();
  let looked: { state: string; registry: Registry } | undefined;
  const look = () => {
    const current = registry();
    if (looked?.registry === current && looked.state === state()) return;
    gate.refresh();
    tracking.sync();
    try {
      if (schedule) scheduler.sync();
      marketDesk?.sync();
    } catch (error) {
      // It is one transaction, so nothing of it was kept. Work that is queued already must not wait for it.
      log.error("the search for new work failed; queued work goes on", { error });
    }
    looked = { state: state(), registry: current };
  };
  return {
    async runNext(shutdown) {
      // Nothing changes until the owner has resumed, not even a request whose time is over.
      if (store.killSwitch.current()) return undefined;
      look();
      return worker.runNext(shutdown);
    },
    desk: new OwnerDesk({ store, registry, boundary, gate, actions, tracking }),
  };
}
