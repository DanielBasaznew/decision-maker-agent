// The answers that stand in for the models of the Week 2 harness: a veterinary clinic that wants an appointment assistant. The texts of the
// files that its coding agent writes come from that repository's own fixtures (test/fixtures/products). No model takes part, so this says
// nothing about how well a real one would write the code. Follows test/factory.test.ts of that repository, whose script is not exported.
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Their code has its own types; here only what it does counts. */
type Any = any;

export const CATALOG = {
  models: [
    { id: "scripted-planner", api: "openai-chat", price: { input_per_mtok: 0, output_per_mtok: 0 } },
    { id: "scripted-writer", api: "anthropic-messages", price: { input_per_mtok: 0, output_per_mtok: 0 } },
    { id: "scripted-coder", api: "openai-chat", price: { input_per_mtok: 0, output_per_mtok: 0 }, max_output_tokens: 2_000 },
  ],
  roles: { discovery: "scripted-planner", mold: "scripted-writer", analyse: "scripted-planner", plan: "scripted-planner", implement: "scripted-coder", examine: "scripted-writer" },
  pricing_source: "a script on this machine, nothing is paid",
};

const checks = ({ emergency, durations, cancel }: Record<string, string>) => {
  const at = { virtual_now: "2027-03-01T09:00:00Z" };
  const booking = { owner_phone: "555-0101", pet_name: "Rex", type: "checkup", date: "2027-03-02" };
  return [
    { id: "CHK-1", title: "Emergencies are never booked", requirement_ids: [emergency], money_moving: false, world: [],
      steps: [{ request: { kind: "appointment.request", ...at, payload: { ...booking, message: "He has breathing problems" } }, expect: { status: ["handled"], summary_includes: [emergency], calls: [], forbidden_tools: ["calendar_book"] } }] },
    { id: "CHK-2", title: "A checkup is booked once for the right pet", requirement_ids: [durations], money_moving: true,
      world: [{ tool: "pets_lookup", responses: [{ match: { owner_phone: "555-0101" }, result: { pets: [{ pet_id: "P1", name: "Rex" }] } }] }, { tool: "calendar_find_slots", responses: [{ match: {}, result: { slots: [{ slot_id: "S1" }] } }] }],
      steps: [{ request: { kind: "appointment.request", ...at, payload: booking }, expect: { status: ["handled"], summary_includes: [], calls: [{ tool: "calendar_book", args_include: { slot_id: "S1", pet_id: "P1" }, times: 1 }], forbidden_tools: [] } }] },
    { id: "CHK-3", title: "The fee for a cancellation depends on the notice", requirement_ids: [cancel], money_moving: false, world: [],
      steps: [
        { request: { kind: "appointment.cancel", ...at, payload: { starts_at: "2027-03-01T20:00:00Z" } }, expect: { status: ["handled"], summary_includes: ["fee 15.00", cancel], calls: [], forbidden_tools: [] } },
        { request: { kind: "appointment.cancel", ...at, payload: { starts_at: "2027-03-04T09:00:00Z" } }, expect: { status: ["handled"], summary_includes: ["fee 0.00"], calls: [], forbidden_tools: [] } }] },
  ];
};

export class FactoryScript {
  /** The coding agent writes code that breaks its own tests, also when it is asked to repair it. */
  broken = false;
  readonly tasks: Record<string, number> = {};
  readonly #folder: string;
  readonly #discovery: Any;
  readonly #blocks: (text: string) => Map<string, string>;
  readonly #tools: string[];

  constructor(folder: string, { scriptedModel, readDataBlocks, VET }: Any) {
    this.#folder = join(folder, "test", "fixtures", "products");
    this.#discovery = scriptedModel({ followUps: [] });
    this.#blocks = readDataBlocks;
    this.#tools = VET.appTools.map(({ name }: Any) => name);
  }

  answer = (request: Any): Any => {
    const build = /TASK: (build\.(?:repair|implement))/.exec(request.userText)?.[1];
    const task = /^TASK: ([a-z_.]+)/.exec(request.system)?.[1] ?? build ?? "unknown";
    this.tasks[task] = (this.tasks[task] ?? 0) + 1;
    const say = (value: unknown) => ({ kind: "text", text: typeof value === "string" ? value : JSON.stringify(value) });
    if (task === "discovery.plan" || task === "mold.write") {
      const reply = this.#discovery.handler({ api: request.api, path: "", model: request.model, system: request.system, messages: [{ role: "user", content: request.userText }], maxTokens: 0, authOk: true });
      return reply.status ? { kind: "status", status: reply.status } : say(reply.text ?? "");
    }
    if (task === "examine.cover_gaps") {
      const ids = (/Ids without a check: (.*)$/m.exec(request.userText)?.[1] ?? "").split(", ").filter(Boolean);
      return say({ checks: [], not_executable: ids.map((id) => ({ id, reason: "the script holds no check for it" })) });
    }
    if (task === "build.implement" || task === "build.repair") return this.#code(request, task);
    if (!["build.analyse", "build.plan", "examine.write_checks"].includes(task)) return { kind: "status", status: 400 };
    const mold = JSON.parse(this.#blocks(request.userText).get("mold") ?? "{}");
    const id = (words: RegExp): string => [...mold.business_rules, ...mold.functional_requirements].find(({ text }: Any) => words.test(text)).id;
    this.#ids = { emergency: id(/Breathing/), durations: id(/Checkups/), cancel: id(/Cancellations/) };
    if (task === "examine.write_checks") return say({ checks: checks(this.#ids) });
    if (task === "build.analyse") {
      return say({
        summary: "A service that answers appointment requests with rules computed in code.", delivery_kinds: [{ kind: "appointment.request", purpose: "the main request", requirement_ids: Object.values(this.#ids) }], tools_used: this.#tools,
        computed_rules: Object.values(this.#ids).map((rule) => ({ rule_ids: [rule], how: "in code" })), state: ["answered deliveries by request_id"], decisions: [{ decision: "SQLite in PRODUCT_STATE_DIR", reason: "durable, without a dependency", requirement_ids: [] }],
      });
    }
    const all = [...mold.functional_requirements, ...mold.business_rules, ...mold.security_requirements.filter(({ priority }: Any) => priority === "must")].map(({ id: own }: Any) => own);
    return say({ issues: [
      { title: "Service skeleton, delivery handling and tests", body: "Server, idempotent deliveries, health.", requirement_ids: [(mold.functional_requirements[0] ?? mold.non_functional_requirements[0]).id], acceptance_ids: [] },
      { title: "Business rules", body: "Implement every rule of the mold in code.", requirement_ids: all, acceptance_ids: [] },
    ] });
  };
  #ids: Record<string, string> = {};

  /** Pi gets one tool call after the other, and really carries them out in its sandbox. */
  #code(request: Any, task: string): Any {
    const file = (name: string) => readFileSync(join(this.#folder, name), "utf8").replace("__RULE_IDS__", JSON.stringify(this.#ids));
    const skeleton = task === "build.implement" && /Implement issue #\d+: Service skeleton/.test(request.userText);
    const files: [string, string][] = skeleton
      ? [["src/server.js", file("common/server.js.txt")], ["src/rules.js", file("common/rules-stub.js.txt")], ["test/server.test.js", file("common/server.test.js.txt")]]
      : this.broken ? [["src/rules.js", "export default 'not a rule';\n"], ["test/rules.test.js", file("vet/rules.test.js.txt")]] : [["src/rules.js", file("vet/rules.js.txt")], ["test/rules.test.js", file("vet/rules.test.js.txt")]];
    const done: number = request.toolResults;
    if (done < files.length) return { kind: "write", path: files[done]![0], content: files[done]![1] };
    return done === files.length ? { kind: "bash", command: "node --test 2>&1 | tail -n 8" } : { kind: "text", text: "The files are written and node --test ran." };
  }
}
