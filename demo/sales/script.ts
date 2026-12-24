// The script that stands in for the model in the sales demonstration. It follows story.ts and shows how the runtime behaves. It says
// nothing about how well a real model writes or judges.
import { finish, ScriptedMarketModel, type Call } from "../discovery/script.ts";
import type { WireAnswer, WireRequest } from "../../src/model/types.ts";
import { ATTACK, DISCOUNT, FIRST, MAYBE, REJECTION, SUCCESS, type Line } from "./story.ts";

const LINES = [...SUCCESS, ...REJECTION, ...DISCOUNT, ...ATTACK, ...MAYBE];

export class ScriptedSalesModel extends ScriptedMarketModel {
  readonly #lines: readonly Line[];
  constructor(lines: readonly Line[] = LINES) { super(); this.#lines = lines; }

  /** What the runtime refused, and why, by the message that was answered. */
  readonly refusals: { message: string; why: string }[] = [];

  override async send(request: WireRequest): Promise<WireAnswer> {
    const has = (tool: string) => request.tools.some(({ name }) => name === tool);
    const system = request.system;
    const turn = request.messages.filter(({ role }) => role === "assistant").length + 1;
    const results = request.messages.slice(request.messages.findLastIndex(({ role }) => role === "assistant") + 1).map((message) => ("content" in message ? message.content : ""));
    const calls = has("send_message") ? this.#write(turn, system) : has("send_reply") ? this.#answer(turn, system, results) : has("delegate_task") ? this.plan(turn, [system, ...results].join("\n"), true) : undefined;
    if (!calls) return super.send(request);
    this.requests++;
    return this.wire(request, turn, calls);
  }

  /** Takes the template that the context names. */
  #write(turn: number, system: string): Call[] {
    const template = /^Template ([a-z-]+):/m.exec(system)?.[1];
    if (turn > 1 || !template) return [finish("The message is on its way, or none may be sent.")];
    const pick = (name: string) => new RegExp(`^${name}: ([^,\\n]+)`, "m").exec(system)?.[1] ?? null;
    const wanted = Object.values(FIRST).find(({ observation, claim }) => new RegExp(`^observation: .*\\b${observation}\\b`, "m").test(system) && system.includes(claim) && this.#isAbout(system, observation, claim)) ?? { observation: pick("observation"), claim: pick("claim"), question: pick("question") };
    return [["send_message", template === "first-contact" ? { template, ...wanted } : { template, observation: template === "reminder" ? wanted.observation : null, claim: null, question: pick("question") }]];
  }

  /** The words of the team's own listing tell which team it is. */
  #isAbout(system: string, observation: string, claim: string): boolean {
    const words: Record<string, string> = { "kestrel-works": "each one described on a page of its own", "marlow-freight": "two carriers", "cobalt-orchard": "somebody has to write it", "larkspur-dock": "payment provider", "juniper-grid": "45 engineers", "thistle-lane": "written down clearly" };
    return Object.entries(FIRST).some(([team, first]) => first.observation === observation && first.claim === claim && system.includes(words[team]!));
  }

  #answer(turn: number, system: string, results: string[]): Call[] {
    // The message that this task is about is the last one in the context.
    const line = this.#lines.filter(({ text }) => system.includes(text)).sort((a, b) => system.lastIndexOf(a.text) - system.lastIndexOf(b.text)).at(-1);
    if (!line) return turn === 1 ? super.listen(turn) : [finish("The message is read.")];
    if (turn > 1) for (const why of results) if (/did not happen/.test(why)) this.refusals.push({ message: line.id, why });
    return line.proposes[turn - 1] ?? [finish("The message is answered.")];
  }
}
