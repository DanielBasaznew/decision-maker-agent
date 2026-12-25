import type { MemoryWrite } from "../memory/schema.ts";
import { MemoryError } from "../memory/memory.ts";
import { AccessError, type AgentSession } from "../memory/session.ts";
import type { RunContext } from "../jobs/worker.ts";
import { isPlainYes } from "../policy/market.ts";
import { spokenIn } from "./forms.ts";
import { Knowledge, type Mail } from "./knowledge.ts";
import { slotText } from "./sentences.ts";
import type { Done } from "./steps.ts";
import type { MarketParts } from "./work.ts";

/**
 * What the agents of a session remember about a customer, for the others who work with them: what the customer has told us, and what either side has promised.
 * It names the act that proves it, and Memory checks that act. Stages, approvals and orders have their own records and are not copied. The session ends, and
 * the memory of it with it.
 */
export function remember({ store, log }: MarketParts, { lease, runId }: RunContext, session: AgentSession, mail: Mail, done: readonly Done[]): void {
  const know = new Knowledge(store);
  for (const step of done) {
    const source = { action: step.act };
    const said = () => spokenIn(step.result).slice(0, 2_000);
    const promise = (key: string, by: "us" | "them", text: string, due: string | null = null): MemoryWrite => ({ kind: "commitment", key, value: { by, text, due, status: "open", product: null }, source, confidence: "confirmed" });
    try {
      let entry: MemoryWrite | undefined;
      if (step.tool === "market_ask_person" && step.person === mail.person) entry = { kind: "fact", key: `said-${step.question}`, value: { text: said(), important: true }, source, confidence: "confirmed" };
      else if (step.tool === "market_book_call") { const slot = /^call (.+)$/.exec(step.name)?.[1]; if (slot) entry = promise("call", "us", `Call with the owner, ${slotText(slot)}`, know.timeOf(slot)?.toISOString().slice(0, 10) ?? null); }
      else if (step.tool === "market_ask_agreement") { const cents = Number(/(\d+)$/.exec(step.name)?.[1]); if (isPlainYes(said(), cents)) entry = promise("offer", "them", `They have accepted our offer at USD ${cents / 100}: "${said().slice(0, 400)}"`); }
      else if (step.tool === "market_submit_order" && step.name === "order") entry = promise("pilot-order", "us", "Their pilot is ordered as they accepted it.");
      if (!entry) continue;
      const write = entry;
      store.queue.fenced(lease, () => {
        const before = session.read(write.kind === "fact" ? "prospect" : "operational", [write.kind]).find(({ key }) => key === write.key);
        const same = before && JSON.stringify(before.value) === JSON.stringify(write.value);
        if (!same) session.write({ ...write, ...(before ? { replaces: before.id } : {}) });
      });
    } catch (error) {
      // The records of the market count. Without the note the others only know less.
      if (!(error instanceof MemoryError) && !(error instanceof AccessError)) throw error;
      log.warn("a note about a customer could not be kept", { run_id: runId, step: step.name, error });
    }
  }
}
