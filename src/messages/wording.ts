import type { Registry } from "../registry/load.ts";
import type { Product } from "../registry/schema.ts";

/** Something about a product that may be told to a prospect, word for word as the registry states it. */
export interface Passage {
  /** What an agent writes as {{ref}}. For a claim it is the evidence ID. */
  ref: string;
  product: string;
  text: string;
  kind: "claim" | "limitation" | "price";
}

/**
 * Everything the registry allows us to say about a product. A claim always carries its qualifier, so it cannot be read as
 * more than its evidence shows. A claim without current evidence is not in the list.
 */
export function passagesOf(registry: Registry, product: Product): Passage[] {
  if (product.status !== "live") return [];
  const base = { product: product.id };
  return [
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

export const allPassages = (registry: Registry): Passage[] => registry.liveProducts().flatMap((product) => passagesOf(registry, product));

export class WordingError extends Error {}

/** Names from our own records: evidence, rules, decisions, passages, memory entries, runs, approvals. */
const INTERNAL = [/\{\{|\}\}/, /\bEV-[A-Z0-9]+-\d+\b/i, /\b(?:RULE|DEC|ADR|EVAL)-[A-Z0-9]+/, /\b(?:LIMIT|PRICE|OFFER)-[a-z][\w-]*/, /\b(?:mem|run|appr)_[0-9a-f]{6,}/i];

/** The first internal name in a text, if there is one. */
export const internalReference = (text: string): string | undefined => INTERNAL.map((pattern) => pattern.exec(text)?.[0]).find((found) => found !== undefined);

/**
 * Turns what an agent wrote into what the prospect reads. {{ref}} becomes the approved words. evidence keeps what was used, for
 * our own records only. An unknown reference, or an internal name outside braces, is refused with a reason. held: what this
 * prospect may still be told about an earlier offer.
 */
export function renderMessage(draft: string, registry: Registry, held: readonly Passage[] = []): { text: string; evidence: string[] } {
  const known = new Map([...allPassages(registry), ...held].map((passage) => [passage.ref.toLowerCase(), passage]));
  const evidence: string[] = [];
  const text = draft.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (_, ref: string) => {
    const passage = known.get(ref.toLowerCase());
    if (!passage) throw new WordingError(`{{${ref}}} is not something we may say; use a reference that the offer lists`);
    evidence.push(passage.ref);
    return passage.text;
  });
  const internal = internalReference(text);
  if (internal !== undefined) throw new WordingError(`the text shows the internal name ${internal} to the prospect; write a reference as {{reference}}, and it is replaced by its approved words`);
  return { text, evidence: [...new Set(evidence)] };
}
