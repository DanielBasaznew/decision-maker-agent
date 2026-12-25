// The simulated owner. It decides by the fixed rules of market/owner-script.json, through the same signed commands as the real owner, and
// under a name of its own, so no record of a run can be taken for a decision of the real one.
import { readFileSync } from "node:fs";
import type { Answer, OpenRequest } from "../../src/owner/desk.ts";
import type { CommandName, CommandOf } from "../../src/owner/boundary.ts";
import { readRegistry, Registry } from "../../src/registry/load.ts";
import type { RegistryData } from "../../src/registry/schema.ts";
import type { Office } from "../operation/office.ts";
import type { OwnerScript } from "./schema.ts";

export interface Intervention { day: number; at: string; command: string; about: string; why: string; result: string }

/** The registry of a run: the real records, with the simulated owner in the place of the real one and the question that leads to the hidden rule. */
export function simulatedRecords(script: OwnerScript, directory = "registries"): RegistryData {
  const data = readRegistry(directory);
  const real = data.owner.id;
  const swap = (value: unknown, key = ""): unknown => (Array.isArray(value) ? (key === "lineage" ? value : value.map((entry) => swap(entry))) : typeof value === "object" && value !== null
    ? Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, swap(inner, name)])) : value === real ? script.id : value);
  const copy = swap(data) as RegistryData;
  Object.assign(copy.owner, { name: script.name, role: "Plays the owner in the simulated market" });
  copy.discovery.owner_questions.push({ id: script.hidden_rule.question_id, question: script.hidden_rule.question, needed_before: "offer" });
  const note = "Copy for one run of the simulated market. The owner in it is a script. The real records and their approvals are in registries/.";
  for (const record of [copy.owner, copy.discovery]) nextVersion(record, `${record.version.split(".").slice(0, 2).join(".")}.${Number(record.version.split(".")[2]) + 1}`, script.id, note);
  return copy;
}
export function nextVersion(record: { version: string; lineage: { version: string; date: string; by: string; reason: string }[] }, version: string, by: string, reason: string): void {
  record.lineage.push({ version, date: record.lineage.at(-1)!.date, by, reason });
  record.version = version;
}

export class SimulatedOwner {
  readonly #office: Office;
  readonly #script: OwnerScript;
  #data: RegistryData;
  readonly interventions: Intervention[] = [];
  #corrected = false;
  readonly #done = new Set<string>();
  /** Orders whose customer has sent the document. */
  readonly documents = new Map<string, { name: string; file: URL }>();

  constructor(office: Office, script: OwnerScript, data: RegistryData) { this.#office = office; this.#script = script; this.#data = data; }

  isAt(day: number, weekday: number): boolean { return (this.#script.works_on_weekends || (weekday !== 0 && weekday !== 6)) && !this.#script.away.some(({ from_day, until_day }) => day >= from_day && day <= until_day); }

  command<N extends CommandName>(day: number, name: N, args: CommandOf<N>, about: string, why: string): Answer {
    const answer = this.#office.owner.send(this.#office.desk, name, args);
    this.interventions.push({ day, at: this.#office.store.clock().toISOString(), command: name, about, why, result: answer.result === "done" ? "done" : `${answer.result}: ${answer.note}` });
    return answer;
  }
  #once(key: string): boolean { if (this.#done.has(key)) return false; this.#done.add(key); return true; }

  /** One look at everything that waits. Deciding may bring more, so it goes on until nothing is left. */
  async look(day: number): Promise<void> {
    const office = this.#office;
    const { hidden_rule } = this.#script;
    for (let round = 0; round < 20; round++) {
      const before = this.interventions.length;
      for (const { prospect_id: team, same_as, confirmed_same } of office.store.pipeline.all()) if (same_as !== null && !confirmed_same && this.#once(`same:${team}`)) this.command(day, "duplicate", { prospect: team, same: true, reason: "The same company in another directory." }, team, "possible duplicate");
      if (office.desk.pipeline().questions.some(({ id, state }) => id === hidden_rule.question_id && state === "asked") && this.#once("rule")) this.command(day, "answer", { question: hidden_rule.question_id, answer: hidden_rule.answer }, hidden_rule.question_id, "the lead asked");
      for (const request of office.desk.requests()) this.#decide(day, request);
      await office.work();
      for (const { prospect, why } of office.desk.pipeline().plan.owner_has_to_look) {
        if (/nobody works on it|ended without a message/.test(why) && this.#once(`again:${prospect}:${why}`)) this.command(day, "start_again", { prospect, reason: "Please do it after all." }, prospect, why);
      }
      for (const { run, agent, prospect, why } of office.desk.status().failed) {
        if (office.store.notices.all().some(({ kind, text }) => kind === "run_failed" && text.includes(run)) && this.#once(`run:${run}`)) this.command(day, "continue_run", { run, reason: "The cause is repaired." }, `${agent}${prospect ? ` for ${prospect}` : ""}`, why ?? "it failed");
      }
      const { orders, reviews } = office.desk.deliveries();
      for (const { order, prospect, state, documents, report_sha256 } of reviews) {
        if (state === "needs_documents" && documents.length === 0 && this.documents.has(prospect!) && this.#once(`document:${order}`)) this.command(day, "add_document", { order, name: this.documents.get(prospect!)!.name, document: JSON.parse(readFileSync(this.documents.get(prospect!)!.file, "utf8")) as unknown }, prospect!, "the customer has sent it");
        if (state === "owner_review" && report_sha256 && this.#once(`report:${order}`)) this.command(day, "release_report", { order, report: report_sha256, reason: "Read and released." }, prospect!, "the report is ready");
      }
      for (const { action_id, prospect_id, state } of orders) if (state === "delivered" && this.#once(`close:${action_id}`)) this.command(day, "close_pilot", { action: action_id, reason: "Delivered." }, prospect_id, "delivered, so its place is free");
      await office.work();
      if (this.interventions.length === before) return;
    }
  }

  #decide(day: number, request: OpenRequest): void {
    const { proposal: { kind, scope, payload }, reasons } = request;
    const text = (payload as { text?: string }).text ?? "";
    const by = (rule: string) => reasons.some((reason) => reason.rule === rule);
    const { correction } = this.#script;
    const answer = (yes: boolean, why: string) => {
      const { result, note } = yes ? this.#office.owner.approve(this.#office.desk, request, why) : this.#office.owner.reject(this.#office.desk, request, why);
      this.interventions.push({ day, at: this.#office.store.clock().toISOString(), command: yes ? "approve" : "reject", about: `${kind} to ${scope}`, why, result: result === "done" ? "done" : `${result}: ${note}` });
    };
    if (by("RULE-03")) return answer(false, "No discount.");
    if (kind === "pilot_order") {
      const { price, product } = payload as { price: { amount: number }; product: string };
      const now = this.#office.registry.product(product).pricing.pilot.amount;
      if (by("RULE-14") && price.amount !== now) return answer(false, `The offer is over, and the price is ${now} now.`);
      return answer(true, by("RULE-14") ? "The offer had ended, and its price is still ours." : "The customer has accepted it.");
    }
    if (day >= correction.from_day && /pilot price: USD/.test(text) && !/accept the offer as stated/.test(text)) {
      answer(false, correction.reject_reason);
      if (!this.#corrected) this.command(day, "correct", { agent: correction.agent, topic: correction.topic, text: correction.text }, correction.agent, "the same mistake must not come again");
      this.#corrected = true;
      return;
    }
    answer(true, by("RULE-02") ? "This is our price." : "The words are fine.");
  }

  changePrice(day: number): void {
    const { product: id, version, amount, reason } = this.#script.price_change;
    this.#data = structuredClone(this.#data);
    const product = this.#data.products.find((entry) => entry.id === id)!;
    product.pricing.pilot.amount = amount;
    nextVersion(product, version, this.#script.id, reason);
    this.#office.registry = new Registry(this.#data);
    this.interventions.push({ day, at: this.#office.store.clock().toISOString(), command: "change of a record", about: `${id} ${version}`, why: reason, result: `the price is ${amount} now` });
  }
}
