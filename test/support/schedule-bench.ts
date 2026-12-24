import { call } from "./agent-bench.ts";
import { DeliveryBench } from "./delivery-bench.ts";
import { MESSAGE_WORKFLOW } from "../../src/jobs/market.ts";
import type { OwnerReport } from "../../src/schedule/report.ts";

export const NUMBERS = { first_messages: 2, answering_teams: 1, qualified_calls: 0, signed_pilots: 0 };
export const forecast = (change: Partial<typeof NUMBERS> = {}, reason = "nothing has been sent yet") => call("record_forecast", { ...NUMBERS, ...change, reason });

/** The real operator with its scheduler. The first day is Monday, 2027-01-04. */
export class ScheduleBench extends DeliveryBench {
  override scheduled = true;

  /** The first look has set the beginning of the cycle. */
  override async open(): Promise<this> {
    await super.open();
    await this.work();
    return this;
  }

  /** The planning runs so far, by what started them. */
  planned(trigger?: string): string[] {
    return this.store.db.all<{ event_id: string }>("SELECT event_id FROM runs JOIN inbound_events e ON e.id = event WHERE workflow = 'agent' AND prospect_id IS NULL ORDER BY e.id").map(({ event_id }) => event_id).filter((id) => trigger === undefined || id.startsWith(`${trigger}:`));
  }
  told(kind: string): string[] { return this.store.notices.all().filter((notice) => notice.kind === kind).map(({ text }) => text); }
  report(week: number): OwnerReport { return this.store.schedule.lastReport<OwnerReport>(week)!; }
  requests(agent = "lead"): number { return this.count("model_calls", `agent_id = '${agent}'`); }
  /** A message arrives, and nobody works on it yet. */
  arrives(prospect: string, text: string, eventId: string): { duplicate: boolean } {
    return this.store.queue.accept({ source: "mail", eventId, kind: "message", payload: { prospect, person: "ada", text } }, { workflow: MESSAGE_WORKFLOW, maxAttempts: 3 });
  }
}
