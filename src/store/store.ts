import { ModelCalls } from "../model/ledger.ts";
import { systemClock, type Clock } from "../util.ts";
import { KillSwitch } from "../safety/kill-switch.ts";
import { ActionLedger } from "./actions.ts";
import { AgentRuns } from "./agent-runs.ts";
import { Approvals } from "./approvals.ts";
import { Db } from "./db.ts";
import { migrate } from "./migrations.ts";
import { Offers } from "./offers.ts";
import { RunQueue } from "./queue.ts";

/** The durable state of the operator: one database file, brought to the newest version when it is opened. */
export class Store {
  readonly db: Db;
  /** Business time: when events arrived, what was remembered and sent, which day it is. A simulation may move it. */
  readonly clock: Clock;
  /** Real time: leases, pauses, and the limits of a model provider. A simulation never moves it. */
  readonly wall: Clock;
  readonly queue: RunQueue;
  readonly actions: ActionLedger;
  readonly agentRuns: AgentRuns;
  readonly modelCalls: ModelCalls;
  readonly approvals: Approvals;
  readonly offers: Offers;
  readonly killSwitch: KillSwitch;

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
    this.killSwitch = new KillSwitch(this.db, wall);
    this.queue = new RunQueue(this.db, clock, wall, this.killSwitch);
    this.actions = new ActionLedger(this.db, clock, this.killSwitch);
    this.approvals = new Approvals(this.db, clock);
    this.offers = new Offers(this.db, clock);
    this.agentRuns = new AgentRuns(this.db, clock, wall);
    this.modelCalls = new ModelCalls(this.db, wall, this.killSwitch);
  }

  close(): void {
    this.db.close();
  }
}
