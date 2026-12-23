import { randomUUID } from "node:crypto";
import * as z from "zod";
import { errorMessage } from "../util.ts";
import { ModelInvalidRequestError } from "./errors.ts";
import type { ModelAnswer, ModelMessage, ToolSpec, WireToolCall } from "./types.ts";

export type Validators = ReadonlyMap<string, z.ZodType>;

/** Compiles the schemas of the offered tools. A tool that cannot be checked is refused before anything is sent. */
export function validatorsFor(tools: ToolSpec[]): Validators {
  const validators = new Map<string, z.ZodType>();
  for (const { name, inputSchema } of tools) {
    if (validators.has(name)) throw new ModelInvalidRequestError(`tool ${name} is offered twice`);
    if (inputSchema["type"] !== "object") throw new ModelInvalidRequestError(`the arguments of tool ${name} must be a JSON object`);
    try {
      validators.set(name, z.fromJSONSchema(inputSchema as Parameters<typeof z.fromJSONSchema>[0]));
    } catch (error) {
      throw new ModelInvalidRequestError(`the argument schema of tool ${name} cannot be checked: ${errorMessage(error)}`);
    }
  }
  return validators;
}

/** Separates proposals that are well formed from those that must not be run. */
export function checkProposals(calls: WireToolCall[], validators: Validators): Pick<ModelAnswer, "toolCalls" | "rejectedCalls"> {
  const toolCalls: ModelAnswer["toolCalls"] = [];
  const rejectedCalls: ModelAnswer["rejectedCalls"] = [];
  for (const { id, name, argumentsText } of calls) {
    const validator = validators.get(name);
    if (!validator) {
      rejectedCalls.push({ id, name, reason: `there is no tool with this name; the tools are ${[...validators.keys()].join(", ") || "none"}` });
      continue;
    }
    const parsed = parseArguments(argumentsText);
    const checked = parsed.ok ? validator.safeParse(parsed.value) : undefined;
    if (checked?.success) toolCalls.push({ id, name, arguments: checked.data as Record<string, unknown> });
    else rejectedCalls.push({ id, name, reason: parsed.ok ? `invalid arguments: ${issuesOf(checked!.error!).join("; ")}` : `invalid arguments: ${parsed.reason}` });
  }
  return { toolCalls, rejectedCalls };
}

export function issuesOf(error: z.ZodError): string[] {
  return error.issues.slice(0, 12).map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`);
}

// ---- Tool calls as JSON, for a model without native tool calling -------------------------------

const JsonAnswer = z.strictObject({
  text: z.string().default(""),
  tool_calls: z.array(z.strictObject({ id: z.string().optional(), name: z.string(), arguments: z.record(z.string(), z.unknown()) })).default([]),
});

export function describeTools(system: string, tools: ToolSpec[], required: boolean): string {
  return `${system}

You can propose tool calls. The tools, with the JSON Schema of their arguments:
${JSON.stringify(tools.map(({ name, description, inputSchema }) => ({ name, description, arguments: inputSchema })))}

Reply with exactly one JSON object and nothing else, in this form:
{"text": "<your message, may be empty>", "tool_calls": [{"name": "<tool>", "arguments": {}}]}
${required ? "Propose at least one tool call." : "Use an empty tool_calls list when no tool is needed."} Results of tools arrive in a later message.`;
}

/** The conversation as plain text turns, with tool calls and their results written out as JSON. */
export function flatten(messages: ModelMessage[]): ModelMessage[] {
  return messages.map((message) => {
    if (message.role === "tool") return { role: "user", content: JSON.stringify({ tool_result: { id: message.toolCallId, name: message.name, content: message.content } }) };
    if (message.role === "assistant" && message.toolCalls?.length) {
      const calls = message.toolCalls.map(({ id, name, argumentsText }) => {
        const parsed = parseArguments(argumentsText);
        return { id, name, arguments: parsed.ok ? parsed.value : {} };
      });
      return { role: "assistant", content: JSON.stringify({ text: message.content, tool_calls: calls }) };
    }
    return message;
  });
}

export function readJsonAnswer(text: string): { ok: true; text: string; toolCalls: WireToolCall[] } | { ok: false; issues: string[] } {
  const parsed = parseObject(text);
  if (!parsed.ok) return { ok: false, issues: [parsed.reason] };
  const checked = JsonAnswer.safeParse(parsed.value);
  if (!checked.success) return { ok: false, issues: issuesOf(checked.error) };
  return { ok: true, text: checked.data.text, toolCalls: checked.data.tool_calls.map((call) => ({ id: newCallId(), name: call.name, argumentsText: JSON.stringify(call.arguments) })) };
}

export function newCallId(): string {
  return `call_${randomUUID()}`;
}

type Parsed = { ok: true; value: Record<string, unknown> } | { ok: false; reason: string };

/** Strict, unlike parseObject(): nothing is searched for or repaired in arguments that lead to an action. */
function parseArguments(text: string): Parsed {
  try {
    const value: unknown = JSON.parse(text.trim() || "{}");
    if (typeof value === "object" && value !== null && !Array.isArray(value)) return { ok: true, value: value as Record<string, unknown> };
    return { ok: false, reason: "not a JSON object" };
  } catch {
    return { ok: false, reason: "not valid JSON" };
  }
}

// Ported from Week 2 verified-delivery-harness, src/model/structured.ts (parseJsonObject) @ 4d20e97, unchanged in behaviour.
export function parseObject(text: string): Parsed {
  let source = text.trim();
  source = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(source)?.[1]?.trim() ?? source;
  if (!source.startsWith("{")) {
    const start = source.indexOf("{");
    const end = source.lastIndexOf("}");
    if (start < 0 || end <= start) return { ok: false, reason: "no JSON object found" };
    source = source.slice(start, end + 1);
  }
  try {
    return { ok: true, value: JSON.parse(source) as Record<string, unknown> };
  } catch {
    return { ok: false, reason: "not valid JSON" };
  }
}
