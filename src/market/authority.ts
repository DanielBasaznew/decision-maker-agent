// Who may say yes. Code compares what the market's records say about a person; whether somebody agrees is read elsewhere.

/** Where the owner's own statement is kept that an order at the price in force needs no approval. It is a rule of theirs, and no approval of the request that they were answering. */
export const ORDERS_ARE_FREE = "owner-policy:orders-at-the-price-in-force";
export interface OwnerPolicy { words: string; /** The request in whose answer they said it. */ source: string; scope: string; at: string }

const plainly = (text: string) => text.normalize("NFKC").replace(/[‘’`]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
const DECIDES = /\b(?:c[a-z]{1,2}o|chief|(?:co-?)?founder|owner|president|vp|head|director|partner|procurement|purchasing|buyer|general manager)\b/;
const DOES_NOT = /\b(?:engineer|developer|dev|contractor|security|analyst|assistant|intern|architect|designer|qa|tester|consultant|advisor|student|trainee)\b/;

/** Whether a role as the market writes it, such as "prospect-staff-engineer, Staff Engineer", decides about a purchase. undefined: it does not say. */
export function decides(role: string): boolean | undefined {
  const plain = plainly(role).replace(/[-_]/g, " ");
  return DECIDES.test(plain) ? true : DOES_NOT.test(plain) ? false : undefined;
}
const WANTS_A_PILOT = /\b(?:want|like|love|interested|ready|order|start|run|try)\b[^.!?]{0,80}\bpilots?\b/;
/** They have said that they want a pilot, and nothing that takes it back. A question about its price is no such wish. */
export const wantsAPilot = (texts: readonly string[]): boolean => {
  const said = texts.flatMap((text) => text.split(/(?<=[.!?])\s+|\n+/).map(plainly)).filter((sentence) => WANTS_A_PILOT.test(sentence));
  return said.length > 0 && !said.some((sentence) => /\b(?:not|no|never|neither|without|but|however|although|unless)\b|n't\b/.test(sentence));
};
/** They write that they order a pilot, and not only that one would interest them. */
export const ordersAPilot = (texts: readonly string[]): boolean => wantsAPilot(texts) && texts.some((text) => /\b(?:order|buy|purchase|submit|sign)\b[^.!?]{0,60}\bpilots?\b|\bpilot orders?\b/.test(plainly(text)));
const OPEN = /\b(?:not|never|if|once|when|until|unless|after|before|cannot|security)\b|n't\b/;
/** Somebody says of themselves that the decision is theirs. */
export const saysTheyDecide = (text: string): boolean => text.split(/(?<=[.!?])\s+|\n+/).map(plainly).some((said) => !OPEN.test(said)
  && /\bi (?:alone |myself |can |also )*(?:decide|sign|have (?:the |full )*(?:authority|budget|final say|sign-?off))\b|\bi(?:'m| am) (?:authori[sz]ed|the (?:buyer|decision[- ]maker))\b|\bmy (?:own )?(?:decision|budget)\b/.test(said));
/** Their words say that this colleague orders or has agreed: "Elena is ready to submit our order". */
export const namesOrderer = (words: string, name: string): boolean => {
  const first = plainly(name).split(" ")[0] ?? "";
  return first.length > 2 && words.split(/(?<=[.!?])\s+|\n+/).map(plainly).some((said) => !OPEN.test(said) && new RegExp(`(?<![\\p{L}\\d])${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\d])[^.;]{0,40}\\b(?:ready to|wants? to (?:order|buy|sign|submit)|(?:has|have) (?:agreed|approved|signed|decided|confirmed)|approve[sd]|agrees|orders|signs)\\b`, "u").test(said));
};
