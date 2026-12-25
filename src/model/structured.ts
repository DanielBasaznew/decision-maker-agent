// Adapted from Week 2 verified-delivery-harness, src/model/structured.ts (completeJson) @ 4d20e97.
// Changed here: the model is shown the schema, and an answer that was cut off is not asked for again.
import * as z from "zod";
import { endingOf, notWhole } from "./ending.ts";
import { ModelOutputError } from "./errors.ts";
import type { ModelGateway } from "./gateway.ts";
import { issuesOf, parseObject } from "./proposals.ts";
import type { ModelAnswer, ModelRequest } from "./types.ts";

/**
 * Asks for one JSON object of the given form. The answer is checked here and never trusted. After a mismatch the model is told
 * what is wrong and may correct it. Each correction is a normal call that counts against every limit. It works with every
 * model, because it does not depend on a provider's own structured output.
 */
export async function completeJson<T>(gateway: ModelGateway, request: Omit<ModelRequest, "tools" | "toolChoice">, schema: z.ZodType<T>, corrections = 1): Promise<{ value: T; answers: ModelAnswer[] }> {
  const system = `${request.system}\n\nReply with exactly one JSON object and nothing else: no prose and no code fences. It must match this JSON Schema:\n${JSON.stringify(z.toJSONSchema(schema))}`;
  const answers: ModelAnswer[] = [];
  let messages = request.messages;
  for (let correction = 0; ; correction++) {
    const answer = await gateway.complete({ ...request, system, messages });
    answers.push(answer);
    const ending = endingOf(answer.stopReason);
    if (ending !== "normal") throw new ModelOutputError([notWhole(ending, answer.stopReason)]);
    const parsed = parseObject(answer.text);
    const checked = parsed.ok ? schema.safeParse(parsed.value) : undefined;
    if (checked?.success) return { value: checked.data, answers };
    const issues = parsed.ok ? issuesOf(checked!.error!) : [parsed.reason];
    if (correction >= corrections) throw new ModelOutputError(issues);
    messages = [...messages, answer.message, { role: "user", content: `Your reply did not match the required form:\n- ${issues.join("\n- ")}\nReply again with only the corrected JSON object.` }];
  }
}
