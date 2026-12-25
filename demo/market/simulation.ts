// Four simulated weeks with the invented market. The operator is the whole program as it is assembled for real use: endpoint, scheduler, five
// agents, policy gate, ledger and channels. This file plays only the others: the simulation with its clock, the directories, the prospects
// (people.ts), the owner (owner.ts), the harness and the failures of market/cycle.json. It decides nothing for the operator.
import { join } from "node:path";
import type { Transport } from "../../src/model/types.ts";
import { exportSnapshot } from "../../src/memory/files.ts";
import { Registry } from "../../src/registry/load.ts";
import type { RegistryData } from "../../src/registry/schema.ts";
import { Db } from "../../src/store/db.ts";
import type { ActionRow } from "../../src/store/actions.ts";
import { Office, NOON } from "../operation/office.ts";
import { SimulatedOwner, simulatedRecords } from "./owner.ts";
import { People, type Plan } from "./people.ts";
import type { loadMarket, Prospect } from "./schema.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
interface Step { at: number; order: number; do: () => Promise<void> }
export interface Mail { at: string; to: string; person: string | null; text: string; tool: string; action: string; product: string | null }
export interface Letter { at: string; from: string; person: string; text: string; why: string; twice: boolean }

export class Simulation {
  readonly office: Office;
  readonly owner: SimulatedOwner;
  readonly people: People;
  readonly teams: ReadonlyMap<string, Prospect>;
  /** What reached the mail and calendar sandbox, and what the prospects wrote. */
  readonly sent: Mail[] = [];
  readonly received: Letter[] = [];
  readonly failures: { day: number; at: string; what: string; why: string }[] = [];
  readonly #market: ReturnType<typeof loadMarket>;
  readonly #services: Db;
  #seen = 0;
  #steps: Step[] = [];
  #order = 0;
  #twiceUntil = 0;
  #modelBackAt = 0;
  readonly #start: number;
  /** What the listings of the run called each team. */
  readonly #moved = new Map<string, number>();

  /** out: where the weekly snapshots go, or null for none. */
  readonly #snapshots: { target: string; runId: string } | null;

  /** change: another version of the records, to compare with (evals/README.md). */
  constructor(market: ReturnType<typeof loadMarket>, model: Transport & { down?: () => boolean }, snapshots: { target: string; runId: string } | null = null, change: (data: RegistryData) => void = () => {}) {
    this.#market = market;
    this.#snapshots = snapshots;
    const records = simulatedRecords(market.owner);
    change(records);
    this.office = new Office(model, new Registry(records));
    this.owner = new SimulatedOwner(this.office, market.owner, records);
    this.teams = new Map(market.prospects.map((team) => [team.id, team]));
    this.people = new People(market.prospects, new Map(this.office.registry.discovery.facts.map(({ id, ask }) => [id, ask])));
    this.#services = new Db(join(this.office.dir, "service.db"));
    this.#start = Date.parse(`${market.cycle.starts}T00:00:00Z`);
    if ("down" in model) model.down = () => this.#now < this.#modelBackAt;
    this.#plan();
  }

  get #now(): number { return this.office.store.clock().getTime(); }
  day(at = this.#now): number { return Math.floor((at - this.#start) / DAY) + 1; }
  #at(day: number, hour: number): number { return this.#start + (day - 1) * DAY + hour * HOUR; }
  #add(at: number, todo: Step["do"]): void { this.#steps.push({ at, order: this.#order++, do: todo }); }

  #plan(): void {
    const { cycle, owner, prospects } = this.#market;
    for (const { day, hour, what, times = 1, hours = 0, why } of cycle.failures) {
      this.#add(this.#at(day, hour), async () => {
        this.failures.push({ day, at: new Date(this.#at(day, hour)).toISOString(), what, why });
        const { service, harness } = this.office;
        if (what === "mail_unavailable") service.faults.push(...Array<"unavailable">(times).fill("unavailable"));
        else if (what === "mail_loses_answer") service.faults.push(...Array<"lose_answer">(times).fill("lose_answer"));
        else if (what === "harness_loses_answer") harness.troubles.push(...Array<"after">(times).fill("after"));
        else if (what === "model_unavailable") this.#modelBackAt = this.#at(day, hour + hours);
        else if (what === "events_twice") this.#twiceUntil = this.#at(day, hour + hours);
        else this.office.restart();
      });
    }
    for (let day = 1; day <= cycle.days + 1; day++) {
      const weekday = new Date(this.#at(day, 0)).getUTCDay();
      for (const hour of day > cycle.days ? [8] : cycle.tick_hours) {
        this.#add(this.#at(day, hour), async () => {
          await this.#event(`tick-${day}-${hour}`, "tick", {});
          if (hour !== cycle.tick_hours[0]) return;
          this.#deliveries();
          const found = prospects.filter(({ arrives }) => arrives === day).flatMap(({ listings }) => listings);
          if (found.length > 0) { this.office.list(found); await this.office.work(); }
          if (day > 1 && (day - 1) % 7 === 0 && this.#snapshots) exportSnapshot(this.office.memory, this.#snapshots.target, { week: (day - 1) / 7, runId: this.#snapshots.runId });
        });
      }
      if (day > cycle.days) break;
      if (day === owner.price_change.day) this.#add(this.#at(day, 9), async () => { await this.#event(`tick-${day}-9`, "tick", {}); this.owner.changePrice(day); await this.office.work(); });
      if (day === owner.stop.day) {
        this.#add(this.#at(day, owner.stop.from_hour), async () => { await this.#event(`tick-${day}-stop`, "tick", {}); this.owner.command(day, "stop", { reason: owner.stop.reason }, "everything", owner.stop.reason); });
        this.#add(this.#at(day, owner.stop.until_hour), async () => { await this.#event(`tick-${day}-resume`, "tick", {}); this.owner.command(day, "resume", { stop: this.office.store.killSwitch.current()!.id, reason: "It is fine." }, "everything", "the look is over"); await this.office.work(); });
      }
      if (this.owner.isAt(day, weekday)) for (const hour of owner.looks_at_hours) this.#add(this.#at(day, hour), async () => {
        await this.#event(`tick-${day}-owner-${hour}`, "tick", {});
        if (!this.office.store.killSwitch.current()) await this.owner.look(day);
      });
    }
    for (const team of prospects) for (const { day, person, says } of team.behaviour.writes) this.#letter({ at: new Date(this.#at(day, 9)), person, why: "writes unasked", make: () => this.people.writes(team.id, says) }, team.id);
  }

  /** The harness builds at the speed that market/cycle.json says. */
  #deliveries(): void {
    const { harness_days } = this.#market.cycle;
    for (const [id, { state }] of this.office.harness.orders) {
      const since = this.#moved.get(id);
      if (since === undefined) { this.#moved.set(id, this.day()); continue; }
      const next = (["live", "testing", "building"] as const).find((stage) => this.day() - since >= harness_days[stage]);
      if (next && next !== state) this.office.harness.move(id, next);
    }
  }

  async #event(id: string, kind: string, payload: Record<string, unknown>): Promise<void> {
    const at = new Date(this.#stepAt).toISOString();
    await this.office.event(id, kind, at, payload);
    if (this.#stepAt < this.#twiceUntil) await this.office.event(id, kind, at, payload);
    await this.office.work();
  }
  #stepAt = 0;

  #letter({ at, person, why, make }: Plan, team: string): void {
    this.#add(at.getTime(), async () => {
      const text = make();
      if (text === undefined || this.day() > this.#market.cycle.days) return;
      const { document } = this.teams.get(team)!;
      if (why === "document") this.owner.documents.set(team, document ? { name: `${document}.json`, file: new URL(`../delivery/specs/${document}.json`, import.meta.url) } : { name: "customer-api.json", file: new URL("../openapi-audit/sample-openapi.json", import.meta.url) });
      this.received.push({ at: at.toISOString(), from: team, person, text, why, twice: at.getTime() < this.#twiceUntil });
      await this.#event(`mail-${String(this.received.length).padStart(3, "0")}`, "mail.received", { invented_team: team, invented_person: person, invented_text: text });
    });
  }

  /** Hands what reached the sandbox to the people it is for. The address is on the envelope, which is the row of the ledger. */
  #post(): void {
    for (const { id, key, payload } of this.#services.all<{ id: number; key: string; payload: string }>("SELECT id, key, payload FROM effects WHERE id > ? ORDER BY id", this.#seen)) {
      this.#seen = id;
      const act = this.office.store.db.get<ActionRow>("SELECT * FROM action_ledger WHERE action_id = ?", key);
      if (act?.kind !== "message") continue;
      const { text, person } = JSON.parse(payload) as { text: string; person: string | null };
      const { tool, product = null } = JSON.parse(act.basis_json ?? "{}") as { tool: string; product?: string | null };
      this.sent.push({ at: new Date(this.#now).toISOString(), to: act.scope, person, text, tool, action: key, product });
      for (const plan of this.people.reads(act.scope, text, new Date(this.#now))) this.#letter(plan, act.scope);
    }
  }

  /** Runs until the end of the cycle. progress: told after each simulated day. */
  async run(progress: (day: number) => void = () => {}, until: () => boolean = () => false): Promise<void> {
    await this.office.harness.start();
    this.#stepAt = this.#at(1, 7);
    this.#setClock();
    await this.office.begin(new Date(this.#stepAt).toISOString());
    let day = 1;
    while (this.#steps.length > 0 && !until()) {
      this.#steps.sort((a, b) => a.at - b.at || a.order - b.order);
      const step = this.#steps.shift()!;
      this.#stepAt = step.at;
      this.#setClock();
      await step.do();
      this.#post();
      if (this.day(step.at) !== day) { progress(day); day = this.day(step.at); }
    }
  }
  /** Real time passes at the speed that market/cycle.json declares, and never backwards. The operator never derives business time from it. */
  #setClock(): void {
    const { real_hours_per_simulated_day: speed } = this.#market.cycle;
    const due = NOON + ((this.#stepAt - this.#start) / DAY) * speed * HOUR;
    this.office.ahead = Math.max(this.office.ahead, due - Date.now());
  }

  async close(): Promise<void> { this.#services.close(); await this.office.close(); }
}
