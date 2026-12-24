import type { Registry } from "../registry/load.ts";
import type { Criterion } from "../registry/schema.ts";

/** One current answer about one fact, with the entry that holds it. */
export interface Evidence { fact: string; answer: string; entry: string; confidence: "confirmed" | "inferred" }

/** conflict: the answers on record lead to different results. */
export type Result = "met" | "failed" | "missing" | "conflict";
export interface Check { criterion: string; fact: string; neededBefore: Criterion["needed_before"]; preferred: boolean; result: Result; evidence: Evidence[] }

/**
 * rejected      a known fact does not fit a required criterion
 * qualified     everything that has to be known before the first message is known and fits
 * insufficient  neither
 */
export type Verdict = "qualified" | "insufficient" | "rejected";
export interface ProductFit {
  product: string;
  verdict: Verdict;
  checks: Check[];
  /** False when the team is known to be outside the preferred profile. */
  profile: boolean;
  /** How many of the facts needed before an offer are known to fit. */
  ahead: number;
}

/** What a customer was promised for a product, when that is not today's price. */
export type AgreedPrices = Readonly<Record<string, number>>;

/** Compares what is known about one team with every live product. Pure code: a model supplies quotes and never a verdict. */
export function assess(registry: Registry, evidence: readonly Evidence[], agreed: AgreedPrices = {}): ProductFit[] {
  return registry.discovery.products.flatMap(({ product: id, criteria }) => {
    const product = registry.product(id);
    if (product.status !== "live") return [];
    const checks = criteria.map(({ criterion, fact, fits, weight, needed_before }): Check => {
      const answers = evidence.filter((entry) => entry.fact === fact);
      const results = new Set(answers.map(({ answer }) => isMet(fits, answer, agreed[id] ?? product.pricing.pilot.amount)));
      const result = results.size === 0 ? "missing" : results.size > 1 ? "conflict" : results.has(true) ? "met" : "failed";
      return { criterion, fact, neededBefore: needed_before, preferred: weight === "preferred", result, evidence: answers };
    });
    const required = checks.filter(({ preferred }) => !preferred);
    const verdict = required.some(({ result }) => result === "failed") ? "rejected"
      : required.every(({ result, neededBefore }) => result === "met" || neededBefore !== "first_message") ? "qualified" : "insufficient";
    return [{ product: id, verdict, checks, profile: !checks.some(({ preferred, result }) => preferred && result === "failed"),
      ahead: new Set(required.flatMap(({ fact, result, neededBefore }) => (result === "met" && neededBefore === "offer" ? [fact] : []))).size }];
  });
}

/**
 * The qualified products, best first: inside the preferred profile, then more of what an offer needs known to fit, then the
 * owner's order. What is unknown does not count for or against a product.
 */
export function recommend(fits: readonly ProductFit[], order: readonly string[]): string[] {
  return fits.filter(({ verdict }) => verdict === "qualified")
    .sort((a, b) => Number(b.profile) - Number(a.profile) || b.ahead - a.ahead || order.indexOf(a.product) - order.indexOf(b.product)).map(({ product }) => product);
}

function isMet(fits: Criterion["fits"], answer: string, price: number): boolean {
  if ("is" in fits) return answer === fits.is;
  const value = Number(answer);
  if ("at_least" in fits) return value >= price;
  return value >= (fits.min ?? 0) && value <= (fits.max ?? Infinity);
}
