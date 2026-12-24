import type { Registry } from "../registry/load.ts";
import type { Entry } from "../memory/schema.ts";
import type { Product } from "../registry/schema.ts";

/** Something that may be told to a prospect, word for word as the registry states it. */
export interface Passage {
  /** What an agent writes as {{ref}}. For a claim it is the evidence ID. */
  ref: string;
  /** null: it is about no product. */
  product: string | null;
  text: string;
  /** about: the product record's own summary, deliverables and time needed. said: the prospect's own words. phrase: messages.json. */
  kind: "claim" | "limitation" | "price" | "about" | "question" | "said" | "phrase";
}

/**
 * Everything the registry allows us to say about a product. A claim always carries its qualifier, so it cannot be read as
 * more than its evidence shows. A claim without current evidence is not in the list.
 */
export function passagesOf(registry: Registry, product: Product): Passage[] {
  if (product.status !== "live") return [];
  const base = { product: product.id };
  return [
    { ...base, ref: `ABOUT-${product.id}`, kind: "about", text: `${product.name}: ${product.summary}` },
    { ...base, ref: `GETS-${product.id}`, kind: "about", text: `${product.name}, what you get: ${product.deliverables.join("; ")}.` },
    { ...base, ref: `TIME-${product.id}`, kind: "about", text: `${product.name}, time needed: ${product.capacity.turnaround}` },
    ...registry.sellableClaims(product.id).map(({ id, claim, qualifier }): Passage => ({ ...base, ref: id, kind: "claim", text: `${product.name}: ${claim} Please note: ${qualifier}` })),
    ...product.limitations.map((text, i): Passage => ({ ...base, ref: `LIMIT-${product.id}-${i + 1}`, kind: "limitation", text: `${product.name}: ${text}` })),
    ...pricePassages(product),
  ];
}

/** prefix: OFFER for the terms of an earlier offer that one prospect still holds. */
export function pricePassages({ id, name, pricing: { currency, pilot, after_pilot } }: Pick<Product, "id" | "name" | "pricing">, prefix: "PRICE" | "OFFER" = "PRICE"): Passage[] {
  const price = ({ amount, unit, includes }: typeof pilot) => `${currency} ${amount.toLocaleString("en-US")} ${unit} (${includes})`;
  return [
    { ref: `${prefix}-${id}-pilot`, product: id, kind: "price", text: `${name}, pilot price: ${price(pilot)}.` },
    { ref: `${prefix}-${id}-after`, product: id, kind: "price", text: `${name}, price after the pilot: ${price(after_pilot)}.` },
  ];
}

/** Where a phrase has a time in it. */
export const TIME_SLOT = "{time}";

/** Everything that may be said to anybody. */
export const allPassages = (registry: Registry): Passage[] => [
  ...registry.liveProducts().flatMap((product) => passagesOf(registry, product)),
  ...registry.discovery.facts.map(({ id, ask }): Passage => ({ ref: `ASK-${id}`, product: null, kind: "question", text: ask })),
  ...registry.messages.phrases.map(({ id, text }): Passage => ({ ref: `SAY-${id}`, product: null, kind: "phrase", text })),
];

/** The words that show what we know about a team, so a message can say why we write. Only this team may be told them. */
export function saidPassages(findings: readonly Entry<"finding">[]): Passage[] {
  return findings.flatMap(({ key, confidence, value: { quote } }): Passage[] => {
    const words = quote.replace(/\s+/g, " ").replace(/[\s.,;:!?]+$/, "");
    if (/[{}]/.test(words) || internalReference(words) !== undefined) return [];
    return [{ ref: `SAID-${key}`, product: null, kind: "said", text: `${confidence === "confirmed" ? "You wrote" : "Your entry in a directory says"}: “${words}”.` }];
  });
}

export class WordingError extends Error {}

/** Words that could turn an approved sentence into its opposite, or tie it to a condition. */
const TURNS = /\b(?:no|not|never|cannot|nor|neither|without|unless|except|instead|only|if|but|until|less|more|half|free)\b|n['’]t\b|\d|%/i;
/**
 * Approved words are whole sentences, and models like to build them into their own: "The price is {{PRICE-…}}." That reads badly and looks like
 * a claim of ours. What stands around a reference in the same sentence is left out, and a repeated reference too: what remains is approved.
 * It is refused when the words around it could change what is meant.
 */
function alone(draft: string): string {
  const seen = new Set<string>();
  return draft.split(/(\{\{[^{}]*\}\})/).map((part, i, all) => {
    if (i % 2 === 1) return seen.has(part) ? "" : (seen.add(part), part);
    const after = i === 0 ? "" : /^[.,;]*(?:\s*(?=\p{Ll})[^.!?\n]*[.!?]?|(?<=[,;])[^.!?\n]*[.!?]?)?/u.exec(part)![0];
    const rest = part.slice(after.length);
    // "Here is the price:" may stand before it, because that is no part of the sentence.
    const before = i === all.length - 1 ? "" : /(?:[^.!?\n]*[^\s.!?:\n] *| *)$/.exec(rest)![0].replace(/^["”)]+/, "");
    const around = `${after} ${before}`;
    if (TURNS.test(around)) throw new WordingError(`${all[i + 1] ?? all[i - 1]} is a whole sentence already; write nothing before or after it in the same sentence, such as {{SAY-thanks}} {{PRICE-…}}`);
    const kept = rest.slice(0, rest.length - before.length);
    return `${i === 0 || /^\s/.test(kept) ? "" : " "}${kept}${/\s$/.test(kept) ? "" : " "}`;
  }).join("").replace(/ {2,}/g, " ").replace(/ +\n/g, "\n").trim();
}

/** Names from our own records: evidence, rules, decisions, passages, memory entries, runs, approvals. */
const INTERNAL = [/\{\{|\}\}/, /\bEV-[A-Z0-9]+-\d+\b/i, /\b(?:RULE|DEC|ADR|EVAL)-[A-Z0-9]+/, /\b(?:LIMIT|PRICE|OFFER|ABOUT|GETS|TIME|ASK|SAY|SAID)-[a-z][\w-]*/, /\b(?:mem|run|appr)_[0-9a-f]{6,}/i];

/** The first internal name in a text, if there is one. */
export const internalReference = (text: string): string | undefined => INTERNAL.map((pattern) => pattern.exec(text)?.[0]).find((found) => found !== undefined);

/**
 * Turns what an agent wrote into what the prospect reads. {{ref}} becomes the approved words. evidence keeps what was used, for
 * our own records only. An unknown reference, or an internal name outside braces, is refused with a reason. held: what only this
 * prospect may be told: an earlier offer, or their own words.
 */
export function renderMessage(draft: string, registry: Registry, held: readonly Passage[] = []): { text: string; evidence: string[] } {
  const reserved = new Set(registry.messages.phrases.filter(({ tool }) => tool !== undefined).map(({ id }) => `SAY-${id}`));
  const known = new Map([...allPassages(registry), ...held].filter(({ ref, text }) => !text.includes(TIME_SLOT) && !reserved.has(ref)).map((passage) => [passage.ref.toLowerCase(), passage]));
  const evidence: string[] = [];
  const text = alone(draft).replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (_, ref: string) => {
    const passage = known.get(ref.toLowerCase());
    if (!passage) throw new WordingError(`{{${ref}}} is not something we may say; use a reference that the offer lists`);
    evidence.push(passage.ref);
    return passage.text;
  });
  const internal = internalReference(text);
  if (internal !== undefined) throw new WordingError(`the text shows the internal name ${internal} to the prospect; write a reference as {{reference}}, and it is replaced by its approved words`);
  return { text, evidence: [...new Set(evidence)] };
}
