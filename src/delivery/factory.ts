// The delivery channel of the first product: Factory contract v1 of the Week 2 harness. Written against that repository at 4d20e97, which is
// only read: the fields from src/contract/schemas.ts, what a repeat does from src/services/orders.ts and src/http/replay.ts, the errors from
// src/mcp/server.ts and src/http/server.ts.
import { randomUUID } from "node:crypto";
import * as z from "zod";
import { NotAppliedError, type LookupResult, type ServiceRequest } from "../actions/service.ts";
import { signedHeaders, signingKey } from "../endpoint/signature.ts";
import { PilotOrder } from "../policy/conditions.ts";
import type { Order } from "../policy/order.ts";
import type { Receipt } from "../store/actions.ts";
import type { DeliveryState, Progress } from "../store/deliveries.ts";
import { errorMessage, type Clock } from "../util.ts";
import type { DeliveryChannel } from "./channel.ts";

/**
 * What a new order needs besides its content. The contract asks for access to a world, and only Sim Hours issues that, with a run of its own.
 * We cannot make one, so without it the channel is not ready. It is never part of an order, the ledger or a log.
 */
export interface FactoryAccess {
  /** Where the harness listens. Only this machine. */
  url: string;
  signingSecret: string;
  world: { mcp_url: string; factory_token: string; app_token: string; expires_at: string };
}

const Submitted = z.object({ accepted: z.boolean(), product_id: z.string().nullish(), message: z.string().nullish() });
const Status = z.object({ state: z.enum(["queued", "discovering", "building", "testing", "deploying", "live", "failed"]), stage: z.string().nullish(), note: z.string().nullish(), release: z.string().nullish() });
const Answer = z.object({ result: z.object({ isError: z.boolean().optional(), content: z.array(z.object({ text: z.string().optional() })).optional(), structuredContent: z.unknown().optional() }) });

const STATES: Record<z.infer<typeof Status>["state"], DeliveryState> = { queued: "accepted", discovering: "in_progress", building: "in_progress", testing: "in_progress", deploying: "in_progress", live: "delivered", failed: "failed" };
/**
 * How long an unknown order is asked for again before the owner has to look. It is no proof: how old a signature may be is a setting of the
 * harness (HARNESS_SIGNATURE_TOLERANCE_SECONDS, 5 minutes unless changed, up to an hour), and it is checked before the order is stored.
 */
const ASK_OWNER_MS = 360_000;
/** Errors of a connection that never came about. */
const NEVER_ARRIVED = ["ECONNREFUSED", "ENOTFOUND", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"];

export class FactoryChannel implements DeliveryChannel {
  readonly name = "factory-contract-v1";
  /**
   * No idempotency is stated, although the harness recognises a repeated order. It does so only within one run_id and only while it keeps its
   * database, and nothing in its answers tells us that either holds. So we never repeat an unclear order by ourselves. When the owner says
   * that it did not arrive, it is sent with the same order_id, run_id and webhook-id, so even a first copy that comes late stays one order.
   */
  readonly lookup: { settleMs: null; askOwnerMs: number; find: (request: ServiceRequest) => Promise<LookupResult> };
  readonly #access: () => FactoryAccess | null;
  readonly #clock: Clock;
  readonly #wall: Clock;

  constructor({ access, clock, wall, askOwnerMs = ASK_OWNER_MS }: { access: () => FactoryAccess | null; clock: Clock; wall: Clock; askOwnerMs?: number }) {
    this.#access = access;
    this.#clock = clock;
    this.#wall = wall;
    this.lookup = { settleMs: null, askOwnerMs, find: (request) => this.#find(request) };
  }

  notReady(): string | null {
    const access = this.#access();
    if (!access) return "the harness is not connected: an order needs its address, its signing secret and access to a world, which only Sim Hours issues";
    let url: URL;
    try {
      url = new URL(access.url);
      signingKey(access.signingSecret);
    } catch {
      return "the address or the signing secret of the harness cannot be used";
    }
    if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname)) return "the harness may only be reached on this machine";
    const { mcp_url, factory_token, app_token, expires_at } = access.world;
    if (!mcp_url || !factory_token || !app_token) return "the access to the world is not complete";
    return Date.parse(expires_at) > this.#wall().getTime() ? null : "the access to the world has expired, or its expiry cannot be read";
  }

  async send({ idempotencyKey: order, payload, signal }: ServiceRequest): Promise<Receipt> {
    const problem = this.notReady();
    if (problem) throw new NotAppliedError(problem, { retryable: true });
    const content = PilotOrder.parse(payload);
    const { result } = await this.#call("submit_order", {
      order_id: order,
      // Always the same for one order: with another run_id the harness would build it a second time.
      run_id: `pilot-${order}`, kind: "new_product", client_name: content.customer, request_text: requestText(content), world: this.#access()!.world, virtual_now: this.#clock().toISOString(),
    }, `submit-${order}`, signal);
    // An error inside the harness says nothing certain about what it had stored by then.
    if (result.isError) throw new Error(`submit_order gave an error: ${textOf(result)}`);
    const { accepted, product_id, message } = Submitted.parse(result.structuredContent);
    if (!accepted) throw new NotAppliedError(`the harness did not accept the order: ${message ?? "no reason given"}`, { retryable: false });
    return { externalId: order, result: { accepted, product_id: product_id ?? null } };
  }

  async progress(order: string, signal: AbortSignal): Promise<Progress> {
    const status = await this.#status(order, signal);
    if (!status) throw new Error("the harness does not know this order");
    const { state, stage, note, release } = status;
    return { state: STATES[state], stage: stage ?? state, note: note ?? null, release: release ?? null };
  }

  async #find({ idempotencyKey: order, signal }: ServiceRequest): Promise<LookupResult> {
    return await this.#status(order, signal) ? { status: "found", receipt: { externalId: order, result: { accepted: true, product_id: null } } } : { status: "not_found" };
  }

  /** undefined: the harness says that it does not know the order. */
  async #status(order: string, signal: AbortSignal): Promise<z.infer<typeof Status> | undefined> {
    // A new ID each time. The harness answers a repeated one with what it said before, which would be an old status.
    const { result } = await this.#call("order_status", { order_id: order }, `status-${randomUUID()}`, signal);
    if (!result.isError) return Status.parse(result.structuredContent);
    if (textOf(result) === `Unknown order_id ${order}.`) return undefined;
    throw new Error(`order_status gave an error: ${textOf(result)}`);
  }

  async #call(name: string, args: Record<string, unknown>, webhookId: string, signal: AbortSignal): Promise<z.infer<typeof Answer>> {
    const access = this.#access();
    if (!access) throw new NotAppliedError("the harness is not connected", { retryable: true });
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
    let response: Response;
    try {
      response = await fetch(new URL("/mcp", access.url), { method: "POST", redirect: "error", signal, body, headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...signedHeaders(signingKey(access.signingSecret), body, this.#wall(), webhookId) } });
    } catch (error) {
      const code = (error as { cause?: { code?: string } }).cause?.code;
      if (code && NEVER_ARRIVED.includes(code)) throw new NotAppliedError(`the harness cannot be reached (${code})`, { retryable: true });
      throw new Error(`no answer from the harness: ${code ?? errorMessage(error)}`);
    }
    // These are given before the harness reads the request.
    if ([401, 404, 405, 413].includes(response.status)) throw new NotAppliedError(`the harness refused the request (HTTP ${response.status})`, { retryable: response.status !== 413 });
    if (!response.ok) throw new Error(`the harness answered HTTP ${response.status}`);
    return Answer.parse(await response.json());
  }
}

const textOf = ({ content }: z.infer<typeof Answer>["result"]): string => (content?.map(({ text }) => text ?? "").join(" ") ?? "").slice(0, 200);

/** What the harness reads. Every line comes from the approved order, so the same order always has the same text. */
export function requestText({ customer, product, version, price, work, agreed_on, requirements }: Order): string {
  return [
    `Pilot for ${customer}, agreed on ${agreed_on}.`, "", "What the customer wants, in their own words:", work, "", "What the customer has told us:",
    ...requirements.map(({ question, answer }) => `- ${question} ${answer}`), "",
    `Terms: ${product} ${version}, ${price.currency} ${price.amount}. This is a pilot in a sandbox, and a person supervises it. Ask about everything that is not stated here.`,
  ].join("\n");
}
