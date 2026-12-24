import type { Entry, Kind } from "./schema.ts";

/** One entry as a sentence. Contexts and memory files share it, so both say the same. */
export function describe(entry: Entry): string {
  const text = (TEXT[entry.kind] as (value: unknown) => string)(entry.value);
  // A finding is an answer, and its key names the fact.
  return entry.kind === "finding" ? `${entry.key}: ${text}` : text;
}

/** Where an entry comes from, short enough to stand behind it. */
export function trace(entry: Entry): string {
  return `[${entry.id} v${entry.version}, ${entry.confidence}, ${entry.source}, ${entry.sourceAt.slice(0, 10)}]`;
}

const TEXT: { [K in Kind]: (value: Entry<K>["value"]) => string } = {
  message: ({ text }) => text,
  listing: ({ company, domain, directory, text }) => `${company}${domain ? ` (${domain})` : ""}, listed in ${directory}: ${text}`,
  finding: ({ answer, quote }) => `${answer}, because: "${quote}"`,
  fact: ({ text }) => text,
  preference: ({ text }) => `Prefers: ${text}`,
  objection: ({ text, status }) => `Objection (${status}): ${text}`,
  question: ({ text, priority, status }) => `${priority} question (${status}): ${text}`,
  decision: ({ answer, product, quote }) => `Our offer${product ? ` of ${product.id} ${product.version}` : ""}: ${answer}, because: "${quote}"`,
  commitment: ({ by, text, due, status, product }) =>
    `${by === "us" ? "We" : "They"} promised (${status}${due ? `, due ${due}` : ", no date"}): ${text}${product ? ` (terms of ${product.id} ${product.version})` : ""}`,
  pilot_specification: ({ product, scope, agreed_on, missing }) =>
    `Pilot of ${product.id} ${product.version}, agreed on ${agreed_on}: ${scope}. Missing: ${missing.join("; ") || "nothing"}`,
  risk: ({ text, status }) => `Risk (${status}): ${text}`,
  owner_answer: ({ question, answer }) => `Asked: ${question} The owner answered: ${answer}`,
  style_note: ({ text, withdrawn }) => (withdrawn ? `taken back: ${text}` : text),
  learning: ({ text, observed_on }) => `${observed_on}: ${text}`,
};
