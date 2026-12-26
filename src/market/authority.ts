// Who may say yes. Code compares what the market's records say about a person; whether somebody agrees is read elsewhere.

/** The subject of our one question to the owner of the market, whether an order at the list price needs them each time (serve.ts). */
export const STANDING = "pilots-at-list-price";

const plainly = (text: string) => text.normalize("NFKC").replace(/[‘’`]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
const DECIDES = /\b(?:c[a-z]{1,2}o|chief|(?:co-?)?founder|owner|president|vp|head|director|partner|procurement|purchasing|buyer|general manager)\b/;
const DOES_NOT = /\b(?:engineer|developer|dev|contractor|security|analyst|assistant|intern|architect|designer|qa|tester|consultant|advisor|student|trainee)\b/;

/** Whether a role as the market writes it, such as "prospect-staff-engineer, Staff Engineer", decides about a purchase. undefined: it does not say. */
export function decides(role: string): boolean | undefined {
  const plain = plainly(role).replace(/[-_]/g, " ");
  return DECIDES.test(plain) ? true : DOES_NOT.test(plain) ? false : undefined;
}
const OPEN = /\b(?:not|never|if|once|when|until|unless|after|before|cannot|security)\b|n't\b/;
/** Somebody says of themselves that the decision is theirs. */
export const saysTheyDecide = (text: string): boolean => text.split(/(?<=[.!?])\s+|\n+/).map(plainly).some((said) => !OPEN.test(said)
  && /\bi (?:alone |myself |can |also )*(?:decide|sign|have (?:the |full )*(?:authority|budget|final say|sign-?off))\b|\bi(?:'m| am) (?:authori[sz]ed|the (?:buyer|decision[- ]maker))\b|\bmy (?:own )?(?:decision|budget)\b/.test(said));
/** Their words say that this colleague orders or has agreed: "Elena is ready to submit our order". */
export const namesOrderer = (words: string, name: string): boolean => {
  const first = plainly(name).split(" ")[0] ?? "";
  return first.length > 2 && words.split(/(?<=[.!?])\s+|\n+/).map(plainly).some((said) => !OPEN.test(said) && new RegExp(`(?<![\\p{L}\\d])${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\d])[^.;]{0,40}\\b(?:ready to|wants? to (?:order|buy|sign|submit)|(?:has|have) (?:agreed|approved|signed|decided|confirmed)|approve[sd]|agrees|orders|signs)\\b`, "u").test(said));
};
