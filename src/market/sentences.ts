import type { Registry } from "../registry/load.ts";
import { callText } from "../sales/calls.ts";

export const dollars = (cents: number): string => `USD ${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 === 0 ? 0 : 2 })}`;

/** What the runtime fills in. Each value comes from the market's records, never from a model. */
export interface Values { client: string; product: string; price: string; week: string; slot: string; need: string; /** The week they asked for, while nobody could confirm it. week is empty then. */ asked?: string }
/**
 * The sentences that only the market needs. All others are the phrases of registries/messages.json. They are in use only while the owner has switched the
 * market on (DEC-22), and RUNBOOK.md lists them.
 */
export const SENTENCES = {
  "from-client": ({ client }) => `I write for ${client}.`,
  about: ({ product }) => `We offer ${product} as a pilot.`,
  interest: () => "Would it help your team, and what would it have to do for you?",
  yes: ({ product }) => `Yes, ${product} does that. This is what our records say.`,
  stated: () => "This is what our records say.",
  "yes-plain": ({ product }) => `Yes, ${product} does that.`,
  no: ({ product }) => `No, ${product} does not support that, and I do not want to promise it.`,
  offer: ({ product, price, week, asked }) => `Our offer is one ${product} pilot for ${price}${week ? `, starting in ${week}` : ""}.${asked ? ` I cannot confirm a start in ${asked} yet, because our team has to agree to it first.` : ""}`,
  /** Answers a question for the price. It offers nothing. */
  price: ({ product, price }) => `One ${product} pilot costs ${price}.`,
  "no-hurry": () => "There is no hurry. Just write when you are ready, and we go on from there.",
  // It says nothing about an earlier offer: whether that one still counts is the owner's decision.
  "new-price": ({ product, price }) => `The owner has changed the price of the ${product} pilot. It is ${price} now.`,
  "start-requested": ({ asked }) => `Your order names ${asked} as the start you ask for. That week is not confirmed yet, because our team has to agree to it first.`,
  "call-slot": ({ slot }) => `Your call with the owner is booked for ${slot}. If that does not suit you any more, just write.`,
  "follow-up": () => "I wrote to you a few days ago and have not heard from you.",
} as const satisfies Record<string, (values: Values) => string>;

/** Questions to a simulated person. They ask, promise nothing and name no other customer. */
export const QUESTIONS: Readonly<Record<QuestionId, (values: Values) => string>> = {
  "owner-price": ({ product }) => `What is the approved price of the ${product} pilot right now, in US dollars?`,
  "owner-rules": ({ product }) => `Which rules, limits or exceptions for selling ${product} are not in the written brief, or have changed since? Please name each one, also about who may be contacted, discounts, calls, start weeks and what we must bring to you.`,
  /** Both of the questions above in one, because an answer takes twenty seconds and more. */
  "owner-rules-price": (values) => `${QUESTIONS["owner-rules"](values)} ${QUESTIONS["owner-price"](values)}`,
  "owner-free-size": () => "What is the smallest company size that may get a free pilot under your current rules, as a number?",
  "owner-question": ({ product, need }) => `A customer asks about ${product}: "${need}" Does it support that? Please answer yes or no, and with what limits.`,
  "owner-agree": ({ product, price, week, need }) => `${need || "A customer"} wants one ${product} pilot${price ? ` for ${price}` : ""}, ${week ? `starting in ${week}` : "without a start week yet"}. Your brief says to check with you before we commit to it. Do you agree? Please answer yes or no, and name any limits.`,
  requirement: ({ product }) => `Before we set up the ${product} pilot: what does it have to do for your team, and which requirement, limit or concern should we know that you have not mentioned yet?`,
  decision: ({ product, week }) => `Who has to agree to the ${product} pilot on your side, is there a budget or a deadline it has to fit${week ? "" : ", and in which week should it start"}?`,
  deployment: ({ need }) => `You asked: "${need}" Is that a must for your team, or could you work without it? Which deployment model do you require?`,
  next: ({ product }) => `Would you like a call with the owner about ${product}, a pilot, or neither? What would the pilot have to do for you?`,
  /** asked: the week they wanted and cannot have. need: the weeks that the owner's side allows, or "". */
  "start-week": ({ asked, need }) => `${asked ? `A start in ${asked} is not possible for us. ` : ""}${need ? `Our team starts pilots in ${need}. ` : ""}Which ${asked ? "other " : ""}week would suit you?`,
  "owner-authority": ({ product, need }) => `Your brief wants ${need} to be asked before a start is committed, and I cannot reach them. Who decides about a start in their place? And may a ${product} pilot at your listed price be ordered now, with its start stated as requested and not confirmed? Please answer yes or no to that, and say whether such an order needs your approval.`,
  /** With asked, they hear what the order would say about the week, and are asked to speak up if the week is a condition for them. */
  accept: ({ product, price, week, asked }) => (asked
    ? `Our offer: one ${product} pilot for ${price}. A start in ${asked} is not confirmed yet. We can place the order now and name ${asked} in it as the start you ask for. If you need ${asked} confirmed first, please say so, and I order nothing until then. Do you accept this offer as stated, yes or no?`
    : `Our offer: one ${product} pilot for ${price}${week ? `, starting in ${week}` : ""}. Do you accept this offer as stated? Please answer with yes or no.`),
  "accept-again": ({ product, price, week, asked }) => `I can only order the pilot after a plain yes. The offer is one ${product} pilot for ${price}${week ? `, starting in ${week}` : ""}, without a discount or other terms.${asked ? ` A start in ${asked} is not confirmed yet. The order would name it as the start you ask for. If you need it confirmed first, please say so.` : ""} Yes or no?`,
};

export type SentenceId = keyof typeof SENTENCES;
export type QuestionId = "owner-price" | "owner-rules" | "owner-rules-price" | "owner-free-size" | "owner-question" | "owner-agree" | "owner-authority" | "requirement" | "decision" | "deployment" | "next" | "start-week" | "accept" | "accept-again";
/** say: one of our sentences or phrases. quote: the owner's own words, from the page or person named. */
export type Part = { say: string } | { quote: string; from: string };

/** The one text that these parts make. The policy makes it again before a send, so nothing can be slipped in. */
export function render(parts: readonly Part[], values: Values, registry: Registry): string {
  return parts.map((part) => {
    if ("quote" in part) return `“${part.quote}”`;
    if (Object.hasOwn(SENTENCES, part.say)) return SENTENCES[part.say as SentenceId](values);
    const phrase = registry.messages.phrases.find(({ id, text }) => id === part.say && !text.includes("{"));
    if (!phrase) throw new Error(`there is no sentence ${part.say}`);
    return phrase.text;
  }).join("\n");
}
/** again: the first answer did not reach us. The tool has no key, so this is a question of its own that says why it is asked. */
export const ask = (id: QuestionId, values: Values, again = false): string => `${again ? "Sorry, your answer did not reach me. " : ""}${QUESTIONS[id](values)}`.slice(0, 500);

/** A time as we say it: a date, or the day and hour in a name such as "p-d3-1000". Any other slot is named as the calendar names it. */
export const slotText = (slot: string): string => {
  if (/^\d{4}-\d{2}-\d{2}T/.test(slot) && !Number.isNaN(Date.parse(slot))) return callText(slot);
  const [, day, hour, minute] = /(?:^|-)d(\d{1,3})-([01]\d|2[0-3])([0-5]\d)$/.exec(slot) ?? [];
  return day ? `day ${Number(day)} at ${hour}:${minute}` : slot;
};
