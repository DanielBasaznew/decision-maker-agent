import type { DiscoveryStrategy } from "../registry/schema.ts";

type Fact = DiscoveryStrategy["facts"][number];

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
const TENS: Record<string, number> = { thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const MIN_QUOTE = 5;
/** The sentence is not sure of what it says. */
const UNSURE = /\b(?:maybe|perhaps|possibly|might|thinking (?:about|of)|considering|have not decided|haven't decided)\b/;
const RANGE = /\d\s?(?:-|to|or)\s?\d|between\s\S+\sand\s/;

const plain = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[‘’`]/g, "'").replace(/[“”]/g, '"').replace(/[‐-―]/g, "-").replace(/\s+/g, " ").trim();

/** Every number a text states, in digits or as a simple word. */
function numbersIn(text: string): number[] {
  const digits = [...plain(text).matchAll(/(?<![\d.])(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s?(k\b)?/g)].map(([, whole, part = "", k]) => Number(whole!.replaceAll(",", "") + part) * (k ? 1_000 : 1));
  const words = plain(text).split(/[^a-z]+/).flatMap((word) => { const n = WORDS.indexOf(word); return n >= 0 ? [n] : TENS[word] !== undefined ? [TENS[word]!] : []; });
  return [...digits, ...words];
}

/**
 * Checks one answer that a model read from a text: its form, that the quote stands in the text, and for a number that the quote
 * states it. A sentence that is not sure of itself shows nothing. Returns the answer in one form, or what is wrong. Whether a quote really means yes or no is not checked here.
 */
export function checkAnswer(fact: Fact, answer: string, quote: string, source: string): { answer: string } | { problem: string } {
  if (plain(quote).length < MIN_QUOTE || !plain(source).includes(plain(quote))) return { problem: "the quote does not stand word for word in that source" };
  // The whole sentence, because a quote can leave the "maybe" out.
  const at = plain(source).indexOf(plain(quote));
  const from = Math.max(...[". ", "! ", "? ", "; ", ": "].map((mark) => plain(source).slice(0, at).lastIndexOf(mark))) + 1;
  const sentence = /^.*?[.!?;:](?=\s|$)|^.*/.exec(plain(source).slice(at + plain(quote).length - 1))![0];
  if (UNSURE.test(plain(source).slice(from, at) + plain(quote) + sentence)) return { problem: "the team is not sure of this itself, so the answer is still unknown" };
  if (fact.type === "yes_no") {
    const value = plain(answer);
    return value === "yes" || value === "no" ? { answer: value } : { problem: "the answer has to be yes or no" };
  }
  const digits = plain(answer).replace(/^\$\s?/, "").replaceAll(",", "");
  if (!/^\d{1,9}$/.test(digits)) return { problem: "the answer has to be one whole number" };
  if (RANGE.test(plain(quote))) return { problem: "the quote gives a range and not one number, so the answer is still unknown" };
  return numbersIn(quote).includes(Number(digits)) ? { answer: String(Number(digits)) } : { problem: `the quote does not state ${Number(digits)}` };
}
