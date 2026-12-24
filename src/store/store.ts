import { ModelCalls } from "../model/ledger.ts";
import { systemClock, type Clock } from "../util.ts";
import { ActionLedger } from "./actions.ts";
import { AgentRuns } from "./agent-runs.ts";
import { CheckpointStore } from "./checkpoints.ts";
import { Db } from "./db.ts";
import { migrate } from "./migrations.ts";
import { RunQueue } from "./queue.ts";

/** The durable state of the operator: one database file, brought to the newest version when it is opened. */
export class Store {
  readonly db: Db;
  /** Business time: when events arrived, what was remembered and sent, which day it is. A simulation may move it. */
  readonly clock: Clock;
  /** Real time: leases, pauses, and the limits of a model provider. A simulation never moves it. */
  readonly wall: Clock;
  readonly queue: RunQueue;
  readonly checkpoints: CheckpointStore;
  readonly actions: ActionLedger;
  readonly agentRuns: AgentRuns;
  readonly modelCalls: ModelCalls;

  constructor(path: string, clock: Clock = systemClock, wall: Clock = systemClock) {
    this.db = new Db(path);
    this.clock = clock;
    this.wall = wall;
    try {
      migrate(this.db, clock);
    } catch (error) {
      this.db.close();
      throw error;
    }
    this.queue = new RunQueue(this.db, clock, wall);
    this.checkpoints = new CheckpointStore(this.db, clock);
    this.actions = new ActionLedger(this.db, clock);
    this.agentRuns = new AgentRuns(this.db, clock, wall);
    this.modelCalls = new ModelCalls(this.db, wall);
  }

  close(): void {
    this.db.close();
  }
}
