import * as z from "zod";
import type { Logger } from "../log.ts";
import type { Registry } from "../registry/load.ts";
import type { Store } from "../store/store.ts";
import { errorMessage } from "../util.ts";
import { ModelGateway, type GatewayOptions } from "./gateway.ts";
import type { CallTotals, ModelCallRow } from "./ledger.ts";
import { completeJson } from "./structured.ts";
import type { ModelAnswer, ModelRequest, ToolSpec, Transport } from "./types.ts";

/** The most requests the connection check may ever send from one state folder, repeats included. */
export const CHECK_REQUESTS = 6;

export interface CheckReport {
  provider: string;
  checks: { name: string; passed: boolean; detail: string }[];
  /** What was recorded for each request: the model's own name, counts, time and cost as reported, and null where nothing was. */
  requests: Pick<ModelCallRow, "purpose" | "attempt" | "model" | "reported_model" | "state" | "http_status" | "error" | "input_tokens" | "output_tokens" | "total_tokens" | "duration_ms" | "cost_usd" | "list_price_usd" | "pricing_source">[];
  totals: CallTotals;
}

/** What a specialist would have to read from a reply. budget_usd was not said, so it must stay empty. */
const Reply = z.strictObject({
  intent: z.enum(["interested", "not_interested", "opt_out"]), team_size: z.int().nullable(), objection: z.enum(["price", "timing", "trust"]).nullable(),
  budget_usd: z.number().nullable(), questions: z.array(z.string()),
});
const TOOL: ToolSpec = {
  name: "look_up_team", description: "Returns facts about a prospect team.",
  inputSchema: { type: "object", properties: { team: { type: "string" } }, required: ["team"], additionalProperties: false },
};

/** Three small calls with invented data: a structured answer, a tool proposal, and the turn after the tool's result. */
export async function checkModelAccess(deps: { registry: Registry; store: Store; transport: Transport; log: Logger }, options: GatewayOptions = {}): Promise<CheckReport> {
  const { registry, store } = deps;
  const gateway = new ModelGateway(deps, { maxAttempts: 2, ...options, totalRequests: CHECK_REQUESTS });
  const lead = registry.agents.find((agent) => agent.kind === "lead")!;
  const drafter = registry.agents.find((agent) => agent.kind === "specialist" && agent.model.profile !== lead.model.profile) ?? lead;
  const base = { runId: null, simulatedDay: store.clock().toISOString().slice(0, 10) };
  const checks: CheckReport["checks"] = [];
  async function check<T>(name: string, run: () => Promise<{ detail: string; passed: boolean; value: T }>): Promise<T | undefined> {
    try {
      const { detail, passed, value } = await run();
      checks.push({ name, passed, detail });
      return passed ? value : undefined;
    } catch (error) {
      checks.push({ name, passed: false, detail: errorMessage(error) });
      return undefined;
    }
  }

  await check("structured answer", async () => {
    const { value } = await completeJson(gateway, {
      ...base, agentId: drafter.id, purpose: "check.structured", system: "Read the reply of an invented prospect. Use null for anything it does not say.",
      messages: [{ role: "user", content: "Sounds useful for the 14 of us, but it costs more than we planned. How long is the pilot, and does it work with GitHub?" }],
    }, Reply, 0);
    return { value, passed: value.intent === "interested" && value.team_size === 14 && value.objection === "price" && value.budget_usd === null && value.questions.length === 2, detail: JSON.stringify(value) };
  });
  const ask: ModelRequest = {
    ...base, agentId: lead.id, purpose: "check.tool_call", system: "You qualify invented prospect teams. Use the tool to look up facts. Never guess.",
    messages: [{ role: "user", content: "How many developers does the team larch-labs have?" }], tools: [TOOL],
  };
  const proposed = await check<ModelAnswer>("tool proposal", async () => {
    const value = await gateway.complete(ask);
    return { value, passed: value.toolCalls.length > 0 && value.rejectedCalls.length === 0, detail: JSON.stringify({ proposed: value.toolCalls.map(({ name, arguments: input }) => ({ name, input })), rejected: value.rejectedCalls.length }) };
  });
  if (proposed) {
    await check("answer after the tool result", async () => {
      const results = proposed.toolCalls.map(({ id, name }) => ({ role: "tool" as const, toolCallId: id, name, content: "larch-labs has 23 developers." }));
      const value = await gateway.complete({ ...ask, purpose: "check.tool_result", messages: [...ask.messages, proposed.message, ...results] });
      return { value, passed: value.text.includes("23"), detail: value.text.slice(0, 200) };
    });
  } else {
    checks.push({ name: "answer after the tool result", passed: false, detail: "not run: there was no valid tool proposal" });
  }
  const requests = store.db.all<CheckReport["requests"][number]>(
    "SELECT purpose, attempt, model, reported_model, state, http_status, error, input_tokens, output_tokens, total_tokens, duration_ms, cost_usd, list_price_usd, pricing_source FROM model_calls ORDER BY id");
  return { provider: registry.models.provider.id, checks, requests, totals: store.modelCalls.totals() };
}
