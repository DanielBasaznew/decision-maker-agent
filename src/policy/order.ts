import * as z from "zod";
import { Discovery } from "../discovery/discovery.ts";
import type { Agreement, Memory } from "../memory/memory.ts";
import type { PilotOrder } from "./conditions.ts";
import { standingOf } from "../sales/acceptance.ts";
import type { Entry } from "../memory/schema.ts";
import { agreedTerms, type Terms } from "./offers.ts";

export type Order = z.infer<typeof PilotOrder>;

/**
 * The one order that carries out what this customer agreed to, or why there is none. It is worked out from the records and has no
 * input of a model. The tool proposes it, the owner approves exactly it, and the gate works it out again before it is sent. So
 * whatever has changed in between, the scope, a term or an answer about their requirements, stops the old one.
 */
export function orderFor(memory: Memory, prospect: string, product: string): { order: Order; agreement: Agreement; terms: Terms; renewed: number } | { problem: string; agreement?: Agreement } {
  const { registry, store } = memory;
  const agreement = memory.agreement(prospect, product);
  if (!agreement) return { problem: `there is no single confirmed agreement of this customer for ${product} on record` };
  const { scope, agreed_on, missing } = agreement.specification.value;
  if (missing.length > 0) return { problem: `the agreed specification still lacks ${missing.length} item(s)`, agreement };
  const terms = agreedTerms(store, registry, prospect, agreement, agreement.acceptedAt);
  if (!terms) return { problem: `the customer agreed to terms of ${product} that are neither current nor on record as offered to them`, agreement };
  const { doubt, renewed } = standingOf(memory.messagesSince(prospect, agreement.event), terms.price.amount);
  if (doubt) return { problem: `the customer has written since they accepted, and that puts it in doubt ("${doubt}"); ask them again`, agreement };
  const said = (memory.entries({ prospect, kinds: ["decision"] }) as Entry<"decision">[]).find(({ key }) => key === "our-offer");
  if (said?.value.answer === "interested" && said.sourceAt > agreement.acceptedAt && (said.value.product === null || said.value.product.id === product)) return { problem: "what the customer wrote last was no acceptance; ask them again", agreement };
  // The answers are looked at again here, because a criterion may be newer than the specification.
  const checks = new Discovery(memory).view(prospect, undefined, true, { [product]: terms.price.amount }).fits.find((fit) => fit.product === product)?.checks.filter(({ preferred }) => !preferred) ?? [];
  const open = checks.filter(({ result }) => result !== "met").map(({ fact }) => fact);
  if (checks.length === 0 || open.length > 0) return { problem: `what ${product} needs to know about this customer is not all known and fitting: ${open.join(", ") || "no criteria"}`, agreement };
  const answers = new Map(checks.map(({ fact, evidence }) => [fact, evidence[0]!.answer]));
  const requirements = registry.discovery.facts.filter(({ id }) => answers.has(id)).map(({ id, question }) => ({ fact: id, question, answer: answers.get(id)! }));
  return { order: { customer: prospect, product, version: terms.version, price: terms.price, work: scope, agreed_on, requirements }, agreement, terms, renewed };
}
