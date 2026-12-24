// A script in place of a model. The lead follows the plan it reads. The research agent answers what EXPECTED says, and also makes
// the mistakes in SLIPS, so the checks of the runtime can be seen. It shows how the runtime behaves and nothing about how well a
// real model reads.
import type { Transport, WireAnswer, WireRequest } from "../../src/model/types.ts";
import { EXPECTED, EXPECTED_LATER, LISTINGS, NEWS } from "./market.ts";

export type Call = [name: string, input: object];
interface Claim { fact: string; answer: string; quote: string; in?: string }

const SLIPS: Record<string, Claim[]> = {
  "hazel-studio": [{ fact: "engineers", answer: "20", quote: "a friendly team of 20 engineers" }],
  "granite-union": [{ fact: "budget", answer: "50000", quote: "a bank software house with 400 engineers" }],
  "thistle-lane": [{ fact: "engineers", answer: "30", quote: "somewhere between 10 and 30 people" }],
  "sable-harbour": [{ fact: "engineers", answer: "12", quote: "Sable Harbour, 12 engineers" }],
};
export const finish = (summary: string, acts: string[] = []): Call => ["finish", { status: "done", summary, open_points: [], acts }];

export class ScriptedMarketModel implements Transport {
  readonly external: boolean = false;
  requests = 0;
  /** What the runtime told the research agent about findings it did not keep. */
  readonly refused: string[] = [];

  async send(request: WireRequest): Promise<WireAnswer> {
    this.requests++;
    const turn = request.messages.filter(({ role }) => role === "assistant").length + 1;
    const text = [request.system, ...request.messages.map((message) => ("content" in message ? message.content : ""))].join("\n");
    const has = (tool: string) => request.tools.some(({ name }) => name === tool);
    const calls = text.includes("Plan prospect research") ? this.plan(turn, text) : has("set_opt_out") ? this.listen(turn) : has("record_findings") ? this.read(turn, text) : [finish("Nothing to do.")];
    return this.wire(request, turn, calls);
  }

  protected wire(request: WireRequest, turn: number, calls: Call[]): WireAnswer {
    return {
      text: "", stopReason: "tool_calls", reportedModel: `scripted/${request.model.id}`, usage: { inputTokens: 1000, cachedInputTokens: null, outputTokens: 50, totalTokens: 1050 },
      toolCalls: calls.map(([name, input], i) => ({ id: `call-${turn}-${i}`, name, argumentsText: JSON.stringify(input) })),
    };
  }

  /** withOutreach: also gives away the teams that may be written to. */
  protected plan(turn: number, text: string, withOutreach = false): Call[] {
    if (turn === 1) return [["read_pipeline", {}]];
    if (turn > 2) return [finish("The plan is carried out.")];
    const places = Number(/"may_be_given_now":(\d+)/.exec(text)![1]);
    const list = /"shortlist":\[(.*?)\]/.exec(text)![1]!;
    const teams = [...list.matchAll(/"prospect":"([a-z0-9-]+)"/g)].map((match) => match[1]!).slice(0, places);
    const ready = withOutreach ? [...(/"outreach":\[(.*?)\]/.exec(text)?.[1] ?? "").matchAll(/"prospect":"([a-z0-9-]+)"/g)].map((match) => match[1]!) : [];
    const open = [...text.matchAll(/- ([a-z-]+), needed before [^,]+, open:/g)].map((match) => match[1]!);
    const forecast: Call[] = withOutreach && /"forecast":\{"week":\d+,"needed":true/.test(text) ? [["record_forecast", { first_messages: ready.length, answering_teams: Math.ceil(ready.length / 2), qualified_calls: 0, signed_pilots: 0, reason: "Half of the teams that get a first message are expected to answer." }]] : [];
    return [...forecast, ...[...teams, ...ready].map((prospect): Call => ["delegate_task", { prospect }])].concat(open.length > 0 ? [["ask_owner", { questions: open }]] : []).slice(0, 8);
  }

  /** The agent that answers prospects learns from their message. What it answers is shown in demo/sales/. */
  protected listen(turn: number): Call[] {
    if (turn > 1) return [finish("The message is read.", ["record_findings"])];
    return [["record_findings", { findings: EXPECTED_LATER[NEWS.prospect]!.facts.map(({ fact, answer, quote }) => ({ fact, answer, quote, source: null })), not_stated: [] }]];
  }

  protected read(turn: number, text: string): Call[] {
    if (turn > 1) this.refused.push(...[.../NOT saved: (.*?)\. The team is now/.exec(text)?.slice(1) ?? []]);
    if (turn > 1) return [finish("Everything that the texts state is recorded.", ["record_findings"])];
    const sources = [...text.matchAll(/\[(mem_[0-9a-f]+)\] (?:listing|message)[^\n]*:\n(.*?)(?=\n\[mem_|\n<<\/DATA>>)/gs)].map(([, id, body]) => ({ id: id!, body: body! }));
    const find = ({ quote, in: record }: Claim) => sources.find(({ body }) => body.includes(quote) && (record === undefined || body.includes(LISTINGS.find((entry) => entry.record === record)!.text)));
    const claims = Object.values(EXPECTED).flatMap(({ facts }) => facts);
    const team = LISTINGS.find((entry) => sources.some(({ body }) => body.includes(entry.text)));
    const slips = SLIPS[team?.company.toLowerCase().replaceAll(" ", "-") ?? ""] ?? [];
    const findings = [...claims.flatMap((claim) => { const source = find(claim); return source ? [{ ...claim, source: source.id }] : []; }), ...slips.map((claim) => ({ ...claim, source: sources[0]!.id }))];
    const facts = [...new Set([...text.matchAll(/^- ([a-z-]+) \((?:a whole number|yes or no)/gm)].map((match) => match[1]!))];
    return [["record_findings", { findings: findings.map(({ fact, answer, quote, source }) => ({ fact, answer, quote, source })), not_stated: facts.filter((id) => !findings.some(({ fact }) => fact === id)) }]];
  }
}
