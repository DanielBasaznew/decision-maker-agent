import type { Turn } from "../memory/schema.ts";
import type { Item } from "./sources.ts";
import { neutralise } from "./untrusted.ts";

export const RECENT_TURNS = 6;
const CLIP = 120;

/** Sentences that may carry an obligation, an agreed term, a refusal or a wish not to be contacted. */
const SIGNALS: [string, RegExp][] = [
  ["opt_out", /\b(unsubscribe|opt(ed)?[ -]?out|stop (writing|e?mailing|contacting|messaging)|do(n['’]t| not) (contact|e?mail|write|message)|remove (me|us)|take (me|us) off|leave (me|us) alone|never (contact|call|e?mail|write|message)|no more (e?mails|messages|calls))\b/i],
  ["promise", /\b(we|i)(['’]ll| will| can)\b|\b(promise|commit(ted)?|guarantee|agreed?|deadline|follow[ -]?up|get back to|remind)\b/i],
  ["agreement", /\b(accept(ed)?|approved?|confirm(ed)?|deal|go ahead|sign(ed)?|must|never)\b/i],
  ["refusal", /\b((not|no longer|n['’]t) interested|declined?|cancel(led)?)\b/i],
  ["amount", /[$€£]\s?\d|\b\d[\d.,]*\s?(k|usd|eur|dollars?|euros?|percent)\b|\d\s?%/i],
  ["date", /\b\d{4}-\d{2}-\d{2}\b|\b(by|on|before|until) (mon|tues|wednes|thurs|fri|satur|sun)day\b|\bnext (week|month)\b/i],
];

export function signalsIn(text: string): string[] {
  return SIGNALS.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
}

/** Each line of a message is marked, so a message cannot imitate the heading of another turn. */
export function verbatim(turn: Turn, options: Pick<Item, "mandatory" | "priority">, toAnswer = false): Item {
  return { ref: turn.id, at: turn.at, text: `${heading(turn)}${toAnswer ? " TO ANSWER" : ""}\n${neutralise(turn.text).replace(/^/gm, "> ")}`, ...options };
}

/**
 * Shortens the older part of a conversation. Sentences that may carry an obligation stay word for word; of the rest, the
 * first sentence remains as a hint. Every line names the turn it stands for.
 *
 * Nothing is stored. Each context is made from the original turns, so repeating it cannot wear details away, and a
 * forgotten turn cannot survive in an old summary. Recorded commitments, opt-outs, questions and facts do not pass through
 * here at all: they have their own sources.
 */
export function shorten(turn: Turn): Item {
  const sentences = turn.text.split(/(?<=[.!?])\s+|\n+/).map((sentence) => sentence.trim()).filter(Boolean);
  const kept = sentences.filter((sentence) => signalsIn(sentence).length > 0);
  const first = sentences[0] ?? "";
  const body = kept.length > 0 ? kept.join(" […] ") : `${first.slice(0, CLIP).trimEnd()}${turn.text.trim().length > Math.min(first.length, CLIP) ? " […]" : ""}`;
  return { ref: turn.id, at: turn.at, text: `${heading(turn)} (shortened) ${neutralise(body)}`, mandatory: false, priority: kept.length > 0 ? 2 : 5, shortened: true };
}

function heading(turn: Turn): string {
  return `[${turn.id}] ${turn.at.slice(0, 10)}, ${turn.direction}${turn.person ? `, ${turn.person}` : ""}:`;
}
