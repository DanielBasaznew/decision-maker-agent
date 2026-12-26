import type { Person } from "./forms.ts";

// Rules of the owner that want somebody of their side to be asked before a price, a start or an order. Code finds them, not a model: who is asked must not depend on a guess.

const plainly = (text: string) => text.normalize("NFKC").replace(/[‘’`]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();

const ASKS_FIRST = /\b(?:(?:check|confirm|consult|clear|agree|align|coordinate|speak|talk|verify)\b[^.;]{0,30}\bwith\b|consult\b|ask\b|(?:get|obtain|seek|need|needs|require|requires)\b[^.;]{0,30}\b(?:approval|sign-?off|consent|ok|okay|go-ahead|confirmation)\b|run\b[^.;]{0,40}\b(?:by|past)\b)[^;]*?\b(?:before|prior to|first|for|until)\b/i;
/** What our request for approval states. */
const IN_THE_REQUEST = /\b(?:pric\w*|quot\w*|discounts?|start(?:s|ing)?|dates?|weeks?|schedul\w*|pilots?|orders?|offers?)\b/i;
/** A bound, a ban or a subject that our request does not cover. Then the owner takes the case. */
const MORE_THAN_ASKING = /\b(?:never|not|no|don't|cannot|can't|only|must be|at (?:least|most)|more than|less than|fewer|over|under|above|below|between|max\w*|min\w*|up to|exceed\w*|refuse\w*|declin\w*|reject\w*|hand(?:s|ed)?[ -]?(?:off|over)|even|odd|contract\w*|legal|terms|payment\w*|invoice\w*|secur\w*|compliance|data|privacy|custom\w*|hosting|deploy\w*|on-prem\w*|scope|integrat\w*|free|people|team size|compan\w*|industr\w*|sector\w*|countr\w*|region\w*)\b|\b(?:from|until|after|before) (?:week|day|the \d|\d)|[<>≥≤]|\d+\s*%/i;

/** The rule wants somebody to be asked before a price, a start or an order. It may set a limit as well. */
export const asksFirst = (rule: string): boolean => { const plain = plainly(rule); return ASKS_FIRST.test(plain) && IN_THE_REQUEST.test(plain); };
/** It wants that and sets no limit of its own. In doubt it does. */
export const onlyAsksFirst = (rule: string): boolean => asksFirst(rule) && !MORE_THAN_ASKING.test(plainly(rule));

const A_DISCOUNT = /\b(?:(?:quot|offer|giv|grant|promis|agree|mak|approv)\w*(?: to| on)? )?(?:a |an |any |the |every |each )?(?:price |special )?discounts?\b/g;
const A_START = /\b(?:(?:commit|promis|confirm|agree|set|fix|quot|nam|offer|giv)\w*(?: to| on)? )?(?:a |an |any |the |every |each )?(?:pilot(?:'s|s)? )?start(?:ing)? (?:dates?|weeks?|times?|days?)\b/g;
/**
 * The rule wants to be asked only before a discount or a committed start, by its own words: "before quoting discounts or committing pilot start dates".
 * An offer at the owner's price that leaves the start open does neither. Anything else after "before" makes it a rule about every offer.
 */
export const onlyDiscountOrStart = (rule: string): boolean => {
  const tail = /\b(?:before|prior to)\b(.*)$/.exec(plainly(rule))?.[1];
  return onlyAsksFirst(rule) && tail !== undefined && /^(?:[\s,.;]|\bor\b|\band\b)*$/.test(tail.replace(A_DISCOUNT, " ").replace(A_START, " "));
};

/** Every subject that the rule wants somebody to be asked about is a discount or the time of a start: "ask Ops about scheduling and Finance about discount rules before quoting". */
export const asksAboutDiscountOrStart = (rule: string): boolean => {
  const subjects = [...plainly(rule).matchAll(/\babout (.+?)(?= and [^.;]*?\babout\b| before\b| prior to\b| first\b|[.;]|$)/g)].map(([, subject]) => subject!);
  return asksFirst(rule) && subjects.length > 0 && subjects.every((subject) => /^(?:(?:the|any|all|our|their|current|special) )?(?:discounts?|schedul\w*|(?:pilot )?start(?:s|ing)?|timing|dates?|weeks?)(?: (?:rules?|constraints?|limits?|dates?|weeks?|times?|policy|policies|approvals?|questions?))*$/.test(subject));
};

const APPROVAL = String.raw`(?:approv\w*|sign(?:ed|s)?[ -]?off|permission|consent|go-ahead|authori[sz]\w*)`;
const WANTS_APPROVAL = new RegExp(String.raw`\b(?:needs?|requires?|get|gets|obtain|seek|wait for|without|after|must (?:be|have|get)|only|first)\b[^.;]{0,40}\b${APPROVAL}|\b${APPROVAL}\b[^.;]{0,30}\b(?:required|needed|necessary|before|first|by (?:me|us|the owner))\b|\b(?:owner|i|we) (?:must |has to |have to )?(?:approves?|signs? off|decides?)\b`);
/** The owner wants to approve orders. Words about discounts alone do not say so, and in doubt it does. */
export const wantsOrdersApproved = (rule: string): boolean => {
  const plain = plainly(rule);
  return WANTS_APPROVAL.test(plain) && /\b(?:orders?|pilots?|sales?|sell\w*|deals?|purchases?|every\w*|anything|all|commit\w*)\b/.test(plain);
};
/**
 * The owner's own statement, in answer to a request of ours, that an order at the price in force needs no approval of theirs. Seen in practice 5, where the
 * status beside it was "rejected". Whether one of their rules asks for approval all the same is looked at apart from it.
 */
export function ordersNeedNoApproval(note: string): boolean {
  return note.split(/(?<=[.!?])\s+/).map(plainly).some((said) => {
    const rest = said.replace(/\bunless (?:one of )?(?:my|our|the) (?:own )?rules? (?:asks?|says?|requires?|wants?)(?: for)?(?: it| so)?\b/, "");
    return /^(?:an|any|every|all|each)? ?(?:pilot )?orders? at (?:the|my|our) (?:price in force|current price|list(?:ed)? price)\b[^,;]{0,10}\b(?:does not|do not|doesn't|don't) (?:need|require) (?:my |any |an |the owner's )?approval\b/.test(rest) && !/\b(?:unless|except|only|if|but|until|when|after)\b/.test(rest);
  });
}

/** The owner wants a start settled before anything is ordered. Then an order that leaves it open may not go in. */
export const wantsStartFirst = (rule: string): boolean => /\b(?:no|not|never|nothing|wait|hold|don't|only)\b[^.;]{0,60}\b(?:orders?|ordered|pilots?|book\w*|plac\w*)\b[^.;]{0,60}\b(?:before|until|unless|without|once|after|when)\b[^.;]{0,60}\b(?:starts?|weeks?|dates?|ops|finance|confirm\w*|agreed?)\b/.test(plainly(rule));
/** Their answer to whether an order may go in with its start open is no, or yes only under a condition. "No approval is needed" is none. */
export const refusesOpenStart = (answer: string): boolean =>
  (/^\W*no\b(?! (?:objections?|problem|concerns?|issues?)\b)/.test(plainly(answer)) && !/\bno (?:need|approval)\b|\b(?:not|n't) (?:need|require)\b/.test(plainly(answer)))
  || answer.split(/(?<=[.!?])\s+/).some((said) => !ordersNeedNoApproval(said) && /\b(?:only (?:if|after|when|once)|not (?:before|until|without)|until|unless|wait)\b/.test(plainly(said)) && /\b(?:starts?|weeks?|dates?|ops|finance|confirm\w*|agree\w*|orders?|ordered)\b/.test(plainly(said)));

const THE_OWNER = /(^|[-_.])(owner|founder|ceo)$/i;
/** 2: the owner, who decides. 1: an ID that only begins with "owner", such as owner_ops. 0: anybody else of their side. */
export function ownerRank({ id, role }: Pick<Person, "id" | "role">): number {
  if (THE_OWNER.test(id)) return 2;
  if (/owner|founder|ceo/i.test(id)) return 1;
  return /\b(?:owner|founder|ceo)\b/i.test(role) ? 2 : 0;
}

/**
 * Whom a rule names beside the owner: people of the owner's side by ID, name or role, and an ID in brackets such as "(owner_ops)" although the market does
 * not list it, because the owner has written it. others: the IDs of everybody else, who are never asked about a sale.
 */
export function namedIn(rule: string, ownerSide: readonly Person[], others: ReadonlySet<string>): string[] {
  const text = plainly(rule);
  const says = (words: string) => words.length > 2 && new RegExp(`(?<![\\p{L}\\d_])${words.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\d_])`, "u").test(text);
  const known = ownerSide.filter((person) => ownerRank(person) < 2 && [person.id, person.name, ...person.role.split(/,\s*/)].some((words) => !/^owner$/i.test(words) && says(words))).map(({ id }) => id);
  const written = [...rule.matchAll(/\(([a-z][a-z0-9]*(?:[_-][a-z0-9]+)+)\)/g)].map(([, id]) => id!).filter((id) => !others.has(id) && !THE_OWNER.test(id));
  return [...new Set([...known, ...written])];
}

const NOT_REACHED = /\b(?:(?:can ?not|can't|could not|couldn't) be (?:reached|contacted|asked)|(?:is|are) (?:not|un)[ -]?(?:available|reachable)|unavailable|unreachable|absent|away|out of office|(?:do(?:es)? not|don't|doesn't) (?:answer|reply|respond)|(?:gives?|there is|without|no) (?:an |no )?(?:answer|reply|response))\b/gi;
const OWNER_DECIDES = /\b(?:the |practice )?owner(?:'s)?\b[^.;]{0,40}\b(?:decides?|approves?|overrides?|overrules?|replaces?|suffices?|is enough|sign(?:s)? off|final (?:say|decision))\b|\b(?:ask|decided by|approved by|up to) the owner\b/i;
const IN_THEIR_PLACE = /\b(?:overrides?|overrules?|replaces?|in (?:their|his|her) (?:place|stead)|instead of (?:them|ops|finance)|final (?:say|decision))\b/i;
/** Such words may forbid it, put it off or tie it to something else. Then it allows nothing. */
const NOT_ALLOWED = /\b(?:no|not|never|nobody|cannot|only if|unless|except|wait|hold|until|after|before)\b|n't\b/i;

/**
 * Whether this sentence of the owner lets the owner decide in the place of somebody who cannot be asked. It has to say so. An approval alone is no such
 * permission. missing: the ID of who gave no answer. named: everybody whom the rule wants to be asked, so that a permission for one does not count for another.
 */
export function ownerMayDecide(rule: string, missing: string, named: readonly string[]): boolean {
  const text = plainly(rule);
  const rest = text.replace(NOT_REACHED, "").replace(/\bnot only\b/g, "");
  if (!OWNER_DECIDES.test(rest) || NOT_ALLOWED.test(rest) || !(rest !== text || IN_THEIR_PLACE.test(rest))) return false;
  // A permission about discounts says nothing about a start.
  if (/\b(?:discount\w*|price\w*|refund\w*|budget\w*)\b/.test(rest) && !/\b(?:start\w*|pilots?|orders?|everything|anything)\b/.test(rest)) return false;
  const called = (id: string) => new RegExp(`\\b${id.split(/[-_.]/).filter((part) => part !== "owner").at(-1) ?? id}\\b`).test(text.replace(/[-_]/g, " "));
  return called(missing) || (!named.some(called) && /\b(?:they|them|their|either|both|any(?:one|body)?|some(?:one|body)|people|person|colleagues?)\b/.test(text));
}

const NOT_CLAIMED = /\b(?:do not|don't|never|must not|cannot|can't) (?:claim|promise|offer|support)\b:?(.*)$/;
/** Words that say what kind of thing it is and not which. */
const KIND = /^(?:a|an|any|the|our|we|have|and|or|of|for|with|to|that|deployments?|support|hosting|compliance|compliant|certifications?|certified|dedicated|fully?|environments?|options?|installations?|sla|uptime|baa)$/;
const inWords = (text: string) => plainly(text).split(/[^\p{L}\d.%]+/u).map((word) => word.replace(/^\.+|\.+$/g, "")).filter(Boolean);
/**
 * The sentence of the owner that forbids to claim just what a customer asks about: "DO NOT claim FedRAMP, on-prem air-gapped deployment." Every word that names
 * the thing has to stand in their question. undefined: none does, and then somebody has to be asked.
 */
export function deniedBy(quote: string, passages: readonly { id: string; from: string; text: string }[]): string | undefined {
  const asked = new Set(inWords(quote));
  return passages.find(({ text }) => {
    const list = NOT_CLAIMED.exec(plainly(text))?.[1];
    // "Do not promise X without/before ..." has a condition, so it is no plain no.
    if (list === undefined || /\b(?:without|before|unless|until|except|only|if|when)\b/.test(list)) return false;
    return list.split(/,|;|\bor\b|\band\b/).some((item) => { const names = inWords(item).filter((word) => !KIND.test(word)); return names.length > 0 && !/discount|price|free|refund/.test(item) && names.some((word) => word.length > 2) && names.every((word) => asked.has(word)); });
  })?.id;
}

/** What they say to "Do you agree?". unclear goes to the owner word for word, and is never taken for a yes. */
export function agreement(answer: string): "yes" | "no" | "unclear" {
  const text = plainly(answer);
  if (/^\W*(?:no|nope|not|never|sorry|unfortunately|negative)\b(?!\s+(?:problem|objections?|concerns?|issues?))|\b(?:do not|don't|cannot|can't|won't|will not) (?:agree|approve|support|commit|start|confirm|do (?:that|this|it))\b/.test(text)) return "no";
  return /^\W*(?:yes|agreed|approved|confirmed|ok|okay|fine|sure|go ahead)\b/.test(text) && !/\b(?:but|only|if|unless|except|provided|as long as|subject to|not|no|until|pending|however|instead)\b|n't\b/.test(text) ? "yes" : "unclear";
}
