/** Who writes this wants no more messages, also when nobody has recorded it yet. What they say about their own work, such as "we do not write specifications", is no such request. */
export const WANTS_NO_MESSAGES = /\b(?:unsubscribe|opt(?:ing)?[- ]?(?:me |us )?out|remove (?:me|us) from|leave (?:me|us) alone|stop (?:\w+ ){0,2}(?:writ|contact|e-?mail|messag|mail|send)\w*|(?<!\b(?:we|i|they) (?=\S+(?: not| longer)? (?:writ|contact)))(?:do not|don'?t|never|no longer) (?:\w+ ){0,2}(?:writ|contact|e-?mail|messag|mail (?:me|us)\b)\w*|no (?:more|further) (?:e-?mails?|messages?|mails?|contact))/i;
const TEAM = /\b(?:us|we|our|ours|anyone|anybody|everyone|everybody|(?:the|this|my) (?:whole )?(?:team|company|office))\b/i;
const ONLY_ME = /\b(?:me|my|i)\b/i;

/**
 * Whom an opt-out concerns, from the words of the message. asked: what the agent says; null is the whole team. It is made wider, never
 * narrower: they wrote for "us", or named nobody at all. A wrong opt-out costs us a contact, and a missed one costs them (RULE-01).
 */
export function optOutScope(text: string, writer: string | null, asked: string | null): string | null {
  if (asked === null) return null;
  const sentences = text.replace(/[‘’`]/g, "'").split(/\n+|(?<=[.!?])\s+/);
  const meant = sentences.filter((sentence) => WANTS_NO_MESSAGES.test(sentence));
  const words = (meant.length > 0 ? meant : sentences).join(" ");
  if (TEAM.test(words)) return null;
  return asked === writer && !ONLY_ME.test(words) ? null : asked;
}
