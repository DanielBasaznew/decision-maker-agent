import type { LookupResult, ServiceRequest } from "../actions/service.ts";
import { OwnerProof } from "../owner/boundary.ts";
import { PilotOrder } from "../policy/conditions.ts";
import type { Order } from "../policy/order.ts";
import type { Registry } from "../registry/load.ts";
import type { Receipt } from "../store/actions.ts";
import { isOver, type Progress } from "../store/deliveries.ts";
import type { Store } from "../store/store.ts";
import { fingerprint } from "../util.ts";
import type { DeliveryChannel } from "./channel.ts";
import { audited, renderAudit } from "./report.ts";

/**
 * The delivery channel of the second product: a queue in our own database that a person works on. The owner adds the documents the customer has
 * sent, code prepares the report, and nothing counts as delivered before the owner has released exactly that report.
 */
export class OwnerReviewChannel implements DeliveryChannel {
  readonly name = "manual-owner-review";
  /** True for our own table: an order has one row, written in one transaction, and it is there or it is not. */
  readonly idempotency = { windowMs: null };
  readonly lookup = { settleMs: 0, find: async ({ idempotencyKey }: ServiceRequest): Promise<LookupResult> => (this.#store.reviews.get(idempotencyKey) ? { status: "found", receipt: receipt(idempotencyKey) } : { status: "not_found" }) };
  readonly #store: Store;
  constructor(store: Store) { this.#store = store; }

  notReady(): null { return null; }

  async send({ idempotencyKey: order, payload }: ServiceRequest): Promise<Receipt> {
    const content = PilotOrder.parse(payload);
    this.#store.db.tx(() => this.#store.reviews.add(order, content.customer, content));
    return receipt(order);
  }

  async progress(order: string): Promise<Progress> {
    const row = this.#store.reviews.get(order);
    if (!row) throw new Error("there is no such order in the review queue");
    return { state: row.state, stage: row.state, note: row.reason, release: row.state === "delivered" ? row.report_sha256 : null };
  }
}
const receipt = (order: string): Receipt => ({ externalId: order, result: { accepted: true } });

/** What the owner does with an order of that queue. Called by their desk, in its transaction. Returns the order. */
export function reviewCommand(store: Store, registry: Registry, proof: OwnerProof, name: "add_document" | "release_report" | "decline_order"): string {
  const { reviews } = store;
  const order = OwnerProof.read(proof, name).order;
  const row = reviews.get(order);
  if (!row) throw new Error(`there is no order ${order} in the review queue`);
  if (isOver(row.state)) throw new Error(`this order is ${row.state} already`);
  if (name === "add_document") {
    const { name: title, document } = OwnerProof.read(proof, name);
    if (row.order_json === null) throw new Error("the customer asked us to forget this order");
    const documents = [...reviews.documents(row).filter((entry) => entry.name !== title), { name: title, sha256: fingerprint(document), document }];
    const content = JSON.parse(row.order_json) as Order;
    const report = renderAudit(content, documents.map((entry) => audited(entry.name, entry.sha256, entry.document)), registry.product(content.product));
    reviews.prepared(order, documents, report);
    return order;
  }
  const decision = { owner: proof.owner, commandId: proof.commandId, reason: OwnerProof.read(proof, name).reason };
  if (name === "decline_order") reviews.decline(order, decision);
  else if (!reviews.release(order, OwnerProof.read(proof, name).report, decision)) throw new Error("this is not the report that is waiting now; read it again");
  return order;
}
