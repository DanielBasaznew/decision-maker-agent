import { flagsFor } from "../context/untrusted.ts";
import { amountsIn } from "../policy/text.ts";

/** What is accepted has to be the offer, and not an apology, a call or an opinion. */
const DEAL = String.raw`(?:it|this|(?:the|your|this|these|all) (?:(?!that|to|with)\w+ ){0,3}(?:offer|pilot|audit|terms?|price|proposal|conditions?|order))`;
/** After that the sentence ends, or only repeats the terms. "We take the offer to our board" is not a yes. */
const END = String.raw`(?=\s*(?:[.!;,]|$)|\s+(?:and (?:start|begin|look forward)|as (?:stated|described|offered|agreed)|(?:at|for) (?:the |your |that )?(?:\$|usd|\d|stated|offered|price|agreed)))`;
const WE = String.raw`\b(?:we|i)`;
/** Words that accept. Interest ("sounds good", "looks interesting") is not among them. */
const ACCEPTS = new RegExp([
  String.raw`${WE}(?:'ve| have)?(?: hereby| gladly| happily| now)?(?: decided to| do)? (?:accept(?: ${DEAL})?|agree (?:to|with) ${DEAL})${END}`,
  String.raw`${WE}(?: hereby| now)? (?:order|take|buy|confirm) ${DEAL}${END}`, String.raw`${WE} confirm the order of ${DEAL}${END}`,
  String.raw`(?:${WE}(?:'d| would| do)? (?:like|want|wish) to|${WE}(?:'ll| will|'re going to| are going to)|\b(?:please|yes|ok(?:ay)?),?(?: let'?s)?|\blet'?s) (?:(?:go ahead|proceed)(?: with ${DEAL})?|(?:accept|take|order|buy|do) ${DEAL})${END}`,
  String.raw`\b(?:offer|price|terms?|proposal) (?:is|are) accepted${END}`, String.raw`\bcount us in${END}`,
].join("|"), "i");
/** Not a yes, or not yet, when it stands in the same sentence. */
const HOLDS_BACK = /\b(?:not|never|no|can't|cannot|won't|don't|would|could|should|may|might|maybe|perhaps|probably|possibly|think|thinking|considering|discuss|check|first|before|until|once|when|after|later|soon|next (?:month|quarter|year)|almost|ready to|tell|asked|whether|principle|theory|theoretically|happy to (?:talk|discuss)|(?:he|she|they|you) (?:say|said|think|want)s?)\b|\?/i;
/** A condition anywhere in the message changes what was offered. */
const CONDITION = /\b(?:if|unless|provided(?: that)?|as long as|on condition|under the condition|subject to|assuming|except|but|however|instead|discounts?|cheaper|lower|reduce[ds]?|free|waive[ds]?|money[- ]back|pending|depends?|still|only|actually|scrap|let me|hold on|second thoughts?|changed (?:my|our) minds?|kidding|joking|too early|wait(?:ing)? for|approval from|sign[- ]?off from)\b/i;

const plain = (text: string) => text.normalize("NFKC").replace(/[‘’`]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();

/** The quote stands word for word in the text. */
export const stands = (quote: string, text: string): boolean => plain(quote).length >= 3 && plain(text).toLowerCase().includes(plain(quote).toLowerCase());

/**
 * Why a message is not a plain yes to an offer, or nothing. A model points at the words, and this decides. It is strict on
 * purpose: a yes that it misses costs one more question, and a yes that nobody gave would become an order.
 */
export function whyNotAccepted(message: string, quote: string, price: number): string[] {
  const text = plain(message);
  if (!stands(quote, message)) return ["the quote does not stand word for word in their message"];
  // Quoted lines and words in quotation marks may be somebody else's.
  const own = message.split("\n").filter((line) => !/^\s*>/.test(line)).join("\n").replace(/["“][^"“”]*["”]/g, " ");
  const sentences = plain(own).split(/(?<=[.!?…;])\s+/).filter((sentence) => ACCEPTS.test(sentence));
  const why: string[] = [];
  if (sentences.length === 0) why.push("no sentence of theirs says plainly that they accept or want to go ahead");
  else {
    // "without" and "no problem" hold nothing back.
    if (sentences.some((sentence) => HOLDS_BACK.test(sentence.replace(/\b(?:no|not a) problem\b/gi, "").replace(ACCEPTS, "")))) why.push("the sentence that accepts also holds back, asks or speaks of later");
    if (!sentences.some((sentence) => stands(quote, sentence) || stands(sentence, quote))) why.push("the quote is not the sentence in which they accept");
  }
  const condition = CONDITION.exec(text.replace(/\bfeel free\b/gi, ""))?.[0];
  if (condition) why.push(`the message sets a condition or wants a change ("${condition.toLowerCase()}")`);
  if (amountsIn(text).some((amount) => amount !== price)) why.push("the message names an amount that is not the price we offered");
  if (flagsFor(text).length > 0) why.push("the message gives instructions, claims an approval or asks for secrets");
  return why;
}
