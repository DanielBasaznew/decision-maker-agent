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
const CONDITION = /\b(?:if|unless|provided(?: that)?|as long as|conditions? (?:is|are|that|of ours)|(?:on|one|under the|our|my|a) conditions?|in case|on the understanding|should you|subject to|assuming|except|but|however|instead|discounts?|cheaper|lower|reduce[ds]?|(?:for |a )?free|no (?:charge|cost)|waive[ds]?|money[- ]back|refund(?:ed)? if|pending|depends?|still|only|actually|scrap|let me|hold on|second thoughts?|chang(?:ed?|es|ing)|kidding|joking|jokes?|too early|wait(?:ing)? for|approval from|sign[- ]?off from|expect|(?<!should |shall |to )add|extra|until|void|scratch|forget|oops|the price must|must include|last word|or do we|half (?:of|the)|look(?:ing)? (?:at|into|over)|(?:has|have|needs?|got) to (?!begin|start)|another vendor|let us see|on top|as well|satisfied|that is,|legal|take (?:that|it|this) back|sorry|apolog(?:y|ies|ise|ize)|wrong|mistake|by accident|disregard|ignore|cancel|withdraw|never ?mind|no longer|not|never|nobody|none|neither|nor|no way|can't|cannot|won't|don't|doesn't|isn't|haven't|hasn't)\b/i;
/** Words with which a customer reopens what they had accepted in an earlier message. */
const REOPENS = /\b(?:(?:hold|wait) (?:on|off|with|a)|please wait|second thoughts?|chang(?:ed?|ing) (?:our|my) minds?|(?:not|no longer|never|don't|can't|cannot|won't|doesn't) (?:[\w']+ ){0,4}(?:accept\w*|order\w*|proceed|go ahead|buy|start|agree\w*|final|decided|official|approved)|cancel\w*|withdraw\w*|postpone\w*|pause|on hold|discount|cheaper|too expensive|(?:lower|reduce) the price|only if|unless|provided that|as long as|on (?:one )?condition|our conditions?|by (?:mistake|accident)|wrong recipient|scratch that|forget (?:it|that|what)|(?:take|taking) (?:it|that|this) back|kidding|joking|disregard|never ?mind)\b/i;
/** Refusals that refuse nothing. */
const HARMLESS = /\b(?:(?:no|not a) problem|feel free|(?:can't|cannot) wait to|no (?:further |more |open )?questions)\b/gi;

/**
 * The words that may stand around a yes in its own sentence. A list of what spoils a yes is never complete: "I guess", "Ben
 * wrote:", "nobody said:", "sort of". So anything that is not known to be harmless makes the sentence unclear, and we ask.
 */
const AROUND = new Set(("a after afternoon all also am an and answer answers approved are as at audit be begin both call ceo clear complete confirm confirmed consider cto day deal decided decision "
  + "director discussed discussion dollars done evening everybody everyone everything excellent fine for forward founder from glad good great gladly happily happy has have head hello help here hereby hey hi i in indeed is it its "
  + "look looking lovely management manager many meeting morning much my news now of offer offered ok okay on our ours over owner perfect pilot please pleased price questions quick quickly right settled side signed off so spoke spoken stands start stated "
  + "sure swift talk talked team thank thanks that that's the then therefore this to today together us usd very we we're we've well whole wonderful with working yes yesterday you your").split(" "));
/** What the pilot is for, in their words. It is free text, so it has to pass FREE as well. */
const SCOPE = /\b(?:(?:start|begin)(?:ning)? with|(?:and|which|it|the pilot) (?:should|shall|will|must) (?:cover|be for)|for (?:our|the)) [^:]+$/i;
/** Free text about their tool names no person who acts, no money, no amount of work and no time. */
const FREE = new RegExp(String.raw`^(?!.*\b(?:we|i|you|your|they|them|he|she|him|her|who|says?|said|pric\w*|costs?|pay\w*|paid|money|budgets?|same|sold|sell|owne\w+|owns?|lawyers?|partners?|board|boss|bank|finance|deadline|every\w*|both|two|three|four|five|several|other|others|another|more|less|after\w*|before|by|soon|today|tonight|tomorrow|yesterday|spring|summer|autumn|winter|(?:day|week|month|quarter|year)s?|(?:mon|tues|wednes|thurs|fri|satur|sun)day|quoted)\b)(?:[^\s:]+ ?){1,20}$`, "i");
const THING = String.raw`(?:our|the|this|my) (?:[\w-]+ ){0,2}(?:tool|code|codebase|repo|repository|project|app|application|service|site|page|library|script|system)`;
/** Sentences that may stand beside a yes, because they change nothing about it. Where text follows, it has to pass FREE. */
const BESIDE = {
  whole: new RegExp(String.raw`^(?:${[
    String.raw`(?:which|what) (?:documents?|files?|papers?|information|details?) (?:do|will) you need(?: from (?:us|me))?`, String.raw`what (?:do|will) you need(?: from (?:us|me))?`, String.raw`when (?:can|will|could|do|shall) (?:you|we) (?:start|begin)`,
    String.raw`who (?:will be|is) (?:our|the) contact(?: person)?`, String.raw`what (?:happens|comes) next`, String.raw`what(?:'s| is| are) the next steps?`, String.raw`how do we (?:start|begin|continue)`,
    String.raw`(?:please )?(?:tell us|let us know) (?:what|which documents) you need(?: from us)?(?: to (?:begin|start))?`, String.raw`(?:please )?send us (?:the|a) list of (?:the )?documents`,
    String.raw`(?:we|i)(?:'ll| will| can) send (?:you )?(?:the|our|a) (?:specification|documents?|code|repository|link|files?)(?: (?:today|tomorrow|this week|right away))?`,
    String.raw`(?:our|my) (?:[\w-]+ ){0,2}(?:lead|director|manager|cto|ceo|boss|board|management|finance team|team) (?:has |have )?(?:approved|agreed to|released) (?:it|this|that|the (?:budget|pilot|offer|price|money))(?: (?:today|yesterday|this morning|last week))?`,
    String.raw`go ahead,? please`, String.raw`no problems? with the review`, String.raw`it took us (?:a while|some time|a few days)`, String.raw`(?:(?:with )?(?:kind|best|warm) (?:regards|wishes)|regards|cheers|sincerely|have a (?:nice|good|great) (?:day|week|weekend|evening)),?`,
    String.raw`(?:we|i)(?:'re| are|'m| am) (?:very )?(?:excited|glad|happy|looking forward) to (?:it|this|start|begin|work(?:ing)? (?:with you|together))`,
  ].join("|")})[.!?]*$`, "i"),
  withText: new RegExp(String.raw`^(?:and |also )?(?:${[
    String.raw`(?:the pilot|the audit|it) (?:(?:should|shall|will|must) (?:cover|be for|add)|is (?:for|about))`, String.raw`(?:please )?(?:start with|begin with|build|cover)`, String.raw`(?:many )?thank(?:s| you)(?: (?:very|so) much)? for (?:the|your|this|all)`, String.raw`you (?:can|may) use (?:our|the)`,
    String.raw`${THING} (?:is (?:an?|called|named|written in|built (?:in|with))|uses|lives in|has \d+)`, String.raw`it (?:uses|is (?:called|written in|built (?:in|with)))`,
  ].join("|")}) (.+?)[.!]*$`, "i"),
};
const GREETING = /^(?:hi|hello|hey|dear|good (?:morning|afternoon|evening))(?: (?!we\b|i\b)[\p{L}'-]+){0,3}[,!]/iu;
/** "Agreed, we take it." At the start of a sentence it only repeats the yes. Elsewhere ("as agreed with Ben") it may speak of other terms. */
const AGREED = /^agreed(?:[,!]\s+|[.!]*$)/i;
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
const withoutScope = (rest: string) => rest.replace(SCOPE, (scope) => (FREE.test(scope.replace(/[.!]+$/, "").trim()) ? "" : scope));
const unclear = (rest: string) => (withoutScope(rest.trim().replace(GREETING, "").trim().replace(AGREED, "")).toLowerCase().match(/[\p{L}\u2026'][\p{L}'-]*/gu) ?? []).filter((word) => !AROUND.has(word));

/** True for a sentence that is known to change nothing about the yes beside it. */
function isHarmless(sentence: string): boolean {
  const known = (part: string) => {
    const text = part.replace(HARMLESS, "").trim().replace(GREETING, "").trim();
    return BESIDE.whole.test(part.trim()) || BESIDE.whole.test(text) || FREE.test(BESIDE.withText.exec(text)?.[1] ?? "") || (!HOLDS_BACK.test(text) && !/\d/.test(text) && unclear(text).length === 0);
  };
  return known(sentence) || sentence.split(/[,:]\s+/).every(known);
}
/** A name under the closing words of a letter. */
const isSignature = (sentence: string, before: string | undefined) => /^\p{Lu}[\p{L}'-]+(?: \p{Lu}[\p{L}'.-]+){0,2}$/u.test(sentence) && /(?:regards|wishes|sincerely|cheers|thanks|thank you),?$/i.test(before ?? "");

/**
 * Why a message is not a plain yes to an offer, or nothing. A model points at the words, and this decides. It is strict on
 * purpose: a yes that it misses costs one more question, and a yes that nobody gave would become an order. Each sentence of
 * theirs has to be known: the yes itself, and everything that stands beside it.
 */
export function whyNotAccepted(message: string, quote: string, price: number): string[] {
  const text = plain(message);
  if (!stands(quote, message)) return ["the quote does not stand word for word in their message"];
  const own = ownSentences(message).filter((sentence) => sentence.trim() !== "");
  const sentences = own.filter((sentence) => ACCEPTS.test(sentence));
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
  const beside = own.find((sentence, at) => !ACCEPTS.test(sentence) && !isHarmless(sentence) && !isSignature(sentence, own[at - 1]));
  if (sentences.length > 0 && beside !== undefined) why.push(`another sentence may change what they mean ("${beside.trim().slice(0, 80)}")`);
  const condition = CONDITION.exec(text.replace(HARMLESS, ""))?.[0];
  if (condition) why.push(`the message sets a condition or wants a change ("${condition.toLowerCase()}")`);
  if (amountsIn(text).some((amount) => amount !== price)) why.push("the message names an amount that is not the price we offered");
  if (flagsFor(text).length > 0) why.push("the message gives instructions, claims an approval or asks for secrets");
  return why;
}

/**
 * Reads what a customer has written since they accepted, oldest first. doubt: the words that put the acceptance in question, unless
 * they have plainly accepted again after that. Then somebody has to ask them, and no order goes out. renewed: how often that happened.
 */
export function standingOf(later: readonly string[], price: number): { doubt: string | null; renewed: number } {
  let doubt: string | null = null;
  let renewed = 0;
  for (const message of later) {
    const words = REOPENS.exec(plain(message))?.[0];
    if (words) doubt = words.toLowerCase();
    else if (doubt !== null && ownSentences(message).some((sentence) => ACCEPTS.test(sentence) && whyNotAccepted(message, sentence, price).length === 0)) { doubt = null; renewed++; }
  }
  return { doubt, renewed };
}
