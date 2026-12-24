import type { Claimed, TeamView } from "../../src/discovery/discovery.ts";
import { Discovery } from "../../src/discovery/discovery.ts";
import { receiveListing, type Listing } from "../../src/discovery/intake.ts";
import type { CommandName, CommandOf } from "../../src/owner/boundary.ts";
import type { Answer } from "../../src/owner/desk.ts";
import { Scenario } from "../../demo/memory/scenario.ts";
import { finish, say } from "./agent-bench.ts";
import { PolicyBench } from "./policy-bench.ts";

export const HARNESS = "delivery-harness";
export const AUDIT = "spec-readiness-audit";
/** Says enough for the first product and too little for the second. */
export const GOOD = "We are 12 engineers. Our backlog holds small internal tools that we can specify clearly.";
export const GOOD_FINDINGS: Omit<Claimed, "source">[] = [
  { fact: "engineers", answer: "12", quote: "We are 12 engineers" }, { fact: "specifiable-backlog", answer: "yes", quote: "small internal tools that we can specify clearly" },
];

/** One record of an invented directory. */
export function listing(company: string, change: Record<string, unknown> = {}): Listing {
  const id = company.toLowerCase().replace(/[^a-z0-9]+/g, "") || "x";
  return { directory: "alpha", record: id, company, domain: `${id}.example`, text: GOOD, ...change } as Listing;
}

/** The real operator with an empty pipeline. Unless a test says otherwise, the model of the lead does nothing. */
export class DiscoveryBench extends PolicyBench {
  constructor() {
    super(undefined, new Scenario());
    this.provider.script = () => say(finish());
  }

  get discovery(): Discovery { return new Discovery(this.scenario.memory); }
  view(prospect: string): TeamView { return this.discovery.view(prospect); }
  lead() { return this.scenario.session("lead", null); }
  receive(input: Listing) { return receiveListing(this.store, this.scenario.registry, input); }

  /** Works on everything that is due. */
  async work(): Promise<void> {
    const operator = this.operator();
    while (await operator.runNext()) { /* until nothing is due */ }
  }

  async found(company: string, change: Record<string, unknown> = {}): Promise<string> {
    const { prospect } = this.receive(listing(company, change));
    await this.work();
    return prospect;
  }

  /** What an agent with the research tool would record. source: the newest text, unless it is given. */
  finds(prospect: string, findings: (Omit<Claimed, "source"> & { source?: string })[]) {
    const newest = this.discovery.originals(prospect).at(-1)!.id;
    return this.scenario.session("research", prospect).recordFindings(findings.map((entry) => ({ source: newest, ...entry })), "run_test");
  }

  async researched(company: string, change: Record<string, unknown> = {}): Promise<string> {
    const prospect = await this.found(company, change);
    this.finds(prospect, GOOD_FINDINGS);
    return prospect;
  }

  command<N extends CommandName>(name: N, args: CommandOf<N>): Answer {
    return this.owner.send(this.operator().desk, name, args);
  }

  count(table: string, where = "1 = 1"): number {
    return this.store.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`)!.n;
  }

  dump() {
    return Object.fromEntries(["pipeline", "sightings", "pipeline_history", "memory_entries", "runs", "action_ledger"].map((table) => [table, this.store.db.all(`SELECT * FROM ${table} ORDER BY rowid`)]));
  }
}
