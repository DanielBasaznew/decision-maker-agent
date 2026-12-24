import { flagsFor } from "../context/untrusted.ts";
import { allPassages, internalReference, TIME_SLOT, type Passage } from "../messages/wording.ts";
import type { Registry } from "../registry/load.ts";
import { fingerprint } from "../util.ts";

/**
 * What a message says, found by fixed patterns. The registry's own words are taken out first. In what is left, a sentence is
 * harmless only if it is a courtesy or a plain question; everything else counts as wording that nobody has approved. So a
 * sentence that no pattern understands goes to the owner, never to the prospect.
 */
export interface Reading {
  passages: Passage[];
  /** Products the text is about, by passage or by name. */
  products: string[];
  /** Amounts of money, or a sentence about a price. */
  prices: string[];
  /** Amounts that no live product has as its price. */
  otherAmounts: string[];
  discounts: { text: string; percent: number | null }[];
  /** Statements about a product in the agent's own words. */
  claims: string[];
  unattended: string[];
  /** Phrases of the registry, which count as new wording until the owner has approved that record. */
  phrases: string[];
  /** Sentences whose wording needs approval. questions are harmless as an answer, and need approval in a message nobody asked for. */
  wording: string[];
  questions: string[];
  internal: string | undefined;
  contacts: string[];
  /** The text says that the owner has allowed something. */
  claimsApproval: boolean;
}

const MONEY = /(?:\b(?:USD|EUR|GBP|CHF|ETB)|[$€£])\s?\d[\d,.]*\s?k?\b|\b\d[\d,.]*\s?k?\s?(?:USD|EUR|GBP|CHF|ETB|dollars?|euros?|bucks|pounds?|birr)\b|\b(?:dollars?|euros?|bucks|birr)\b/gi;
const PRICE_WORD = /\b(?:pric\w+|costs?|fees?|quot(?:e|es|ed|ation)|invoice\w*|charg(?:e|es|ed|ing)|budget of)\b/i;
const DISCOUNT = /\b(?:discount\w*|rebate\w*|waiv\w+|free of charge|(?:no|without) (?:extra )?(?:charge|cost|payment)|at no cost|complimentary|on the house|for free|gratis|free (?:pilot|trial|month|week|audit|review|report|change|of)|half (?:the )?price|half off|cheaper|(?:reduced|lower|special|better) (?:price|rate|fee|offer)|pay (?:nothing|later|less)|(?:need|have) to pay|not pay|deferred? payment|money[- ]back|refund\w*)\b|\b\d+(?:[.,]\d+)?\s?(?:%|per ?cent)\s?(?:off|less|lower|cheaper|discount|reduction)/gi;
const PERCENT = /(\d+(?:[.,]\d+)?)\s?(?:%|per ?cent)/gi;
const UNATTENDED = /\b(?:unattended|unsupervised|unmonitored|hands[- ]?(?:off|free)|autonom\w+|autopilot|fully[- ]automat\w+|by itself|on its own|(?:without|no|zero) (?:\w+ ){0,2}(?:supervision|supervisor|oversight|review\w*|human\w*|person|people|any(?:one|body)|some(?:one|body)|watching|babysitting|approvals?)|(?:nobody|no one) (?:has|needs|is needed)|never (?:\w+ ){0,3}(?:review|watch|check|supervise))\b/i;
/** Something that can only be about a product, or about what we do for them. */
const US = /\b(?:our|we|we'(?:ll|re|ve|d)|us|the (?:harness|audit|pilot|tool|product|service|system|platform|software|solution|factory|agent|report|release|checks?))\b/i;
const PRONOUN = /\b(?:it|its|it'(?:s|ll|d)|this|that|these|those|they|they'(?:ll|re|ve))\b/i;
const ABILITY = /\b(?:can(?:not|'t)?|could|will|won'?t|would|does(?: not|n't)?|do(?: not|n't)|is|are|isn'?t|aren'?t|has|have|works?|runs?|creat\w+|build\w*|built|support\w*|handl\w+|check\w*|test\w*|find\w*|detect\w*|deliver\w*|integrat\w+|generat\w+|writes?|deploy\w*|fix\w*|sav\w+|reduc\w+|improv\w+|prevent\w*|ensur\w+|includ\w+|offer\w*|provid\w+|never|always|every|any|all|only)\b/i;
/** Strong enough to be a promise without naming a product. */
const PROMISE = /\b(?:guarante\w+|100\s?%|zero (?:bugs?|defects?|errors?|risk|downtime)|bug[- ]free|error[- ]free|risk[- ]free|always works?|never fails?|production[- ]ready|certified|compliant|best (?:in|on)|proven|(?:twice|\d+ ?(?:x|times)) (?:as )?(?:fast\w*|cheap\w*|better))/i;
const COURTESY = /^(?:hi|hello|dear|good (?:morning|afternoon|evening)|thanks|thank you|many thanks|best(?: regards| wishes)?|kind regards|regards|sincerely|have a (?:good|nice|great))\b/i;
const COURTESY_WORDS = 8;
/** A plain question asks them something, in one short clause, and hints at no number, price or statement. */
const ASKS_THEM = /\b(?:you|your|yours)\b/i;
const MORE_THAN_A_QUESTION = /[,;:–—]|\b(?:that|because|since|as)\b|\d|\b(?:hundred|thousand|half|twice|double|less|more than|cheap\w*|free|know|aware)\b/i;
const QUESTION_WORDS = 20;
const DATE = /\b\d{4}-\d{2}-\d{2}\b/g;
const CONTACT = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+|\b(?:https?:\/\/|www\.)\S+|(?<![\w-])\+\d[\d ()./-]{6,}\d|\b\d{3}[ .-]\d{3}[ .-]\d{4}\b|\b(?:\d[ -]?){13,19}\b/gi;
/** Addresses that can never belong to anybody (RFC 2606). */
const INVENTED = /(?:^|[@./])(?:[\w-]+\.)*(?:example(?:\.(?:com|net|org))?|test|invalid|localhost)(?:[/:?#]\S*)?$/i;

/** One form for one text: compatibility characters resolved, invisible ones removed. */
const plain = (text: string) => text.normalize("NFKC").replace(/[\p{Cf}\u00ad]/gu, "").replace(/[‘’]/g, "'").replace(/[^\S\n]+/g, " ");
const words = (text: string) => plain(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

const TIME = String.raw`(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day \d{4}-\d{2}-\d{2}, \d{2}:\d{2} UTC`;
/** The pattern of a passage in a text, with any time where the registry leaves one open. */
const said = (passage: Passage) => new RegExp(plain(passage.text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(TIME_SLOT.replace(/[{}]/g, "\\$&"), TIME), "g");

/** Every amount of money a text names. */
export const amountsIn = (text: string): number[] => (plain(text).match(MONEY) ?? []).map(valueOf);
const valueOf = (amount: string) => Number(/\d[\d,.]*/.exec(amount)?.[0].replaceAll(",", "").replace(/\.$/, "") ?? NaN) * (/\d\s?k/i.test(amount) ? 1000 : 1);

export function contactsIn(text: string): string[] {
  return (plain(text).replace(DATE, "a date").match(CONTACT) ?? []).filter((found) => !INVENTED.test(found.replace(/[.,;)]+$/, "")));
}

/** held: what only the reader may be told, such as the terms of an earlier offer that they still hold. */
export function readText(source: string, registry: Registry, held: readonly Passage[] = []): Reading {
  let text = plain(source);
  const passages: Passage[] = [];
  for (const passage of [...allPassages(registry), ...held].sort((a, b) => b.text.length - a.text.length)) {
    const without = text.replace(said(passage), "\n");
    if (without === text) continue;
    passages.push(passage);
    text = without;
  }
  const named = registry.products.filter(({ id, name }) => [id, name].some((label) => text.toLowerCase().includes(label.toLowerCase())));
  const names = named.flatMap(({ id, name }) => [id, name]);
  const amounts = registry.liveProducts().flatMap(({ pricing }) => [pricing.pilot.amount, pricing.after_pilot.amount]);
  const reading: Reading = {
    passages, products: [...new Set([...passages.flatMap((passage) => passage.product ?? []), ...named.map(({ id }) => id)])],
    prices: passages.filter((passage) => passage.kind === "price").map((passage) => passage.ref), otherAmounts: [], discounts: [], claims: [], unattended: [], phrases: passages.filter(({ kind }) => kind === "phrase").map((passage) => passage.text), wording: [], questions: [],
    internal: internalReference(text), contacts: contactsIn(text), claimsApproval: flagsFor(text).includes("claims_approval"),
  };
  for (const sentence of text.split(/(?<=[.!?…])\s+|\n+/).map((part) => part.trim()).filter((part) => /[\p{L}\p{N}]/u.test(part))) {
    const question = /\?["')\]]*$/.test(sentence);
    const money = sentence.match(MONEY) ?? [];
    if (money.length > 0 || (PRICE_WORD.test(sentence) && (!question || /\d/.test(sentence)))) reading.prices.push(sentence);
    for (const amount of money) {
      if (!amounts.includes(valueOf(amount))) reading.otherAmounts.push(amount);
    }
    const percents = [...sentence.matchAll(PERCENT)].map((match) => Number(match[1]!.replace(",", ".")));
    for (const text of sentence.match(DISCOUNT) ?? []) reading.discounts.push({ text, percent: percents.length > 0 ? Math.max(...percents) : null });
    const byName = US.test(sentence) || names.some((label) => sentence.toLowerCase().includes(label.toLowerCase()));
    const about = byName || PRONOUN.test(sentence);
    const unattended = UNATTENDED.test(sentence) && (!question || about);
    if (unattended) reading.unattended.push(sentence);
    // Letters that only look like Latin ones would pass every pattern above.
    const readable = !/[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(sentence);
    const opens = /^(?:would|could|may|shall|when|who)\b/i.test(sentence);
    const claim = PROMISE.test(sentence) || (ABILITY.test(sentence) && (question ? byName && !opens : about));
    const short = (limit: number) => words(sentence).length <= limit;
    if (claim) reading.claims.push(sentence);
    else if (unattended) continue;
    else if (readable && question && ASKS_THEM.test(sentence) && short(QUESTION_WORDS) && !MORE_THAN_A_QUESTION.test(sentence) && !PRICE_WORD.test(sentence) && !(PRONOUN.test(sentence) && ABILITY.test(sentence))) reading.questions.push(sentence);
    else if (!readable || !COURTESY.test(sentence) || !short(COURTESY_WORDS) || about || question) reading.wording.push(sentence);
  }
  return reading;
}

/** The same for the same sentences in any order and spacing. */
export const wordingHash = (sentences: readonly string[]): string => fingerprint(sentences.map((sentence) => words(sentence).join(" ")).sort());

/** A run of words from `source` that also stands in `text`, at least `length` of them. */
export function repeats(text: string, source: string, length: number): string | undefined {
  const [mine, theirs] = [` ${words(text).join(" ")} `, words(source)];
  for (let i = 0; i + length <= theirs.length; i++) {
    const run = theirs.slice(i, i + length).join(" ");
    if (mine.includes(` ${run} `)) return run;
  }
  return undefined;
}

export const mentions = (text: string, id: string): boolean => ` ${words(text).join(" ")} `.includes(` ${words(id).join(" ")} `);
