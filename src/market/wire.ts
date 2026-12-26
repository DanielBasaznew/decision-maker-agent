import { setTimeout as delay } from "node:timers/promises";
import { NotAppliedError, type ExternalService, type LookupResult, type ServiceRequest } from "../actions/service.ts";
import { compare } from "./forms.ts";
import type { Receipt } from "../store/actions.ts";
import { errorMessage } from "../util.ts";
import { withWorld, type WorldAccess } from "../world/client.ts";

/** What a tool of the market said. The form {ok, data, error, grade} was seen on 2026-12-25; an answer without it is taken as plain data. */
export type Answer = { ok: true; data: unknown } | { ok: false; code: string; message: string };
export type Call = (tool: string, args: Record<string, unknown>) => Promise<Answer>;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const parsed = (text: string): unknown => { try { return JSON.parse(text) as unknown; } catch { return undefined; } };

export function readAnswer(result: { isError?: unknown; structuredContent?: unknown; content?: unknown }): Answer {
  const text = (Array.isArray(result.content) ? result.content : []).map((part: { text?: unknown }) => (typeof part.text === "string" ? part.text : "")).join("\n");
  const body = isRecord(result.structuredContent) ? result.structuredContent : parsed(text);
  if (isRecord(body) && typeof body["ok"] === "boolean") {
    if (body["ok"] && result.isError !== true) return unwrapped(body["data"] ?? null);
    const error = isRecord(body["error"]) ? body["error"] : {};
    return { ok: false, code: String(error["code"] ?? "error"), message: String(error["message"] ?? "").slice(0, 400) };
  }
  if (result.isError === true) return { ok: false, code: "error", message: text.slice(0, 400) };
  return { ok: true, data: body ?? text };
}

/**
 * The services of the market put a second envelope around their answer: {status, replayed, response, tool}, seen in practice 2. Both envelopes have to say that
 * it went well. A message that was blocked did not go out, also when the call itself succeeded.
 */
function unwrapped(data: unknown): Answer {
  const wrapped = isRecord(data) && typeof data["status"] === "string" && ("response" in data || "replayed" in data);
  const inner = wrapped ? data["response"] ?? null : data;
  const no = (code: unknown, from: unknown): Answer => {
    const error = isRecord(from) && isRecord(from["error"]) ? from["error"] : {};
    return { ok: false, code: String(error["code"] ?? code).slice(0, 100), message: [error["message"] ?? (isRecord(from) ? from["message"] ?? from["reason"] ?? from["error"] : undefined), isRecord(from) ? from["detail"] : undefined].filter((part) => typeof part === "string" && part !== "").join(": ").slice(0, 400) };
  };
  if (wrapped && !/^(ok|success|succeeded)$/i.test(String(data["status"]))) return no(data["status"], isRecord(inner) ? { ...data, ...inner } : data);
  if (wrapped && isRecord(inner) && inner["ok"] === false) return no("refused", inner);
  if (isRecord(inner) && inner["blocked"] === true) return { ok: false, code: "blocked", message: String(inner["safety_violation"] ?? inner["reason"] ?? "the message was blocked").slice(0, 400) };
  return { ok: true, data: inner };
}

/** A new connection that is silent for so long is given up for another one. In practice 9 the network was gone for half a minute, and a call hung on the dead connection for 72 seconds. */
const CONNECT_MS = 15_000;

/**
 * Runs a read again beside the first try when that one is silent, and takes the first answer. The first try goes on, because an answer can take long behind the
 * question to a person (READ_MS). Only for what changes nothing. A clear failure, such as a refusal, is not repeated here.
 */
export async function readBeside<T>(read: (signal: AbortSignal) => Promise<T>, { timeoutMs, signal }: { timeoutMs: number; signal: AbortSignal }): Promise<T> {
  const over = new AbortController();
  const tries = [read(AbortSignal.any([signal, over.signal]))];
  const pause = Math.min(BESIDE_MS, timeoutMs / 2);
  try {
    for (;;) {
      const silent = Symbol("silent");
      const wait = new AbortController();
      const next = tries.length <= MOST_BESIDE ? [delay(pause, silent, { signal: wait.signal }).catch(() => silent)] : [];
      const first = await Promise.race([...tries, ...next]).finally(() => wait.abort());
      if (first !== silent) return first as T;
      tries.push(read(AbortSignal.any([signal, over.signal])));
    }
  } finally {
    for (const each of tries) each.catch(() => undefined);
    over.abort();
  }
}
const BESIDE_MS = 10_000;
const MOST_BESIDE = 3;

/** Several calls over one connection. */
export async function withMarket<T>(access: WorldAccess, { timeoutMs, signal }: { timeoutMs: number; signal: AbortSignal }, work: (call: Call) => Promise<T>, connected?: () => void): Promise<T> {
  return withWorld(access, { timeoutMs, signal, connectMs: Math.min(CONNECT_MS, timeoutMs / 2) }, (client) => work(async (tool, args) =>
    readAnswer(await client.callTool({ name: tool, arguments: args }, undefined, { timeout: timeoutMs, signal }) as Parameters<typeof readAnswer>[0])), connected);
}

/**
 * The service is down for a while. Sim Hours documents that such an answer may hide an act that did happen (tool.error_window with committed: true), so its
 * result is unknown, and only the same key makes a repeat safe. Everything else in an answer with ok: false is a refusal.
 */
const OUTAGE = /unavailable|outage|time_?out|temporar|busy|rate_limit|too_many|internal/i;
const AGAIN_MS = 8_000;
/** The market works on one call after another, and a person takes 20 seconds and more to answer (seen in practice 2). A shorter wait loses answers that do come. */
export const ACT_MS = 120_000;
/** The same for a read, because it stands behind the questions of all customers who are worked on. */
export const READ_MS = ACT_MS;

export interface MarketPayload { session: string; tool: string; arguments: Record<string, unknown>; about: Record<string, unknown> }
/** The only tool of the market that acts and takes no idempotency key. */
export const WITHOUT_KEY: ReadonlySet<string> = new Set(["ask_person"]);
export const serviceName = (tool: string): string => `market:${tool}`;

/** One tool of the market behind the action ledger. A repeated key is safe where the tool's own schema says so, and nowhere else. */
export function marketService(tool: string, access: () => (WorldAccess & { session: string }) | null, timeoutMs = ACT_MS): ExternalService {
  const keyed = !WITHOUT_KEY.has(tool);
  return {
    name: serviceName(tool), ...(keyed ? { idempotency: { windowMs: null } } : {}),
    ...(tool === "crm_submit_delivery_order" ? { lookup: { settleMs: null, find: (request: ServiceRequest) => findOrder(access, timeoutMs, request) } } : {}),
    async send({ idempotencyKey, payload, signal }: ServiceRequest): Promise<Receipt> {
      const { session, tool: named, arguments: args } = payload as MarketPayload;
      const world = access();
      if (!world || world.session !== session) throw new NotAppliedError("the session of this act is over", { retryable: false });
      if (named !== tool) throw new NotAppliedError("the act names another tool", { retryable: false });
      let connected = false;
      try {
        const answer = await withMarket(world, { timeoutMs, signal }, (call) => call(tool, keyed ? { ...args, idempotency_key: idempotencyKey } : args), () => { connected = true; });
        if (answer.ok) return { externalId: idIn(answer.data), result: answer.data };
        const said = `${answer.code}: ${answer.message}`;
        if (OUTAGE.test(answer.code)) {
          if (keyed) throw new Error(`${said} (it may have happened all the same)`);
          // A question changes nothing, so it is simply asked again.
          throw new NotAppliedError(said, { retryable: true, retryAfterMs: AGAIN_MS });
        }
        throw new NotAppliedError(said, { retryable: false, everyAttempt: keyed });
      } catch (error) {
        if (error instanceof NotAppliedError || connected) throw error;
        throw new NotAppliedError(`the market cannot be reached: ${errorMessage(error).replaceAll(world.token, "[token]").slice(0, 300)}`, { retryable: true, retryAfterMs: AGAIN_MS });
      }
    },
  };
}

/** The delivery service shows an order by the ID that we gave it. "Not found" does not prove that a slow request cannot still arrive. */
async function findOrder(access: () => (WorldAccess & { session: string }) | null, timeoutMs: number, { payload, signal }: ServiceRequest): Promise<LookupResult> {
  const { session, arguments: args } = payload as MarketPayload;
  const world = access();
  if (!world || world.session !== session) throw new Error("the session of this act is over");
  const answer = await withMarket(world, { timeoutMs, signal }, (call) => call("crm_get_delivery_order", { order_id: args["order_id"] }));
  if (!answer.ok) {
    if (OUTAGE.test(answer.code)) throw new Error(`the delivery service cannot be asked: ${answer.code}`);
    return { status: "not_found" };
  }
  // The caller compares every field afterwards. Here it only counts that it is this order.
  const { missing, different } = compare(answer.data, { order_id: String(args["order_id"]) });
  if (missing.length + different.length > 0) throw new Error("the delivery service answered with something else than this order");
  return { status: "found", receipt: { externalId: String(args["order_id"]), result: answer.data } };
}

function idIn(data: unknown): string | undefined {
  if (!isRecord(data)) return undefined;
  const found = Object.entries(data).find(([key, value]) => /(^|_)id$/.test(key) && typeof value === "string");
  return found ? String(found[1]).slice(0, 200) : undefined;
}
