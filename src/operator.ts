import { LISTING_WORKFLOW, listingWorkflow, OWNER_ANSWER_WORKFLOW, ownerAnswerWorkflow } from "./discovery/intake.ts";
import { ActionRunner } from "./actions/runner.ts";
import type { Channels } from "./delivery/channel.ts";
import { DeliveryTracking } from "./delivery/tracking.ts";
import { AGENT_WORKFLOW, AgentExecutor } from "./executor/executor.ts";
import { Toolbox, type AgentTool } from "./executor/tools.ts";
import { MARKET_WORKFLOW, marketWorkflow, MESSAGE_WORKFLOW, messageWorkflow, type EventReader } from "./jobs/market.ts";
import { Worker } from "./jobs/worker.ts";
import type { Logger } from "./log.ts";
import { ModelGateway, type GatewayOptions } from "./model/gateway.ts";
import type { Transport } from "./model/types.ts";
import { OwnerBoundary } from "./owner/boundary.ts";
import { OwnerDesk } from "./owner/desk.ts";
import { PolicyGate } from "./policy/gate.ts";
import type { Registry } from "./registry/load.ts";
import { afterRun, FOLLOW_UP_WORKFLOW, followUpWorkflow } from "./sales/follow-up.ts";
import type { RunState } from "./store/queue.ts";
import type { Store } from "./store/store.ts";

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
}

export interface Operator {
  /** Works on the next run that is due. */
  runNext(shutdown?: AbortSignal): Promise<RunState | "lost" | undefined>;
  desk: OwnerDesk;
}

/**
 * Puts the parts together. This is the only place that makes an ActionRunner, and it always gets the policy gate, so there is
 * no other way to a service. The runner and the gate stay in here; nobody else gets them.
 */
export function assembleOperator({ store, registry, tools, sandbox, transport, ownerKey, log, readers = {}, channels = {}, gateway, worker: options, sendTimeoutMs }: OperatorParts): Operator {
  const gate = new PolicyGate({ store, registry, sandbox });
  const actions = new ActionRunner(store, { authorize: gate.authorize, ...(sendTimeoutMs ? { sendTimeoutMs } : {}) });
  const boundary = new OwnerBoundary({ key: ownerKey, ownerId: () => registry().owner.id, wall: store.wall });
  const executor = new AgentExecutor({
    store, registry, gate, actions, log, tools: new Toolbox(tools), onFinished: afterRun(store, registry),
    gateway: (current) => new ModelGateway({ registry: current, store, transport, log }, gateway),
  });
  const tracking = new DeliveryTracking({ store, registry, channels, actions });
  const worker = new Worker({ store, log, workflows: {
    ...tracking.workflows,
    [AGENT_WORKFLOW]: executor.workflow, [MARKET_WORKFLOW]: marketWorkflow(store, readers), [MESSAGE_WORKFLOW]: messageWorkflow(store, registry),
    [LISTING_WORKFLOW]: listingWorkflow(store, registry), [OWNER_ANSWER_WORKFLOW]: ownerAnswerWorkflow(store, registry), [FOLLOW_UP_WORKFLOW]: followUpWorkflow(store, registry),
  }, ...options });
  return {
    async runNext(shutdown) {
      // Nothing changes until the owner has resumed, not even a request whose time is over.
      if (store.killSwitch.current()) return undefined;
      gate.refresh();
      tracking.sync();
      return worker.runNext(shutdown);
    },
    desk: new OwnerDesk({ store, registry, boundary, gate, actions, tracking }),
  };
}
