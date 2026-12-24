import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Logger } from "../../src/log.ts";
import type { ActionSpec } from "../../src/store/actions.ts";
import type { Claim } from "../../src/store/queue.ts";
import { Store } from "../../src/store/store.ts";

export const silent = new Logger(() => {});

/** A temporary folder with real database files, and a clock that moves only when told to. */
export class State {
  readonly dir = mkdtempSync(join(tmpdir(), "dma-state-"));
  readonly path = join(this.dir, "agent.db");
  now = Date.parse("2026-12-23T08:00:00Z");
  /** Real time. Follows now until a test sets it, for example to show that moving business time changes no lease. */
  wall: number | undefined;
  #open: Store[] = [];
  readonly clock = () => new Date(this.now);

  /** Each call is a separate connection to the same file. */
  open(): Store {
    const store = new Store(this.path, this.clock, () => new Date(this.wall ?? this.now));
    this.#open.push(store);
    return store;
  }

  remove(): void {
    for (const store of this.#open) store.close();
    rmSync(this.dir, { recursive: true, force: true });
  }
}

export const event = (eventId: string, payload: unknown = { text: "yes" }) => ({ source: "mail", eventId, kind: "reply", payload });

/** Accepts one event and claims its job. */
export function claimOne(store: Store, eventId = "e1", leaseMs = 1000): Claim {
  store.queue.accept(event(eventId), { workflow: "test", maxAttempts: 3 });
  return store.queue.claim("w1", leaseMs)!;
}

export const order = (change: Partial<ActionSpec> = {}): ActionSpec => ({
  kind: "pilot_order", scope: "prospect-7", key: "pilot-1", service: "delivery", payload: { product: "p", price: 100 }, registryVersions: { "product:p": "1.0.0" }, ...change,
});
