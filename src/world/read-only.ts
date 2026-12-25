import { withWorld, type WorldAccess } from "./client.ts";
import type { WorldTool } from "./catalogue.ts";

/**
 * The tools of the market that only read, by their own descriptions of 2026-12-25. ask_person is not one of them: it speaks to somebody. Neither is
 * crm_request_discount, which "checks" for a decision but takes an idempotency key.
 */
export const READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  "view", "policy_list", "policy_read", "crm_list_leads", "crm_get_lead", "crm_get_delivery_order", "teamchat_get_approval",
  "calendar_list_slots", "calendar_list_bookings", "world_channel_list", "world_channel_inbox", "world_channel_metrics",
]);

export interface WorldRead { tool: string; arguments: Record<string, unknown> }
export interface WorldAnswer extends WorldRead { at: string; is_error: boolean; structured: unknown; text: string }

/** Why a tool may not be read, or null. The list above and the schema that the world has published have to agree. */
export function readProblem(tool: string, published: readonly WorldTool[]): string | null {
  if (!READ_ONLY_TOOLS.has(tool)) return `${tool} is not on the list of tools that only read`;
  const found = published.find(({ name }) => name === tool);
  if (!found) return `the world of this session has no tool ${tool}`;
  if ("idempotency_key" in ((found.input_schema as { properties?: object } | null)?.properties ?? {})) return `${tool} takes an idempotency key, so it changes something`;
  return null;
}

/**
 * Reads from the world of a session, one call after the other, and none is repeated: each one may cost simulated time. Every call is checked before
 * the first is made. problem is asked again before each call, so a stop or the end of the session ends the reading, and so does an answer that the
 * run is over. Each answer is told at once.
 */
export async function readWorld(access: WorldAccess & { expiresAt: string }, reads: readonly WorldRead[], { published, problem, answered, timeoutMs = 20_000, now = () => new Date() }: {
  published: readonly WorldTool[]; problem: () => string | null; answered: (answer: WorldAnswer) => void; timeoutMs?: number; now?: () => Date;
}): Promise<void> {
  for (const { tool } of reads) {
    const refused = readProblem(tool, published);
    if (refused) throw new Error(refused);
  }
  const allowed = () => {
    const why = problem() ?? (Date.parse(access.expiresAt) > now().getTime() ? null : "the token has expired");
    if (why) throw new Error(`reading has ended: ${why}`);
  };
  allowed();
  const signal = AbortSignal.timeout(timeoutMs * (reads.length + 1));
  await withWorld(access, { timeoutMs, signal }, async (client) => {
    for (const { tool, arguments: input } of reads) {
      allowed();
      const answer = await client.callTool({ name: tool, arguments: input }, undefined, { timeout: timeoutMs, signal });
      const text = (Array.isArray(answer.content) ? answer.content : []).map((part: { text?: unknown }) => (typeof part.text === "string" ? part.text : "")).join("\n");
      answered({ at: now().toISOString(), tool, arguments: input, is_error: answer.isError === true, structured: answer.structuredContent ?? null, text });
      // Seen on 2026-12-25, a moment before the stop reached us.
      if (answer.isError === true && /"run_ended"/.test(text + JSON.stringify(answer.structuredContent ?? null))) throw new Error("reading has ended: the run is over");
    }
  });
}
