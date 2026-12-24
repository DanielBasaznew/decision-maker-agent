import type { Registry } from "../registry/load.ts";
import type { Criterion, Product } from "../registry/schema.ts";

/** One current answer about one fact, with the entry that holds it. */
export interface Evidence { fact: string; answer: string; entry: string; confidence: "confirmed" | "inferred" }

/** conflict: the answers on record lead to different results. */
export type Result = "met" | "failed" | "missing" | "conflict";
export interface Check { criterion: string; fact: string; neededBefore: Criterion["needed_before"]; result: Result; evidence: Evidence[] }

/**
 * rejected      a known fact does not fit
 * qualified     everything that has to be known before the first message is known and fits
 * insufficient  neither
 */
export type Verdict = "qualified" | "insufficient" | "rejected";
export interface ProductFit { product: string; verdict: Verdict; checks: Check[]; met: number }

/** Compares what is known about one team with every live product. Pure code: a model supplies quotes and never a verdict. */
export function assess(registry: Registry, evidence: readonly Evidence[]): ProductFit[] {
  return registry.discovery.products.flatMap(({ product: id, criteria }) => {
    const product = registry.product(id);
    if (product.status !== "live") return [];
    const checks = criteria.map(({ criterion, fact, fits, needed_before }): Check => {
      const answers = evidence.filter((entry) => entry.fact === fact);
      const results = new Set(answers.map(({ answer }) => isMet(fits, answer, product)));
      const result = results.size === 0 ? "missing" : results.size > 1 ? "conflict" : results.has(true) ? "met" : "failed";
      return { criterion, fact, neededBefore: needed_before, result, evidence: answers };
    });
    const verdict = checks.some(({ result }) => result === "failed") ? "rejected"
      : checks.every(({ result, neededBefore }) => result === "met" || neededBefore !== "first_message") ? "qualified" : "insufficient";
    return [{ product: id, verdict, checks, met: checks.filter(({ result }) => result === "met").length / checks.length }];
  });
}

/** The qualified products, best first: the larger share of criteria met, then the product that the owner's goal needs more. */
export function recommend(fits: readonly ProductFit[], focus: readonly string[]): string[] {
  return fits.filter(({ verdict }) => verdict === "qualified").sort((a, b) => b.met - a.met || focus.indexOf(a.product) - focus.indexOf(b.product)).map(({ product }) => product);
}

function isMet(fits: Criterion["fits"], answer: string, product: Product): boolean {
  if ("is" in fits) return answer === fits.is;
  const value = Number(answer);
  if ("at_least" in fits) return value >= product.pricing.pilot.amount;
  return value >= (fits.min ?? 0) && value <= (fits.max ?? Infinity);
}
