import { ModelCalls } from "../model/ledger.ts";
import { systemClock, type Clock } from "../util.ts";
import { KillSwitch } from "../safety/kill-switch.ts";
import { ActionLedger } from "./actions.ts";
import { AgentRuns } from "./agent-runs.ts";
import { Approvals } from "./approvals.ts";
import { Db } from "./db.ts";
import { Deliveries, Reviews } from "./deliveries.ts";
import { migrate } from "./migrations.ts";
import { Notices } from "./notices.ts";
import { Offers } from "./offers.ts";
import { Pipeline } from "./pipeline.ts";
import { RunQueue } from "./queue.ts";
import { Inbox } from "./inbox.ts";
import { Schedule } from "./schedule.ts";
import { frozenTime, marketTime, Sessions } from "./sessions.ts";

/** The durable state of the operator: one database file, brought to the newest version when it is opened. */
export class Store {
  readonly db: Db;
  /** Business time: when events arrived, what was remembered and sent, which day it is. A simulation may move it. */
  readonly clock: Clock;
  /** Real time: leases, pauses, and the limits of a model provider. A simulation never moves it. */
  readonly wall: Clock;
  /** False while nobody has told us the business time. It stands still then, and nothing is planned by it. */
  readonly timeIsKnown: () => boolean;
  readonly queue: RunQueue;
  readonly actions: ActionLedger;
  readonly agentRuns: AgentRuns;
  readonly modelCalls: ModelCalls;
  readonly approvals: Approvals;
  readonly offers: Offers;
  readonly pipeline: Pipeline;
  readonly deliveries: Deliveries;
  readonly reviews: Reviews;
  readonly notices: Notices;
  readonly schedule: Schedule;
  readonly killSwitch: KillSwitch;
  readonly sessions: Sessions;
  readonly inbox: Inbox;

  constructor(path: string, clock: Clock = systemClock, wall: Clock = systemClock, timeIsKnown: () => boolean = () => true) {
    this.db = new Db(path);
    this.clock = clock;
    this.wall = wall;
    this.timeIsKnown = timeIsKnown;
    try {
      migrate(this.db, clock);
    } catch (error) {
      this.db.close();
      throw error;
    }
    this.killSwitch = new KillSwitch(this.db, wall);
    this.queue = new RunQueue(this.db, clock, wall, this.killSwitch);
    this.actions = new ActionLedger(this.db, clock, wall, this.killSwitch);
    this.approvals = new Approvals(this.db, clock);
    this.offers = new Offers(this.db, clock);
    this.pipeline = new Pipeline(this.db, clock);
    this.deliveries = new Deliveries(this.db, clock);
    this.reviews = new Reviews(this.db, clock);
    this.notices = new Notices(this.db, clock);
    this.schedule = new Schedule(this.db, clock);
    this.agentRuns = new AgentRuns(this.db, clock, wall);
    this.modelCalls = new ModelCalls(this.db, wall, this.killSwitch);
    this.sessions = new Sessions(this.db, wall);
    this.inbox = new Inbox(this.db, wall);
  }

  /**
   * The store of the operator program. Its business time is the time of the current simulation, as last reported to us, and only a
   * report moves it. A session that has told us no time stands still at the moment it began.
   */
  static forMarket(path: string, wall: Clock = systemClock): Store {
    let db: Db | undefined;
    const store = new Store(path, () => (db && (marketTime(db) ?? frozenTime(db))) ?? wall(), wall, () => db !== undefined && marketTime(db) !== undefined);
    db = store.db;
    return store;
  }

  close(): void {
    this.db.close();
  }
}
