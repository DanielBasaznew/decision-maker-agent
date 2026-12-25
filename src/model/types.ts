import type { ModelRecord } from "../registry/schema.ts";

/** A tool the model may propose. The gateway never runs one. */
export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema of the arguments, as MCP and LangChain tools provide it. */
  inputSchema: Record<string, unknown>;
}

/** A tool call as the model wrote it. */
export interface WireToolCall {
  id: string;
  name: string;
  argumentsText: string;
  /** Data that belongs to the provider, such as Gemini's thought signature. Send it back unchanged. */
  provider?: unknown;
}

export interface AssistantMessage {
  role: "assistant";
  content: string;
  toolCalls?: WireToolCall[];
  /** The model that wrote it. Tool calls are continued by the same model. */
  model?: string;
  provider?: unknown;
}

export type ModelMessage = { role: "user"; content: string } | AssistantMessage | { role: "tool"; toolCallId: string; name: string; content: string };

export interface ModelRequest {
  agentId: string;
  /** The run this call works for. null only outside a run, such as the connection check. */
  runId: string | null;
  /** YYYY-MM-DD on the clock of the simulation. Token and money limits count per simulated day. */
  simulatedDay: string;
  /** What the call is for, for example "plan". Stored, so never put a prospect's data in it. */
  purpose: string;
  system: string;
  messages: ModelMessage[];
  tools?: ToolSpec[];
  toolChoice?: "auto" | "required";
  /** Lowers the limit in the agent's record. It cannot raise it. */
  maxOutputTokens?: number;
  /** Instead of the effort in the records, for example less thinking after an answer that was cut off. */
  reasoningEffort?: "minimal" | "low";
  /** Refuse, before sending, a request whose estimated input is larger. */
  maxInputTokens?: number;
  /** The work can go on without this answer. It leaves the last part of a day's requests to the calls that cannot. */
  optional?: boolean;
  /** Per attempt. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** Counts reported by the provider. */
export interface Usage {
  inputTokens: number;
  cachedInputTokens: number | null;
  outputTokens: number;
  /** May be more than input plus output, because some providers count the model's thinking only here. */
  totalTokens: number;
}

/** A proposal whose tool was offered and whose arguments match its schema. That does not make it allowed: the policy gate decides. */
export interface ToolProposal {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ModelAnswer {
  text: string;
  toolCalls: ToolProposal[];
  /** Proposals that must not be run: unknown tool or invalid arguments. Tell the model why. */
  rejectedCalls: { id: string; name: string; reason: string }[];
  /** Append this unchanged to the conversation before the results of the tools. */
  message: AssistantMessage;
  /** As the provider names it; endingOf() says what it means. Every proposal of an answer that did not end normally stands in rejectedCalls. */
  stopReason: string | null;
  model: string;
  /** Set when a fallback answered: which model was meant to, and why it could not. */
  insteadOf?: { model: string; why: string };
  /** null when the provider did not report it. Nothing is estimated here. */
  usage: Usage | null;
  /** null when nothing is billed per call or the usage is unknown. */
  costUsd: number | null;
  attempts: number;
  /** Groups the attempts of this call in model_calls. */
  requestId: string;
}

/** One request in the form a provider gets it. For a model without native tools, tools is empty and the messages are plain text. */
export interface WireRequest {
  model: ModelRecord;
  system: string;
  messages: ModelMessage[];
  tools: ToolSpec[];
  toolChoice: "auto" | "required";
  maxOutputTokens: number;
  /** null: the provider's own default. */
  reasoningEffort: string | null;
}

export interface WireAnswer {
  text: string;
  toolCalls: WireToolCall[];
  stopReason: string | null;
  usage: Usage | null;
  /** The model name in the provider's answer. */
  reportedModel: string | null;
  provider?: unknown;
}

/** How requests reach a model. Another kind of access needs only another transport. */
export interface Transport {
  /** True when requests leave this machine. The gateway then requires the owner's approval of the model access. */
  readonly external: boolean;
  /** One attempt, without retries. Throws AttemptFailure. */
  send(request: WireRequest, signal: AbortSignal): Promise<WireAnswer>;
}
