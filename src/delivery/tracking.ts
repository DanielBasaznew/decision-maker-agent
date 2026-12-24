import type { ActionRunner } from "../actions/runner.ts";
import { TimedWaitError } from "../errors.ts";
import type { TaskPayload } from "../executor/agent-run.ts";
import { AGENT_WORKFLOW, type Workflow } from "../jobs/worker.ts";
import { Memory } from "../memory/memory.ts";
import { orderFor } from "../policy/order.ts";
import type { Registry } from "../registry/load.ts";
import { Sales, writerFor } from "../sales/sales.ts";
import { isOver } from "../store/deliveries.ts";
import type { Store } from "../store/store.ts";
import { errorMessage, fingerprint } from "../util.ts";
import type { Channels } from "./channel.ts";
import { failureNotice, newsEvent, newsIn, type News } from "./status.ts";

const CHECK_WORKFLOW = "delivery_check";
const STATUS_WORKFLOW = "delivery_status";
const LOOK_UP_WORKFLOW = "order_look_up";
/** How often a channel is asked how an order is doing, in business time. */
const CHECK_HOURS = 6;
/** The pause before an unclear order is looked up again, in real time. */
const LOOK_UP_MS = 600_000;
const ORDER_TOOL = "submit_pilot_order";
const STATUS_TOOL = "send_status_update";

interface Check { order: string; once: boolean }
interface Change { order: string; prospect: string; news: News }

/** Asks the channel now, for example after the owner has done something there. */
export function checkSoon(store: Store, order: string, reason: string): void {
  store.queue.accept({ source: "runtime", eventId: `delivery:${order}:${reason}`, kind: "delivery_check", payload: { order, once: true } satisfies Check }, { workflow: CHECK_WORKFLOW, maxAttempts: 3 });
}

/**
 * What happens around an order without a model: a complete acceptance starts the agent that orders, an accepted order is followed until it
 * is over, and an unclear one is looked up. Everything is derived from the records at each turn of the worker, so it does not matter
 * which process stopped where, and each task is named after its cause, so it exists once.
 */
export class DeliveryTracking {
  readonly #store: Store;
  readonly #registry: () => Registry;
  readonly #channels: Channels;
  readonly #actions: ActionRunner;

  constructor(parts: { store: Store; registry: () => Registry; channels: Channels; actions: ActionRunner }) {
    this.#store = parts.store;
    this.#registry = parts.registry;
    this.#channels = parts.channels;
    this.#actions = parts.actions;
  }

  get workflows(): Record<string, Workflow> { return { [CHECK_WORKFLOW]: this.#check, [STATUS_WORKFLOW]: this.#status, [LOOK_UP_WORKFLOW]: this.#lookUp }; }

  /** Makes the tasks that follow from the records. Not while the kill switch is on. */
  sync(): void {
    const { db, deliveries, killSwitch } = this.#store;
    if (killSwitch.current()) return;
    db.tx(() => {
      this.#startPilots();
      // Without a connection there is nobody to ask. The order stays in the ledger, and is followed as soon as its channel exists.
      for (const order of deliveries.untracked().filter(({ service }) => this.#channels[service])) { deliveries.start(order); this.#checkAt(order.action_id, 0); }
      this.#findUnclear();
    });
  }

  /** Accepted offers for which no order can be started now, and why. */
  waiting(): { prospect: string; product: string; why: string }[] {
    return this.#ready().flatMap(({ prospect, product, why }) => (why === null ? [] : [{ prospect, product, why }]));
  }

  #ready() {
    const registry = this.#registry();
    const memory = new Memory(this.#store, registry);
    return new Sales(memory).accepted().filter(({ ready }) => ready).map(({ prospect, product, message }) => {
      const made = orderFor(memory, prospect, product);
      const { delivery_channel: id } = registry.product(product);
      const channel = this.#channels[id];
      const why = "problem" in made ? made.problem : !channel ? `there is no connection to ${id}` : channel.notReady();
      return { prospect, product, message, order: "order" in made ? made.order : null, renewed: "order" in made ? made.renewed : 0, why };
    });
  }

  /** The gate judges the order itself. An order with other content, for example a new scope, is a new task, and so is one that the customer confirmed after a doubt; the ledger still knows one act for one agreement. */
  #startPilots(): void {
    for (const { prospect, product, message, order, renewed, why } of this.#ready()) {
      if (why !== null || order === null) continue;
      const eventId = `pilot:${message}:${product}:${fingerprint(order).slice(0, 12)}${renewed > 0 ? `:${renewed}` : ""}`;
      if (this.#known(eventId)) continue;
      const task: TaskPayload = { agent: writerFor(this.#registry(), "pilot_agreed", ORDER_TOOL).id, trigger: "pilot_agreed", prospect, product, instruction: "This customer has accepted our offer, and nothing is missing. Read the specification and order the pilot. The runtime asks the owner before the order goes out." };
      this.#store.queue.accept({ source: "runtime", eventId, kind: "agent_task", payload: task }, { workflow: AGENT_WORKFLOW, maxAttempts: 5 });
    }
  }

  /** Orders with an unknown result whose run is over. Nobody else would find out. */
  #findUnclear(): void {
    const rows = this.#store.db.all<{ action_id: string; service: string; attempts: number }>("SELECT action_id, service, attempts FROM action_ledger JOIN runs USING (run_id) WHERE kind = 'pilot_order' AND action_ledger.state IN ('in_progress', 'uncertain') AND runs.state IN ('failed', 'succeeded')");
    for (const { action_id: order, service, attempts } of rows) {
      if (!this.#channels[service]) continue;
      const eventId = `look_up:${order}:${attempts}`;
      if (!this.#known(eventId)) this.#store.queue.accept({ source: "runtime", eventId, kind: "order_look_up", payload: { order } }, { workflow: LOOK_UP_WORKFLOW, maxAttempts: 5 });
    }
  }

  /** Asks and never sends. When the answer is clear, the run that ordered goes on, and the gate judges anything that it still wants to send. */
  #lookUp: Workflow = async ({ event }) => {
    const { order } = event.payload as { order: string };
    const { actions, queue, wall } = this.#store;
    const row = actions.get(order);
    const channel = row && this.#channels[row.service];
    if (!row || !channel || (row.state !== "in_progress" && row.state !== "uncertain")) return;
    let why = "its worker is still sending";
    try {
      const { state } = await this.#actions.lookUp(order, channel);
      if (state !== "uncertain") return () => { if (queue.run(row.run_id)?.state === "failed") queue.redrive(row.run_id); };
      why = "the result is still open";
    } catch (error) {
      why = errorMessage(error);
    }
    throw new TimedWaitError(`order:${order}`, `order ${order} is not clear yet: ${why}`, new Date(wall().getTime() + LOOK_UP_MS));
  };

  #check: Workflow = async ({ event, signal }) => {
    const { order, once } = event.payload as Check;
    const { deliveries } = this.#store;
    const row = deliveries.get(order);
    if (!row || isOver(row.state)) return;
    const channel = this.#channels[row.channel];
    // A channel that gives no answer changes nothing: we ask again later, and an order is never placed again because of it.
    const answer = await (channel ? channel.progress(order, AbortSignal.any([signal, AbortSignal.timeout(30_000)])) : Promise.reject(new Error(`there is no connection to ${row.channel}`))).catch((error: unknown) => {
      signal.throwIfAborted();
      return { problem: errorMessage(error) };
    });
    return () => {
      const heard = !("problem" in answer);
      deliveries.record(order, answer);
      const now = deliveries.get(order)!;
      // The owner first, because the customer is told that they know.
      if (now.state === "failed") this.#store.notices.tell(failureNotice(order), "delivery_failed", `The delivery of order ${order} (${now.product}) failed. The customer is told that there is a problem and that you know.`, now.prospect_id);
      const news = heard ? newsIn(now.state) : null;
      if (news && !this.#known(newsTask(order, news))) this.#store.queue.accept({ source: "runtime", eventId: newsTask(order, news), kind: "delivery_status", payload: { order, prospect: now.prospect_id, news } satisfies Change }, { workflow: STATUS_WORKFLOW, maxAttempts: 3 });
      if (!once && !isOver(now.state)) this.#checkAt(order, CHECK_HOURS);
    };
  };

  #checkAt(order: string, hours: number): void {
    const { queue, deliveries, clock } = this.#store;
    queue.accept({ source: "runtime", eventId: `delivery:${order}:${deliveries.get(order)!.checks}`, kind: "delivery_check", payload: { order, once: false } satisfies Check },
      { workflow: CHECK_WORKFLOW, maxAttempts: 5, dueAt: new Date(clock().getTime() + hours * 3_600_000) });
  }

  /** Looks first, without a model, whether the news is still news and may be told. The contact limit does not hold it back (RULE-07); an opt-out does. */
  #status: Workflow = async ({ event }) => {
    const { order, prospect, news } = event.payload as Change;
    return () => {
      const row = this.#store.deliveries.get(order);
      if (!row || newsIn(row.state) !== news) return;
      const registry = this.#registry();
      if (new Memory(this.#store, registry).optOuts(prospect).length > 0) return;
      const task: TaskPayload = { agent: writerFor(registry, "order_status_changed", STATUS_TOOL).id, trigger: "order_status_changed", prospect, instruction: "The state of this customer's order has changed. Tell them once, with send_status_update." };
      this.#store.queue.accept({ source: "runtime", eventId: newsEvent(order, news), kind: "agent_task", payload: task }, { workflow: AGENT_WORKFLOW, maxAttempts: 5 });
    };
  };

  #known(eventId: string): boolean { return this.#store.db.get("SELECT 1 FROM inbound_events WHERE source = 'runtime' AND event_id = ?", eventId) !== undefined; }
}

/** One look for each piece of news, however often the channel repeats it. */
const newsTask = (order: string, news: News): string => `status:${order}:${news}`;
