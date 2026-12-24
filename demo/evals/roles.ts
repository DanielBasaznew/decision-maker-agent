// The stand-in tells by the tools of a request which work it is for. When one agent has the tools of several, the task itself says it, so this
// shows the stand-in only the tools of that work. The tokens are still counted for the whole request, as a real model would be sent it.
import { estimateTokens } from "../../src/context/assemble.ts";
import type { ToolSpec, WireAnswer, WireRequest } from "../../src/model/types.ts";
import type { Registry } from "../../src/registry/load.ts";
import type { Call } from "../discovery/script.ts";
import { RuleReader, USED } from "../market/reader.ts";

export type Role = keyof typeof USED;
const TASKS: [RegExp, Role][] = [
  [/Send the first message to this team|has not answered our last message/, "outreach"], [/Answer the latest message of this prospect/, "conversation"],
  [/customer has accepted our offer|state of this customer's order/i, "pilot"], [/Plan prospect research/, "lead"], [/./, "research"],
];

/** Which work a request is for, from the task that the runtime wrote. */
export function roleOf({ system }: WireRequest): Role {
  const task = /^## Your task[^\n]*\n([\s\S]*?)(?=\n## |$)/m.exec(system)?.[1] ?? "";
  return TASKS.find(([pattern]) => pattern.test(task))![1];
}

export class ByTask extends RuleReader {
  readonly #tools: ReadonlyMap<Role, ReadonlySet<string>>;
  #all: readonly ToolSpec[] = [];
  #role: Role = "research";

  constructor(questions: ReadonlyMap<string, string>, registry: Registry) {
    super(questions);
    this.#tools = new Map(registry.agents.map(({ id, tools }) => [id as Role, new Set([...tools.map(({ tool }) => tool), "finish"])]));
  }

  override send(request: WireRequest): Promise<WireAnswer> {
    this.#role = roleOf(request);
    this.#all = request.tools;
    return super.send({ ...request, tools: request.tools.filter(({ name }) => this.#tools.get(this.#role)!.has(name)) });
  }
  protected override wire(request: WireRequest, turn: number, calls: Call[]): WireAnswer {
    const answer = super.wire(request, turn, calls);
    const more = Math.round((estimateTokens(JSON.stringify(this.#all)) - estimateTokens(JSON.stringify(request.tools))) * USED[this.#role].share_of_estimate);
    return { ...answer, usage: { ...answer.usage!, inputTokens: answer.usage!.inputTokens + more, totalTokens: answer.usage!.totalTokens + more } };
  }
}
