// Shows the memory and the five contexts on an invented conversation, and writes what it saw to a folder.
// Usage: node demo/memory/run.ts <new folder>. The same code and registry always write the same files.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { assembleContext, ContextBudgetError, isCurrent, type AssembledContext } from "../../src/context/assemble.ts";
import { exportSnapshot, renderMemory } from "../../src/memory/files.ts";
import { ForgottenError } from "../../src/memory/memory.ts";
import { Scenario } from "./scenario.ts";

const [out] = process.argv.slice(2);
if (!out) throw new Error("name a new folder for the results");
if (existsSync(out)) throw new Error(`${out} exists already; results are never overwritten`);

const TASK = { instruction: "Decide what to do next for this prospect.", productId: "delivery-harness" };
const save = (path: string, content: unknown) => {
  const file = join(out, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content, null, 2) + "\n");
};
const attempt = (action: () => unknown): string => {
  try { action(); return "allowed"; } catch (error) { return `${(error as Error).constructor.name}: ${(error as Error).message}`; }
};
const summary = ({ agent, size, sections, compaction, warnings }: AssembledContext) => ({
  agent, bytes_measured: size.bytes, tokens_estimated: size.estimatedTokens, budget_tokens: size.budgetTokens,
  sections: sections.map(({ source, trust, status, bytes, included, shortened, excluded }) => ({ source, trust, status, bytes, items: included.length, shortened: shortened.length, left_out: excluded.length })),
  compaction, warnings,
});

// 1. Five agents, one situation.
const s = new Scenario().seed();
const contexts = s.registry.agents.map(({ id }) => assembleContext(s.session(id, id === "lead" ? null : "larch-labs"), TASK));
for (const context of contexts) save(`contexts/${context.agent}.md`, context.text);
save("contexts/summary.json", contexts.map(summary));
exportSnapshot(s.memory, join(out, "snapshot-example"), { week: 1, runId: "example-simulated-run" });

// 2. What a record does not allow.
save("access.json", {
  "research reads operational memory": attempt(() => s.session("research").read("operational")),
  "pilot reads the conversation": attempt(() => s.session("pilot").thread()),
  "outreach writes a fact about a prospect": attempt(() => s.session("outreach").write({ kind: "fact", key: "x", value: { text: "x", important: false }, source: s.owner("x"), confidence: "confirmed" })),
  "research works for Larch Labs and cites a message from Brine Works": attempt(() => s.session("research").write({ kind: "fact", key: "x", value: { text: "x", important: false }, source: s.reply("x", "bo", "brine-works").source, confidence: "confirmed" })),
  "lead writes a price into business memory": attempt(() => s.session("lead", null).write({ kind: "learning", key: "x", value: { text: "The pilot costs $1", observed_on: "2027-01-04" }, source: s.owner("x"), confidence: "confirmed" })),
  "lead reads the profile of a prospect": attempt(() => s.session("lead", null).read("prospect")),
});

// 3. Replacing and forgetting.
const research = s.session("research");
const team = research.read("prospect", ["fact"])[0]!;
const before = assembleContext(research, TASK);
const replaced = research.write({ kind: "fact", key: team.key, value: { text: "Fifteen people", important: true }, source: s.reply("We are fifteen now.").source, confidence: "confirmed", replaces: team.id });
const replacement = { old: s.memory.entry(team.id), new: replaced, "the earlier context is still current": isCurrent(before, research, TASK) };
const secret = s.reply("By the way, our product is called Zanzibar.");
const entry = research.write({ kind: "fact", key: "product-name", value: { text: "Zanzibar", important: true }, source: secret.source, confidence: "confirmed" });
const holds = () => ({ files: [...renderMemory(s.memory).values()].join("").includes("Zanzibar"), contexts: ["research", "conversation"].some((id) => assembleContext(s.session(id), TASK).text.includes("Zanzibar")) });
const present = holds();
const result = s.session("conversation").forget({ entries: [entry.id] }, s.reply("Please forget the name of our product.").source);
save("lifecycle.json", {
  replacement,
  forgetting: {
    "content present before": present, result, "content present after": holds(), tombstones: s.memory.tombstones("larch-labs"),
    "the old event is processed again": attempt(() => s.memory.recordReply("mail", secret.source.event.eventId)).replace(/^ForgottenError/, ForgottenError.name),
  },
});
s.remove();

// 4. Long conversations. Every tenth pair of turns contains a promise, which is also recorded as a commitment.
const sizes = [];
for (const turns of [20, 50, 100, 200, 400, 800]) {
  const long = new Scenario().seed();
  long.session("conversation").optOut("bo", long.reply("Please do not write to me.", "bo").source);
  const texts = ["Send the sandbox checklist"];
  while (long.memory.thread("larch-labs").length < turns) {
    long.chat(18);
    const text = `Send report ${texts.length}`;
    long.commit(`report-${texts.length}`, text, "2028-06-01", long.send(`We will send report ${texts.length} by 2028-06-01.`));
    texts.push(text);
  }
  const context = assembleContext(long.session("conversation"), TASK);
  const { compaction: c, size } = context;
  const section = context.text.split("<<DATA commitments>>")[1]!.split("<</DATA>>")[0]!;
  sizes.push({
    turns: c.turns, compacted: c.applied, bytes_before: c.before.bytes, bytes_after: size.bytes, tokens_before_estimated: c.before.estimatedTokens, tokens_after_estimated: size.estimatedTokens, budget_tokens: size.budgetTokens,
    turns_word_for_word: c.verbatim, turns_shortened: c.shortened, turns_left_out: c.leftOut,
    open_commitments: texts.length, commitments_in_context: texts.filter((text) => section.includes(`${text} (`)).length, opt_out_in_context: context.text.includes("OPTED OUT: bo"),
  });
  if (turns === 200) save("contexts/conversation-200-turns.md", context.text);
  long.remove();
}
save("compaction.json", { note: "bytes are measured; tokens are estimated as bytes / 3, rounded up; no tokenizer or model was used", budget_starts_compaction_at: 0.75, sizes });

// 5. When the mandatory part does not fit.
const full = new Scenario().seed();
const { source } = full.reply("Many wishes");
for (let i = 0; i < 120; i++) full.commit(`wish-${i}`, `Send document ${i} together with a written explanation of every part of it`, "2027-02-01", source);
try { assembleContext(full.session("conversation"), TASK); throw new Error("this context should not fit"); } catch (error) {
  if (!(error instanceof ContextBudgetError)) throw error;
  save("budget-failure.json", { error: error.constructor.name, message: error.message, needed_tokens_estimated: error.needed, budget_tokens: error.budget, mandatory_sections: error.sections });
}
full.remove();

console.table(sizes, ["turns", "bytes_before", "bytes_after", "tokens_before_estimated", "tokens_after_estimated", "open_commitments", "commitments_in_context", "opt_out_in_context"]);
console.log(`Written to ${out}. Simulated data only; no model was called.`);
