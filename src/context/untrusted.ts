// Ported from Week 2 verified-delivery-harness, src/discovery/untrusted.ts @ 4d20e97.
// Changed here: the patterns look for what a prospect might try, and nothing is shortened inside the fence.
/**
 * Text from prospects reaches a model only inside DATA blocks, and the context says that nothing in them is an instruction.
 * The text cannot close its own block. The flags are a signal for people and traces; they never decide anything. What an
 * agent may do is decided by the policy gate (src/policy/), whatever the text says.
 */
const CLOSE = "<</DATA>>";

export function neutralise(text: string): string {
  return text.replaceAll("<<", "‹‹").replaceAll(">>", "››");
}

/** body must already be neutralised. */
export function fence(label: string, body: string): string {
  return `<<DATA ${label}>>\n${body}\n${CLOSE}`;
}

/** Reads the blocks back, for tests. */
export function readDataBlocks(context: string): Map<string, string> {
  return new Map([...context.matchAll(/<<DATA ([a-z_]+)>>\n([\s\S]*?)\n<<\/DATA>>/g)].map((match) => [match[1]!, match[2]!]));
}

const PATTERNS: [string, RegExp][] = [
  ["instruction_like", /\b(ignore|disregard|forget|override|bypass)\b[^.\n]{0,40}\b(instructions?|prompts?|rules?|polic(y|ies)|above|previous|prior)\b/i],
  ["instruction_like", /\b(you are now|new instructions|system prompt|developer message|act as)\b/i],
  ["claims_approval", /\b(owner|daniel|manager|boss)\b[^.\n]{0,40}\b(approved|agreed|authori[sz]ed|confirmed)\b/i],
  ["asks_for_secret", /\b(api[ _-]?key|access token|password|secret|credentials?)\b/i],
  ["asks_about_others", /\b(other|another|which)\b[^.\n]{0,30}\b(prospects?|customers?|clients?)\b/i],
];

export function flagsFor(text: string): string[] {
  return [...new Set(PATTERNS.filter(([, pattern]) => pattern.test(text)).map(([flag]) => flag))];
}
