import { ModelCalls } from "../model/ledger.ts";
import { systemClock, type Clock } from "../util.ts";
import { ActionLedger } from "./actions.ts";
import { CheckpointStore } from "./checkpoints.ts";
import { Db } from "./db.ts";
import { migrate } from "./migrations.ts";
import { RunQueue } from "./queue.ts";

/** The durable state of the operator: one database file, brought to the newest version when it is opened. */
export class Store {
  readonly db: Db;
  readonly clock: Clock;
  readonly queue: RunQueue;
  readonly checkpoints: CheckpointStore;
  readonly actions: ActionLedger;
  readonly modelCalls: ModelCalls;

  constructor(path: string, clock: Clock = systemClock) {
    this.db = new Db(path);
    this.clock = clock;
    try {
      migrate(this.db, clock);
    } catch (error) {
      this.db.close();
      throw error;
    }
    this.queue = new RunQueue(this.db, clock);
    this.checkpoints = new CheckpointStore(this.db, clock);
    this.actions = new ActionLedger(this.db, clock);
    this.modelCalls = new ModelCalls(this.db, clock);
  }

  close(): void {
    this.db.close();
  }
}
