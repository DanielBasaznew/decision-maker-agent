import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Endpoint, type EndpointOptions } from "../../src/endpoint/endpoint.ts";
import { Reception } from "../../src/endpoint/reception.ts";
import { WorkLoop } from "../../src/jobs/loop.ts";
import type { Workflow } from "../../src/jobs/worker.ts";
import { Worker } from "../../src/jobs/worker.ts";
import { MARKET_WORKFLOW } from "../../src/jobs/market.ts";
import { loadRegistry } from "../../src/registry/load.ts";
import { SecretBox } from "../../src/secrets.ts";
import { Store } from "../../src/store/store.ts";
import { silent } from "./state.ts";

export const TOKEN = "world-token-that-must-not-be-readable-anywhere";
export const start = (runId = "run-1", change: Record<string, unknown> = {}) => ({
  run_id: runId, client_name: "Invented client", brief: "Sell pilots.", goal: { text: "Two pilots", measure: "signed_pilots" },
  world: { mcp_url: "https://simhours.10academy.org/api/mcp/world", operator_token: TOKEN, expires_at: "2099-01-01T00:00:00Z" }, virtual_now: "2027-01-04T08:00:00Z", ...change,
});
export const event = (eventId = "evt-1", change: Record<string, unknown> = {}) => ({ event_id: eventId, kind: "mail.received", virtual_now: "2027-01-04T09:00:00Z", payload: { anything: "as sent" }, ...change });
export const stop = (stopId = "stop-1", change: Record<string, unknown> = {}) => ({ stop_id: stopId, reason: "end of the exercise", virtual_now: "2027-01-04T10:00:00Z", ...change });

/** The endpoint on a database file, with the work done by the workflow of the test. */
export class EndpointBench {
  readonly dir = mkdtempSync(join(tmpdir(), "dma-endpoint-"));
  readonly box = new SecretBox("test key");
  store!: Store;
  endpoint!: Endpoint;
  reception!: Reception;
  loop!: WorkLoop;
  work: Workflow = async () => {};
  readable: string[] = ["mail.received"];

  #after: EndpointOptions["answerAfterWork"];

  constructor(after?: EndpointOptions["answerAfterWork"]) { this.#after = after; this.open(); }

  /** Again after close(): as after a restart. */
  open(): void {
    this.store = Store.forMarket(join(this.dir, "operator.db"));
    const worker = new Worker({ store: this.store, log: silent, workflows: { [MARKET_WORKFLOW]: (context) => this.work(context) }, stopCheckMs: 20 });
    this.loop = new WorkLoop({ runNext: (signal) => worker.runNext(signal), nextDue: () => this.store.queue.nextDue(), now: this.store.wall, log: silent });
    this.endpoint = new Endpoint({ store: this.store, registry: () => loadRegistry("registries"), loop: this.loop, box: this.box, log: silent, identity: { name: "operator", version: "0.0.1" }, readable: this.readable, ...(this.#after ? { answerAfterWork: this.#after } : {}) });
    this.reception = new Reception({ store: this.store, endpoint: this.endpoint, box: this.box, log: silent });
  }

  async close(): Promise<void> { await this.loop.stop(); this.store.close(); }
  async remove(): Promise<void> { await this.close(); rmSync(this.dir, { recursive: true, force: true }); }

  count(table: string): number { return this.store.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)!.n; }
}
