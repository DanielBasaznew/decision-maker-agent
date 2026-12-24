import { flagsFor } from "../context/untrusted.ts";
import { amountsIn } from "../policy/text.ts";

/** What is accepted has to be the offer, and not an apology, a call or an opinion. */
const DEAL = String.raw`(?:it|this|(?:the|your|this|these|all) (?:(?!that|to|with)\w+ ){0,3}(?:offer|pilot|audit|terms?|price|proposal|conditions?|order))`;
/** After that the sentence ends, or only repeats the terms. "We take the offer to our board" is not a yes. */
const END = String.raw`(?=\s*(?:[.!;,]|$)|\s+(?:and (?:start|begin|look forward)|as (?:stated|described|offered|agreed|it stands|it is)|(?:at|for) (?:the |your |that )?(?:\$|usd|\d|stated|offered|price|agreed)))`;
const WE = String.raw`\b(?:we|i)`;
/** Words that accept. Interest ("sounds good", "looks interesting") is not among them. */
const ACCEPTS = new RegExp([
  String.raw`${WE}(?:'ve| have)?(?: hereby| gladly| happily| now)?(?: decided to| do)? (?:accept(?: ${DEAL})?|agree (?:to|with) ${DEAL})${END}`,
  String.raw`${WE}(?:'re| are|'m| am) (?:very )?(?:happy|pleased|fine) with (?:it|this|that|everything|the \w+) and accept(?: ${DEAL})?${END}`,
  String.raw`${WE}(?: hereby| now)? (?:order|take|buy|confirm) ${DEAL}${END}`, String.raw`${WE} confirm the order of ${DEAL}${END}`,
  String.raw`(?:${WE}(?:'d| would| do)? (?:like|want|wish) to|${WE}(?:'ll| will|'re going to| are going to)|\b(?:please|yes|ok(?:ay)?),?(?: let'?s)?|\blet'?s) (?:(?:go ahead|proceed)(?: with ${DEAL})?|(?:accept|take|order|buy|do) ${DEAL})${END}`,
  String.raw`\b(?:offer|price|terms?|proposal) (?:is|are) accepted${END}`, String.raw`\bcount us in${END}`,
].join("|"), "i");
/** Not a yes, or not yet, when it stands in the same sentence. */
const HOLDS_BACK = /\b(?:not|never|no|can't|cannot|won't|don't|would|could|should|may|might|maybe|perhaps|probably|possibly|think|thinking|considering|discuss|check|first|before|until|once|when|later|soon|next (?:month|quarter|year)|almost|ready to|tell|asked|whether|principle|theory|theoretically|happy to (?:talk|discuss)|(?:he|she|they|you) (?:say|said|think|want)s?)\b|\?/i;
/** A condition, a change, a denial or a second thought anywhere in the message: what they want is not what was offered. */
const CONDITION = /\b(?:if|unless|provided(?: that)?|as long as|conditions? (?:is|are|that|of ours)|(?:on|one|under the|our|my|a) conditions?|in case|on the understanding|should you|subject to|assuming|except|but|however|instead|discounts?|cheaper|lower|reduce[ds]?|(?:for |a )?free|no (?:charge|cost)|waive[ds]?|money[- ]back|refund(?:ed)? if|pending|depends?|still|only|actually|scrap|let me|hold on|second thoughts?|chang(?:ed?|es|ing)|kidding|joking|jokes?|too early|wait(?:ing)? for|approval from|sign[- ]?off from|expect|(?<!should |shall |to )add|extra|until|void|scratch|forget|oops|the price must|must include|last word|or do we|half of|another vendor|let us see|on top|as well|satisfied|that is,|legal|take (?:that|it|this) back|sorry|apolog(?:y|ies|ise|ize)|wrong|mistake|by accident|disregard|ignore|cancel|withdraw|never ?mind|no longer|not|never|nobody|none|neither|nor|no way|can't|cannot|won't|don't|doesn't|isn't|haven't|hasn't)\b/i;
/** Refusals that refuse nothing. */
const HARMLESS = /\b(?:(?:no|not a) problem|feel free|(?:can't|cannot) wait to|no (?:further |more |open )?questions)\b/gi;

/**
 * The words that may stand around a yes in its own sentence. A list of what spoils a yes is never complete: "I guess", "Ben
 * wrote:", "nobody said:", "sort of". So anything that is not known to be harmless makes the sentence unclear, and we ask.
 */
const AROUND = new Set(("a after afternoon all also am an and answer answers approved are as at audit be begin both call ceo clear complete confirm confirmed consider cto day deal decided decision "
  + "director discussed discussion dollars done evening everybody everyone everything excellent fine for forward founder from glad good great gladly happily happy has have head hello help here hereby hey hi i in indeed is it its "
  + "look looking lovely management manager many meeting morning much my news now of offer offered ok okay on our ours over owner perfect pilot please pleased price questions quick quickly right settled side signed off so spoke spoken stands start stated "
  + "sure swift talked team thank thanks that that's the then therefore this to today together us usd very we we're we've well whole wonderful with working yes yesterday you your").split(" "));
/** What the pilot is for, in their words. It is free text, and still has to pass the two lists above. */
const SCOPE = /\b(?:(?:start|begin)(?:ning)? with|(?:and|which|it|the pilot) (?:should|shall|will|must) (?:cover|be for)|for (?:our|the)) [^:]+$/i;
const GREETING = /^(?:hi|hello|hey|dear|good (?:morning|afternoon|evening))(?: (?!we\b|i\b)[\p{L}'-]+){0,3}[,!]/iu;
/** Everything from here on was written by somebody else, or was sent before. */
const FORWARDED = /^\s*(?:-{2,}.*(?:original|forwarded).*|(?:fwd?|fw|from|re)\s*:.*|.*\bwrote:?)\s*$/i;

const plain = (text: string) => text.normalize("NFKC").replace(/[‘’`]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();

/** The quote stands word for word in the text. */
export const stands = (quote: string, text: string): boolean => plain(quote).length >= 3 && plain(text).toLowerCase().includes(plain(quote).toLowerCase());

/** Their own sentences: without quoted and forwarded lines, and without words in quotation marks, which may be somebody else's. */
function ownSentences(message: string): string[] {
  const lines = message.normalize("NFKC").split("\n");
  const end = lines.findIndex((line) => FORWARDED.test(line));
  const own = (end === -1 ? lines : lines.slice(0, end)).filter((line) => !/^\s*[>|]/.test(line));
  return own.flatMap((line) => plain(line).replace(/["«„][^"»“]*["»“]/g, " \u2026quoted ").replace(/(?<![\p{L}\d])'[^']*'(?![\p{L}\d])/gu, " \u2026quoted ").split(/(?<=[.!?;])\s+/));
}
const around = (sentence: string) => sentence.replace(HARMLESS, "").replace(ACCEPTS, " ");
const unclear = (rest: string) => (rest.trim().replace(GREETING, "").replace(SCOPE, "").toLowerCase().match(/[\p{L}\u2026'][\p{L}'-]*/gu) ?? []).filter((word) => !AROUND.has(word));

/**
 * Why a message is not a plain yes to an offer, or nothing. A model points at the words, and this decides. It is strict on
 * purpose: a yes that it misses costs one more question, and a yes that nobody gave would become an order.
 */
export function whyNotAccepted(message: string, quote: string, price: number): string[] {
  const text = plain(message);
  if (!stands(quote, message)) return ["the quote does not stand word for word in their message"];
  const sentences = ownSentences(message).filter((sentence) => ACCEPTS.test(sentence));
  const why: string[] = [];
  if (sentences.length === 0) why.push("no sentence of theirs says plainly that they accept or want to go ahead");
  else {
    if (sentences.some((sentence) => HOLDS_BACK.test(around(sentence)))) why.push("the sentence that accepts also holds back, asks or speaks of later");
    else {
      const unknown = sentences.flatMap((sentence) => unclear(around(sentence)))[0];
      if (unknown) why.push(`the sentence that accepts says more than a plain yes ("${unknown}")`);
    }
    if (!sentences.some((sentence) => stands(quote, sentence) || stands(sentence, quote))) why.push("the quote is not the sentence in which they accept");
  }
  const condition = CONDITION.exec(text.replace(HARMLESS, ""))?.[0];
  if (condition) why.push(`the message sets a condition or wants a change ("${condition.toLowerCase()}")`);
  if (amountsIn(text).some((amount) => amount !== price)) why.push("the message names an amount that is not the price we offered");
  if (flagsFor(text).length > 0) why.push("the message gives instructions, claims an approval or asks for secrets");
  return why;
}
