// Adapted from Week 2 verified-delivery-harness, src/model/gateway.ts and ratelimit.ts (classify429) @ 4d20e97.
// Changed here: tool calls are sent and read, opaque provider data is returned unchanged, usage of an empty answer is kept,
// and error messages hold only the status and the provider's error code. Only the OpenAI-compatible format was taken over.
import { errorMessage } from "../util.ts";
import { AttemptFailure } from "./errors.ts";
import type { ModelMessage, Transport, Usage, WireAnswer, WireRequest, WireToolCall } from "./types.ts";

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/;
const NOT_SENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"]);

/** POST {baseUrl}/chat/completions, not streamed. Redirects are refused, so the key never reaches another address. */
export class OpenAiTransport implements Transport {
  readonly external: boolean;
  #url: string;
  #key: string;

  constructor(baseUrl: string, key: string) {
    const url = new URL(baseUrl);
    this.external = !LOOPBACK.test(url.hostname);
    if (this.external && url.protocol !== "https:") throw new Error("a model provider needs an https address");
    if (key.trim() === "") throw new Error("the model provider needs a key (DMA_MODEL_API_KEY)");
    this.#url = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
    this.#key = key;
  }

  async send(request: WireRequest, signal: AbortSignal): Promise<WireAnswer> {
    let response: Response;
    let body: string;
    try {
      response = await fetch(this.#url, {
        method: "POST", redirect: "error", signal,
        headers: { "content-type": "application/json", authorization: `Bearer ${this.#key}` },
        body: JSON.stringify(encode(request)),
      });
    } catch (error) {
      const code = networkCode(error);
      const sent = code === undefined || !NOT_SENT.has(code);
      throw new AttemptFailure(`network failure (${code ?? errorMessage(error)})`, { processed: sent ? "maybe" : "no", retryable: true, unreachable: true });
    }
    try {
      body = await response.text();
    } catch {
      throw new AttemptFailure("the answer was lost on the way", { processed: "maybe", retryable: true, status: response.status });
    }
    if (!response.ok) throw refusal(response, body);
    return decode(body);
  }
}

function encode({ model, system, messages, tools, toolChoice, maxOutputTokens, reasoningEffort }: WireRequest): Record<string, unknown> {
  return {
    model: model.id,
    max_tokens: maxOutputTokens,
    messages: [{ role: "system", content: system }, ...messages.map(encodeMessage)],
    ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
    ...(tools.length > 0 ? {
      tools: tools.map(({ name, description, inputSchema }) => ({ type: "function", function: { name, description, parameters: inputSchema } })),
      tool_choice: toolChoice,
    } : {}),
  };
}

function encodeMessage(message: ModelMessage): Record<string, unknown> {
  if (message.role === "user") return { role: "user", content: message.content };
  if (message.role === "tool") return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
  const extra = message.provider === undefined ? {} : { extra_content: message.provider };
  if (!message.toolCalls?.length) return { role: "assistant", content: message.content, ...extra };
  return {
    role: "assistant",
    content: message.content || null,
    ...extra,
    tool_calls: message.toolCalls.map(({ id, name, argumentsText, provider }) => ({
      id, type: "function", function: { name, arguments: argumentsText }, ...(provider === undefined ? {} : { extra_content: provider }),
    })),
  };
}

interface ChatCompletion {
  model?: unknown;
  choices?: { finish_reason?: unknown; message?: { content?: unknown; extra_content?: unknown; tool_calls?: { id?: unknown; function?: { name?: unknown; arguments?: unknown }; extra_content?: unknown }[] | null } }[];
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; total_tokens?: unknown; prompt_tokens_details?: { cached_tokens?: unknown } | null } | null;
}

function decode(body: string): WireAnswer {
  let json: ChatCompletion | null;
  try {
    json = JSON.parse(body) as ChatCompletion | null;
  } catch {
    throw new AttemptFailure("the answer was not JSON", { processed: "maybe", retryable: true, status: 200 });
  }
  const choice = json?.choices?.[0];
  if (!choice?.message) throw new AttemptFailure("the answer held no message", { processed: "maybe", retryable: true, status: 200 });
  const { message } = choice;
  return {
    text: typeof message.content === "string" ? message.content : "",
    toolCalls: (Array.isArray(message.tool_calls) ? message.tool_calls : []).map((call): WireToolCall => ({
      id: typeof call.id === "string" ? call.id : "",
      name: typeof call.function?.name === "string" ? call.function.name : "",
      argumentsText: typeof call.function?.arguments === "string" ? call.function.arguments : JSON.stringify(call.function?.arguments ?? null),
      ...(call.extra_content === undefined ? {} : { provider: call.extra_content }),
    })),
    stopReason: typeof choice.finish_reason === "string" ? choice.finish_reason : null,
    usage: readUsage(json?.usage),
    reportedModel: typeof json?.model === "string" ? json.model : null,
    ...(message.extra_content === undefined ? {} : { provider: message.extra_content }),
  };
}

function readUsage(usage: ChatCompletion["usage"]): Usage | null {
  const count = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null);
  const inputTokens = count(usage?.prompt_tokens);
  const outputTokens = count(usage?.completion_tokens);
  if (inputTokens === null || outputTokens === null) return null;
  return { inputTokens, outputTokens, cachedInputTokens: count(usage?.prompt_tokens_details?.cached_tokens), totalTokens: Math.max(count(usage?.total_tokens) ?? 0, inputTokens + outputTokens) };
}

/** Names of Google's quotas, in our words. The value beside them is the limit that the provider really applies to this project and model. */
const QUOTAS: readonly [RegExp, string][] = [[/requests\w*per[ _-]?day/i, "requests a day"], [/requests\w*per[ _-]?minute/i, "requests a minute"], [/tokens?\w*per[ _-]?day/i, "tokens a day"], [/tokens?\w*per[ _-]?minute/i, "input tokens a minute"]];
/** Which limits a 429 names, for example "500 requests a day". Empty when it names none, as Google's sometimes do. */
function limitsIn(body: string): string[] {
  const ids = [...body.matchAll(/"quotaId"\s*:\s*"([\w.-]{1,120})"(?:(?!"quotaId")[\s\S]){0,400}?(?:"quotaValue"\s*:\s*"?(\d{1,12})|(?="quotaId"|$))/g)];
  return [...new Set(ids.flatMap(([, id, value]) => { const name = QUOTAS.find(([pattern]) => pattern.test(id!))?.[1]; return name ? [`${value ? `${value} ` : ""}${name}`] : []; }))];
}

/** 429 and 503: not worked on, try again. Other 5xx: perhaps worked on, try again. Everything else is final. */
function refusal(response: Response, body: string): AttemptFailure {
  const { status } = response;
  const code = /"(?:status|code|type)"\s*:\s*"([A-Za-z][\w.-]{2,60})"/.exec(body)?.[1];
  const limits = status === 429 ? limitsIn(body) : [];
  const why = `HTTP ${status}${code ? ` ${code}` : ""}${status === 429 ? `, limit: ${limits.join(", ") || "not named"}` : ""}`;
  const busy = status === 429 || status === 503;
  const delay = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(body);
  return new AttemptFailure(why, {
    status, processed: status >= 500 && !busy ? "maybe" : "no", retryable: busy || status >= 500,
    retryAfterMs: retryAfter(response.headers.get("retry-after")) ?? (delay ? Math.ceil(Number(delay[1]) * 1000) : undefined),
    dailyQuota: status === 429 && /per[ _-]?day|daily/i.test(body),
    keyRefused: status === 401 || status === 403 || (status === 400 && /API_KEY_INVALID|API key not valid|API key expired/i.test(body)),
    detail: body.slice(0, 500),
  });
}

function retryAfter(value: string | null): number | undefined {
  if (value === null || value.trim() === "") return undefined;
  const ms = /^\d+$/.test(value.trim()) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(ms) ? Math.max(0, ms) : undefined;
}

function networkCode(error: unknown): string | undefined {
  for (let current = error, depth = 0; depth < 4 && typeof current === "object" && current !== null; depth++) {
    const { code, cause } = current as { code?: unknown; cause?: unknown };
    if (typeof code === "string") return code;
    current = cause;
  }
  return undefined;
}
