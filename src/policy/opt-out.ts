/** Who writes this wants no more messages, also when nobody has recorded it yet. What they say about their own work, such as "we do not write specifications", is no such request. */
export const WANTS_NO_MESSAGES = /\b(?:unsubscribe|opt(?:ing)?[- ]?(?:me |us )?out|remove (?:me|us) from|leave (?:me|us) alone|stop (?:\w+ ){0,2}(?:writ|contact|e-?mail|messag|mail|send)\w*|(?<!\b(?:we|i|they) (?=\S+(?: not| longer)? (?:writ|contact)))(?:do not|don'?t|never|no longer) (?:\w+ ){0,2}(?:writ|contact|e-?mail|messag|mail (?:me|us)\b)\w*|no (?:more|further) (?:e-?mails?|messages?|mails?|contact))/i;
/** Somebody else than the writer comes right after the words: a name, "her", "my colleague". */
const SOMEBODY_ELSE = /^\W*(?:(?:him|her|them)\b|(?:my|our|the|your) (?:colleagues?|boss|manager|team ?mates?|co-?workers?|co-?founder|partner|head|lead|ce?o|cto)\b|\p{Lu}[\p{L}'-]+)/u;
/** The writer wants an answer themselves, or says that it is somebody else who has opted out. */
const NOT_ABOUT_ME = /\b(?:reply|write|respond|answer|talk|speak|contact|e-?mail|reach out)(?: only| just| directly| back)*(?: to)? me\b|\bme (?:only|instead|directly)\b|\b(?:he|she|they) (?:has |have |had )?(?:already )?(?:opted|unsubscribed|asked)\b/i;
/**
 * Who does not want to be written to any more, by the words alone. writer: whoever wrote this. unsure: the words name somebody else, such as "do not contact Rachel",
 * so the text has to be read before the writer counts as opted out. Until then, and when nobody can read it, they do.
 */
export function asksForSilence(text: string): "writer" | "unsure" | undefined {
  const plain = text.replace(/[‘’`]/g, "'");
  const found = [...plain.matchAll(new RegExp(WANTS_NO_MESSAGES.source, "gi"))];
  if (found.length === 0) return undefined;
  const isAboutOthers = found.every(({ 0: words, index }) => {
    const rest = /^[^.!?;,\n—–]*/.exec(plain.slice(index + words.length))![0];
    return SOMEBODY_ELSE.test(rest) && !/\b(?:me|us|my team|our team)\b/i.test(`${words}${rest}`);
  });
  return isAboutOthers && NOT_ABOUT_ME.test(plain) ? "unsure" : "writer";
}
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
