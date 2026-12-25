// Adapted from Week 2 verified-delivery-harness, src/model/gateway.ts @ 4d20e97.
// Changed here: limits come from the registry and count per agent and simulated day, tools can be offered and every proposal is
// checked, a started tool conversation stays on its model, and how requests travel is separate (http.ts).
// The Codex, Claude Code and Antigravity clients and the Anthropic format were not taken over.
import { randomUUID } from "node:crypto";
import { endingOf, notWhole } from "./ending.ts";
import { estimateTokens } from "../context/assemble.ts";
import type { Logger } from "../log.ts";
import type { Registry } from "../registry/load.ts";
import type { Agent, ModelRecord } from "../registry/schema.ts";
import type { Store } from "../store/store.ts";
import { delay } from "../util.ts";
import { TimedWaitError } from "../errors.ts";
import { AttemptFailure, ModelCancelledError, ModelFinalError, ModelInvalidRequestError, ModelNotConfiguredError, ModelOutputError, ModelPausedError, ModelRateLimitError, ModelRefusedError, ModelUnavailableError, pausedModel } from "./errors.ts";
import type { Health } from "./breaker.ts";
import { nextDay, type CallLimits, type CallOutcome, type CallSpec } from "./ledger.ts";
import { checkProposals, describeTools, flatten, newCallId, readJsonAnswer, validatorsFor, type Validators } from "./proposals.ts";
import type { ModelAnswer, ModelMessage, ModelRequest, Transport, Usage, WireAnswer, WireRequest } from "./types.ts";

export interface GatewayOptions {
  /** Attempts for the last model that can be asked. */
  maxAttempts?: number;
  /** Attempts for a model while a fallback stands behind it. */
  attemptsBeforeFallback?: number;
  /** A shorter wait than this for a limit of one minute is worth it, before a fallback is asked. */
  waitBeforeFallbackMs?: number;
  /** Per attempt. */
  timeoutMs?: number;
  /** Longest single wait for a rate limit or before a retry. */
  maxWaitMs?: number;
  /** First pause between attempts. It doubles each time. */
  backoffMs?: number;
  /** Every attempt this database may ever record. */
  totalRequests?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/** Calls that the work can do without get this part of a day's requests, and the others all of it. */
const OPTIONAL_SHARE = 0.8;
/** A run waits this long for a paused model at most, before the worker's normal retry is the better way. */
const SHORT_WAIT_MS = 600_000;
/** How often a model without native tool calling may correct an answer that is not valid JSON. */
const CORRECTIONS = 1;
/** A refusal just after midnight, from a clock that runs behind ours, would close the model for another whole day. */
const RESET_MARGIN_MS = 60_000;
/** Room for the framing of each message and of the request, in tokens. */
const FRAMING = 16;

/**
 * The only way to call a model. It proposes and never acts: tool calls come back checked for form, and the policy gate
 * decides whether they may run. It holds no state between calls, so create one from the registry that a run has loaded.
 */
export class ModelGateway {
  #registry: Registry;
  #store: Store;
  #transport: Transport;
  #log: Logger;
  #options: Required<Omit<GatewayOptions, "totalRequests">>;
  #totalRequests: number | undefined;

  constructor(deps: { registry: Registry; store: Store; transport: Transport; log: Logger }, { totalRequests, ...options }: GatewayOptions = {}) {
    this.#registry = deps.registry;
    this.#store = deps.store;
    this.#transport = deps.transport;
    this.#log = deps.log;
    this.#options = { maxAttempts: 4, attemptsBeforeFallback: 2, waitBeforeFallbackMs: 20_000, timeoutMs: 60_000, maxWaitMs: 90_000, backoffMs: 1_000, sleep: delay, ...options };
    this.#totalRequests = totalRequests;
  }

  /** The models an agent may use, the preferred one first. Throws ModelNotConfiguredError. Sends nothing. */
  modelsFor(agentId: string): ModelRecord[] {
    const agent = this.#registry.agent(agentId);
    const { models, catalog } = this.#registry;
    if (agent.status !== "active") throw new ModelNotConfiguredError(`agent ${agentId} is ${agent.status}`);
    const id = catalog.model_profiles.find((profile) => profile.id === agent.model.profile)?.model;
    if (!id) throw new ModelNotConfiguredError(`no model is chosen for profile ${agent.model.profile}`);
    if (this.#transport.external && !models.approved) throw new ModelNotConfiguredError("the owner has not approved access to the model provider (registries/models.json)");
    const first = this.#model(id);
    return [first, ...first.fallbacks.map((fallback) => this.#model(fallback))];
  }

  async complete(request: ModelRequest): Promise<ModelAnswer> {
    const agent = this.#registry.agent(request.agentId);
    const validators = validatorsFor(request.tools ?? []);
    const requestId = randomUUID();
    const attempts = { count: 0 };
    let messages = request.messages;
    for (let correction = 0; ; correction++) {
      const outcome = await this.#onFirstAvailable(agent, { ...request, messages }, validators, requestId, attempts);
      if ("answer" in outcome) return outcome.answer;
      if (correction === CORRECTIONS || outcome.cutOff) throw new ModelOutputError(outcome.issues);
      messages = [...messages, { role: "assistant", content: outcome.text }, { role: "user", content: `Your reply could not be read:\n- ${outcome.issues.join("\n- ")}\nReply again with only the corrected JSON object.` }];
    }
  }

  #model(id: string): ModelRecord {
    const model = this.#registry.models.models.find((entry) => entry.id === id);
    if (!model) throw new ModelNotConfiguredError(`model ${id} is not in the registry`);
    return model;
  }

  /**
   * A fallback is used only when a model cannot answer now: busy, silent, paused, gone or at its own limit. Never for a request that was refused, a key that
   * is not accepted, or a limit of the owner. A model call has no outside effect, so asking another model repeats nothing.
   */
  async #onFirstAvailable(agent: Agent, request: ModelRequest, validators: Validators, requestId: string, attempts: { count: number }): Promise<Outcome> {
    // Provider data such as thought signatures means nothing to another model, so started tool calls stay where they are.
    const started = request.messages.findLast((message) => message.role === "assistant" && message.toolCalls?.length && message.model);
    const allowed = this.modelsFor(agent.id);
    const models = started && "model" in started ? allowed.filter((model) => model.id === started.model) : allowed;
    if (models.length === 0) throw new ModelNotConfiguredError(`this conversation has tool calls of a model that ${agent.id} may no longer use`);
    const waits: TimedWaitError[] = [];
    let insteadOf: ModelAnswer["insteadOf"];
    for (const [index, model] of models.entries()) {
      const next = models[index + 1];
      try {
        const outcome = await this.#ask(agent, model, request, validators, requestId, attempts, next !== undefined);
        if (insteadOf && "answer" in outcome) outcome.answer.insteadOf = insteadOf;
        return outcome;
      } catch (error) {
        if (error instanceof TimedWaitError) waits.push(error);
        if (!next || !canFallBack(error)) throw this.#soonest(waits, error);
        insteadOf ??= { model: model.id, why: whyNot(error) };
        if (error instanceof ModelRateLimitError && error.scope === "day") this.#tell(`fallback:${model.id}:${error.until.toISOString().slice(0, 10)}`, "model_fallback", `${model.id} has no request left until ${error.until.toISOString()}, in real time. ${next.id} answers in its place, also on the free tier.`);
        this.#log.warn("model fallback", { request: requestId, agent: agent.id, purpose: request.purpose, from: model.id, to: next.id, reason: (error as Error).message });
      }
    }
    throw new Error("unreachable: the last model either answers or throws");
  }

  /** No model could answer. The run waits for the first one that can again, and not for the one that was asked last. */
  #soonest(waits: readonly TimedWaitError[], error: unknown): unknown {
    if (error instanceof ModelFinalError || error instanceof ModelCancelledError) return error;
    const first = waits.toSorted((a, b) => a.until.getTime() - b.until.getTime())[0];
    return first && (error instanceof TimedWaitError || first.until.getTime() - this.#store.wall().getTime() < SHORT_WAIT_MS) ? first : error;
  }
  /** Tells the owner once. */
  #tell(ref: string, kind: string, text: string): void { this.#store.db.tx(() => this.#store.notices.tell(ref, kind, text)); }

  async #ask(agent: Agent, model: ModelRecord, request: ModelRequest, validators: Validators, requestId: string, attempts: { count: number }, another: boolean): Promise<Outcome> {
    const maxAttempts = another ? Math.min(this.#options.maxAttempts, this.#options.attemptsBeforeFallback) : this.#options.maxAttempts;
    const maxWaitMs = another ? Math.min(this.#options.maxWaitMs, this.#options.waitBeforeFallbackMs) : this.#options.maxWaitMs;
    const wire = this.#wire(agent, model, request);
    const reservedInput = estimateInput(wire);
    if (request.maxInputTokens !== undefined && reservedInput > request.maxInputTokens) throw new ModelInvalidRequestError(`about ${reservedInput} input tokens, more than the ${request.maxInputTokens} allowed`);
    if (reservedInput + wire.maxOutputTokens > model.context_tokens) throw new ModelInvalidRequestError(`about ${reservedInput} input tokens do not fit ${model.id}`);
    const { provider, limits } = this.#registry.models;
    const call: Omit<CallSpec, "attempt"> = {
      requestId, agentId: agent.id, runId: request.runId, simulatedDay: request.simulatedDay, purpose: request.purpose,
      provider: provider.id, model: model.id, modelsVersion: this.#registry.models.version, reservedInput, reservedOutput: wire.maxOutputTokens,
      billing: model.billing, costBoundUsd: price(model.price, reservedInput, wire.maxOutputTokens), pricingSource: `${model.billing}: ${model.price_source}`,
    };
    for (let attempt = 1; ; attempt++) {
      const id = await this.#reserve({ ...call, attempt: attempts.count + 1 }, this.#limits(agent, model, request), request.signal, maxWaitMs);
      attempts.count++;
      const fields = { request: requestId, attempt: attempts.count, agent: agent.id, run: request.runId, purpose: request.purpose, model: model.id };
      try {
        const answer = await this.#send(wire, request);
        const ending = endingOf(answer.stopReason);
        // An unknown ending is a failed attempt, like an answer that was lost: another one can be whole. Asking again as before cannot repair a cut or a filter.
        if (ending === "abnormal") throw new AttemptFailure(notWhole(ending, answer.stopReason), { processed: "maybe", retryable: true, status: 200 });
        // "tool_calls" without a call is no such case: the caller can say what is missing, which helps more than the same request again.
        const empty = answer.stopReason?.toLowerCase() === "stop" && !answer.text.trim() && answer.toolCalls.length === 0;
        const pause = this.#finish(id, model, { state: "ok", ...costs(model, answer.usage), reportedModel: answer.reportedModel, httpStatus: 200, ...(ending === "normal" ? {} : { error: notWhole(ending, answer.stopReason) }), health: empty ? "down" : "up" }, fields);
        this.#log.info("model call", { ...fields, outcome: "ok", stop: answer.stopReason, input_tokens: answer.usage?.inputTokens ?? null, total_tokens: answer.usage?.totalTokens ?? null });
        // Nothing to work with and no reason given: worth another attempt, unlike an answer that was cut off or withheld.
        if (!empty) return this.#read(answer, model, validators, requestId, attempts.count);
        if (pause) throw pause;
        if (attempt >= maxAttempts) throw new ModelUnavailableError(model.id, attempt, "the answers were empty", 200);
        await this.#pause(attempt, undefined, request.signal, maxWaitMs);
      } catch (error) {
        if (!(error instanceof AttemptFailure)) throw error;
        const pause = this.#finish(id, model, { state: error.processed === "no" ? "failed" : "unknown", usage: null, costUsd: null, listPriceUsd: null, httpStatus: error.status, error: this.#log.scrub(error.message), health: healthOf(error) }, fields);
        this.#log.warn("model call", { ...fields, outcome: error.processed === "no" ? "failed" : "usage unknown", http_status: error.status, error: error.message });
        if (request.signal?.aborted) throw cancelled(request);
        if (error.status === 429) {
          const now = this.#store.wall().getTime();
          const until = error.dailyQuota ? new Date(nextDay(now, limits.time_zone).getTime() + RESET_MARGIN_MS) : new Date(now + (error.retryAfterMs ?? 60_000));
          this.#store.modelCalls.block(provider.id, model.id, error.dailyQuota ? "day" : "minute", until);
          if (error.dailyQuota) throw new ModelRateLimitError(model.id, "day", "the provider's daily quota is used up", until);
        }
        if (error.keyRefused) this.#tell(`key:${model.id}:${this.#store.wall().toISOString().slice(0, 10)}`, "model_key", `The model provider does not accept our key (${error.message.slice(0, 60)}). No agent can think until DMA_MODEL_API_KEY in .env is right and the operator has been started again.`);
        if (!error.retryable) throw new ModelRefusedError(model.id, error.status ?? 0, error.message, this.#log.scrub(error.detail));
        if (pause) throw pause;
        if (attempt >= maxAttempts) throw new ModelUnavailableError(model.id, attempt, error.message, error.status, error.unreachable);
        // After a 429 the reservation waits for the block to end.
        if (error.status !== 429) await this.#pause(attempt, error.retryAfterMs, request.signal, maxWaitMs, () => new ModelUnavailableError(model.id, attempt, error.message, error.status, error.unreachable));
      }
    }
  }

  /** Records the end of an attempt. When it pauses the model, the run parks at once. When it ends a pause, everybody who waits goes on. */
  #finish(id: number, model: ModelRecord, outcome: CallOutcome, fields: Record<string, unknown>): ModelPausedError | undefined {
    const { db, modelCalls, queue } = this.#store;
    return db.tx(() => {
      const change = modelCalls.finish(id, outcome);
      if (change === undefined) return undefined;
      const { retry_at, pauses } = modelCalls.breaker.of(this.#registry.models.provider.id, model.id)!;
      this.#log.warn("model circuit breaker", { ...fields, change, pauses, retry_at });
      if (change === "opened") return new ModelPausedError(model.id, new Date(retry_at!));
      queue.resume(pausedModel(model.id));
      return undefined;
    });
  }

  #wire(agent: Agent, model: ModelRecord, request: ModelRequest): WireRequest {
    const tools = request.tools ?? [];
    const toolChoice = request.toolChoice ?? "auto";
    const maxOutputTokens = Math.min(request.maxOutputTokens ?? Infinity, agent.model.max_output_tokens, model.max_output_tokens);
    const reasoningEffort = request.reasoningEffort ?? agent.model.reasoning_effort ?? model.reasoning_effort;
    if (model.tool_calls === "native") return { model, system: request.system, messages: request.messages, tools, toolChoice, maxOutputTokens, reasoningEffort };
    const system = tools.length > 0 ? describeTools(request.system, tools, toolChoice === "required") : request.system;
    return { model, system, messages: flatten(request.messages), tools: [], toolChoice, maxOutputTokens, reasoningEffort };
  }

  /** Waits for the provider's limits. An owner limit is final and throws at once. */
  async #reserve(call: CallSpec, limits: CallLimits, signal: AbortSignal | undefined, maxWaitMs: number): Promise<number> {
    const start = this.#store.wall().getTime();
    for (;;) {
      if (signal?.aborted) throw cancelled(call);
      const slot = this.#store.modelCalls.reserve(call, limits);
      if ("id" in slot) return slot.id;
      const now = this.#store.wall().getTime();
      if (now + slot.waitMs > start + maxWaitMs) throw new ModelRateLimitError(call.model, "minute", slot.why, new Date(now + slot.waitMs));
      await this.#options.sleep(slot.waitMs, signal);
    }
  }

  /** Runs one attempt with its time limit, and turns whatever goes wrong into an AttemptFailure. */
  async #send(wire: WireRequest, request: ModelRequest): Promise<WireAnswer> {
    const timeoutMs = request.timeoutMs ?? this.#options.timeoutMs;
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      return await this.#transport.send(wire, request.signal ? AbortSignal.any([timeout, request.signal]) : timeout);
    } catch (error) {
      if (request.signal?.aborted) throw new AttemptFailure("cancelled", { processed: "maybe", retryable: false });
      if (timeout.aborted) throw new AttemptFailure(`no answer within ${timeoutMs} ms`, { processed: "maybe", retryable: true });
      if (error instanceof AttemptFailure) throw error;
      throw new AttemptFailure(`the transport failed (${(error as Error)?.name ?? "unknown"})`, { processed: "maybe", retryable: false });
    }
  }

  async #pause(attempt: number, retryAfterMs: number | undefined, signal: AbortSignal | undefined, maxWaitMs: number, tooLong?: () => Error): Promise<void> {
    const wait = Math.max(retryAfterMs ?? 0, this.#options.backoffMs * 2 ** (attempt - 1));
    if (tooLong && wait > maxWaitMs) throw tooLong();
    await this.#options.sleep(wait, signal);
  }

  #read(answer: WireAnswer, model: ModelRecord, validators: Validators, requestId: string, attempts: number): Outcome {
    let { text, toolCalls } = answer;
    const ending = endingOf(answer.stopReason);
    if (model.tool_calls === "json" && validators.size > 0) {
      const read = readJsonAnswer(text);
      if (!read.ok) return { issues: read.issues, text, cutOff: ending !== "normal" };
      ({ text, toolCalls } = read);
    }
    const seen = new Set<string>();
    toolCalls = toolCalls.map((call) => {
      const id = call.id && !seen.has(call.id) ? call.id : newCallId();
      seen.add(id);
      return { ...call, id };
    });
    const usage = answer.usage;
    // Its JSON can be well formed all the same, for example when a list ends early. Nothing of it is used.
    const proposals = ending === "normal" ? checkProposals(toolCalls, validators) : { toolCalls: [], rejectedCalls: toolCalls.map(({ id, name }) => ({ id, name, reason: `${notWhole(ending, answer.stopReason)}, so nothing in it is used` })) };
    return { answer: {
      text, ...proposals, stopReason: answer.stopReason, model: model.id, usage, costUsd: costs(model, usage).costUsd, attempts, requestId,
      message: { role: "assistant", content: text, model: model.id, ...(toolCalls.length > 0 ? { toolCalls } : {}), ...(answer.provider === undefined ? {} : { provider: answer.provider }) },
    } };
  }

  #limits(agent: Agent, model: ModelRecord, request: ModelRequest): CallLimits {
    const { goal, limits: { model: owner } } = this.#registry.owner;
    const { limits: shared } = this.#registry.models;
    const limits = { ...shared, ...model.limits };
    return {
      agent: { tokensPerDay: agent.budget.tokens_per_day, usdPerDay: agent.budget.usd_per_day_if_paid_use_is_authorized },
      owner: { tokensPerDay: owner.tokens_per_day, tokensPerCycle: owner.tokens_per_cycle, cycleDays: goal.cycle_weeks * 7, usdPerDay: owner.paid_usd_per_day, usdPerCycle: owner.paid_usd_per_cycle },
      provider: { timeZone: limits.time_zone, requestsPerMinute: limits.requests_per_minute, inputTokensPerMinute: limits.input_tokens_per_minute, requestsPerDay: Math.floor(limits.requests_per_day * (request.optional ? OPTIONAL_SHARE : 1)) },
      ...(this.#totalRequests === undefined ? {} : { totalRequests: this.#totalRequests }),
    };
  }
}

type Outcome = { answer: ModelAnswer } | { issues: string[]; text: string; cutOff: boolean };

function canFallBack(error: unknown): boolean {
  return (error instanceof ModelUnavailableError && !error.unreachable) || error instanceof ModelPausedError || error instanceof ModelRateLimitError || (error instanceof ModelRefusedError && error.status === 404);
}
/** For the trace. */
function whyNot(error: unknown): string {
  if (error instanceof ModelPausedError) return "paused after failures in a row";
  if (error instanceof ModelRateLimitError) return error.scope === "day" ? "no request left today" : "at its limit for one minute";
  if (error instanceof ModelRefusedError) return "not offered any more";
  return error instanceof ModelUnavailableError && error.status !== null ? `no answer: HTTP ${error.status}` : "no answer in time";
}

/** A refusal is an answer: the model works. Our own stop and a rate limit say nothing about it. */
function healthOf({ status, retryable }: AttemptFailure): Health {
  if (status === 429) return "unclear";
  return retryable ? "down" : status === null ? "unclear" : "up";
}

function cancelled({ purpose }: { purpose: string }): ModelCancelledError {
  return new ModelCancelledError(`the model call for ${purpose} was cancelled`);
}

/** A cautious estimate: one token for three bytes of everything that is sent, provider data included. */
function estimateInput({ system, messages, tools }: WireRequest): number {
  return estimateTokens(system) + estimateTokens(JSON.stringify(messages satisfies ModelMessage[])) + (tools.length > 0 ? estimateTokens(JSON.stringify(tools)) : 0) + FRAMING * (messages.length + 1);
}

function price(perMillion: ModelRecord["price"], input: number, output: number): number | null {
  return perMillion && (input * perMillion.input + output * perMillion.output) / 1_000_000;
}

/** Everything beyond the input is charged as output, which includes thinking that is reported only in the total. */
function costs(model: ModelRecord, usage: Usage | null): { usage: Usage | null; costUsd: number | null; listPriceUsd: number | null } {
  if (!usage) return { usage, costUsd: null, listPriceUsd: null };
  const output = usage.totalTokens - usage.inputTokens;
  return { usage, costUsd: price(model.price, usage.inputTokens, output), listPriceUsd: price(model.list_price, usage.inputTokens, output) };
}
