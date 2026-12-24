import type { Registry } from "../registry/load.ts";
import type { Product, Template } from "../registry/schema.ts";
import { passagesOf, renderMessage, saidPassages, WordingError, type Passage } from "./wording.ts";

/** What an agent chooses for a template. Everything else is fixed, so it writes no sentence of its own. */
export interface Choices {
  template: string;
  /** The fact whose quote shows why we write to this team. */
  observation: string | null;
  claim: string | null;
  question: string | null;
}

/** What may be chosen for one team now. */
export interface MessageOptions {
  use: Template["use"];
  templates: Template[];
  /** The product the team fits best, or null while that is open. */
  product: Product | null;
  observations: string[];
  claims: string[];
  /** Facts that are still unknown. */
  questions: string[];
}

/** Fills one template. The same choices give the same text, so a repeated run says the same thing. */
export function composeMessage(registry: Registry, options: MessageOptions, choices: Choices, said: Parameters<typeof saidPassages>[0]): { text: string; evidence: string[] } {
  const template = options.templates.find(({ id }) => id === choices.template);
  if (!template) throw new WordingError(`the next message to this team is a ${options.use.replaceAll("_", " ")}; use ${options.templates.map(({ id }) => id).join(" or ")}`);
  const oneOf = (name: "observation" | "claim" | "question", allowed: readonly string[], required = false): string | null => {
    const value = choices[name]?.replace(/^\{\{|\}\}$/g, "").replace(/^(?:SAID|ASK)-/, "") ?? null;
    if (value === null && !(required && template.parts.includes(name))) return null;
    if (value === null || !allowed.includes(value)) throw new WordingError(`${name} has to be one of ${allowed.join(", ") || "nothing, because there is none"}`);
    return value;
  };
  const slots = {
    observation: ref("SAID", oneOf("observation", options.observations, options.use === "first_message")), about: options.product && `ABOUT-${options.product.id}`,
    claim: oneOf("claim", options.claims), question: ref("ASK", oneOf("question", options.questions, options.use === "question")),
  };
  const refs = template.parts.flatMap((part) => (part in slots ? slots[part as keyof typeof slots] ?? [] : part));
  return renderMessage(refs.map((name) => `{{${name}}}`).join("\n\n"), registry, saidPassages(said));
}

/** Claims and limitations: both may be told to anybody, and a limitation is often the more honest start. */
export const claimsOf = (registry: Registry, product: Product): Passage[] => passagesOf(registry, product).filter(({ kind }) => kind === "claim" || kind === "limitation");

const ref = (prefix: string, id: string | null) => id && `${prefix}-${id}`;
