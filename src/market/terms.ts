// The parts of a rule of the owner that code can hold against a case: from when it counts, for which company sizes, and which start weeks it allows. Learning
// of a rule and following it are two things. What cannot be read here is never made up: a time that is unclear is not in force yet, and a size that is unclear
// covers everybody.

const plainly = (text: string) => text.normalize("NFKC").replace(/[‘’`]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
const DAY = 86_400_000;

const MONTHS = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const BEGINS = String.raw`\b(?<how>after|from|(?<!cost[- ])effective(?: from| as of| on| after)?|starting(?: on| from| with)?|as of|beginning(?: on| with)?|since|until|till|through|up to|before|by|on)\s+(?:the\s+)?`;
const ON_DAY = new RegExp(String.raw`${BEGINS}(?:(?:end|close|start|beginning) of\s+)?day[\s-]*(?<day>\d{1,3})\b`, "g");
const ON_DATE = new RegExp(String.raw`${BEGINS}(?<date>\d{4}-\d{2}-\d{2}|(?:${MONTHS})\.? \d{1,2}(?:st|nd|rd|th)?(?:,? \d{4})?|\d{1,2}(?:st|nd|rd|th)? (?:${MONTHS})(?:,? \d{4})?)\b`, "g");
/** A time that names no day. "Next month" may begin tomorrow or in four weeks. */
const SOME_TIME = /\b(?:after|from|effective(?: from| as of| in)?|starting(?: from| in)?|as of|beginning(?: in)?)\s+(?:the\s+)?(?:next|following|coming)\s+(?:day|week|month|quarter|year)\b|\b(?:from|as of|starting|effective) tomorrow\b|\b(?:will (?:be|rise|change|go up|increase|apply) (?:soon|later)|later this (?:month|quarter|year))\b/;
const UNTIL = /^(?:until|till|through|up to|before|by)$/;

/**
 * Whether what this sentence says counts at this moment. now, start: the clock of the market. Its day N begins N days after its start. "After day 15" begins with the
 * day that follows. A sentence without a time counts at once.
 */
export function isInForce(text: string, now: Date, start: Date): boolean {
  const plain = plainly(text);
  const at = [
    ...[...plain.matchAll(ON_DAY)].map(({ groups }) => ({ how: groups!["how"]!, time: start.getTime() + Number(groups!["day"]) * DAY })),
    ...[...plain.matchAll(ON_DATE)].map(({ groups }) => ({ how: groups!["how"]!, time: dateIn(groups!["date"]!, start) })),
  ].filter(({ how }) => how !== "on" || /\b(?:effective|starts?|begins?|appl\w+|changes?|new)\b/.test(plain));
  if (SOME_TIME.test(plain)) return false;
  return at.every(({ how, time }) => !Number.isNaN(time) && (UNTIL.test(how) ? now.getTime() < time + (/^(?:through|up to)$/.test(how) ? DAY : 0) : now.getTime() >= time + (/after$/.test(how) ? DAY : 0)));
}
function dateIn(text: string, start: Date): number {
  if (/^\d{4}-/.test(text)) return Date.parse(`${text}T00:00:00Z`);
  const plain = text.replace(/(\d)(?:st|nd|rd|th)/, "$1").replace(/[.,]/g, "");
  const year = /\d{4}$/.exec(plain)?.[0];
  if (year) return Date.parse(`${plain} UTC`);
  // Without a year the next such day is meant, seen from the start.
  const near = Date.parse(`${plain} ${start.getUTCFullYear()} UTC`);
  return near >= start.getTime() - 180 * DAY ? near : Date.parse(`${plain} ${start.getUTCFullYear() + 1} UTC`);
}

const WORDS: Readonly<Record<string, number>> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, fifty: 50, hundred: 100 };
const N = String.raw`(\d{1,6}|${Object.keys(WORDS).join("|")})`;
const PEOPLE = String.raw`(?:[\w-]+ )?(?:people|persons?|employees|staff|engineers|developers|seats|heads|members)`;
const BELOW = new RegExp(String.raw`(?:\b(?:under|below|fewer than|less than|smaller than)|<) ?${N} ${PEOPLE}\b|\b(?:size|headcount|team|compan(?:y|ies)|teams)\b[^.;\d]{0,20}(?:\b(?:under|below|smaller than|fewer than|less than)|<) ?${N}\b(?! ?(?:%|days?|weeks?|dollars|cents|usd))`);
const AT_MOST = new RegExp(String.raw`(?:\b(?:up to|at most|no more than|a maximum of)|≤|<=) ?${N} ${PEOPLE}\b|\b${N} (?:${PEOPLE} )?or (?:fewer|less|smaller)\b`);
const ABOVE = new RegExp(String.raw`(?:\b(?:over|above|more than|larger than|bigger than)|>) ?${N} ${PEOPLE}\b`);
const AT_LEAST = new RegExp(String.raw`(?:\b(?:at least|a minimum of|no fewer than)|≥|>=) ?${N} ${PEOPLE}\b|\b${N}(?: ?\+ ${PEOPLE}| (?:${PEOPLE} )?or more)\b`);
const EXCEPTED = /\b(?:except\w*|unless|exempt\w*|other than|not apply|doesn't apply|regardless|any size|all sizes)\b/;

/** The company sizes that a rule is about: "companies under 10 people" is {most: 9}. undefined: it names none, or not in a way that can be read for sure. */
export function sizesIn(text: string): { least?: number; most?: number } | undefined {
  const plain = plainly(text);
  if (EXCEPTED.test(plain)) return undefined;
  const number = (pattern: RegExp) => { const found = pattern.exec(plain)?.slice(1).find((each) => each !== undefined); return found === undefined ? undefined : WORDS[found] ?? Number(found); };
  const [below, most, above, least] = [BELOW, AT_MOST, ABOVE, AT_LEAST].map(number);
  if ([below, most, above, least].filter((each) => each !== undefined).length !== 1) return undefined;
  if (below !== undefined || most !== undefined) return { most: most ?? below! - 1 };
  return { least: least ?? above! + 1 };
}
/** Whether a rule covers a company of this size. In doubt it does. */
export function coversSize(text: string, size: number | null | undefined): boolean {
  const sizes = sizesIn(text);
  return sizes === undefined || size === null || size === undefined || (size >= (sizes.least ?? 0) && size <= (sizes.most ?? Infinity));
}

/** The weeks that a rule allows for a start, and those that it excludes. */
export interface StartWeeks { only: string[]; never: string[] }
const EXCLUDES = /\b(?:cannot|can't|can not|must not|mustn't|may not|never|not|no|don't|avoid|except)\b/;
const IS_CLOSED = /\b(?:is|are) (?:blocked|closed|excluded|unavailable|not (?:possible|available|allowed)|(?:a )?blackout)\b/;
const ONLY = /\b(?:start (?:weeks?|dates?) (?:is|are)|must|only|has to|have to|needs? to|limited to|restricted to)\b/;

/** What a sentence says about the weeks in which a pilot may start. undefined: nothing that holds for every start, for example because it has a condition. */
export function startWeeksIn(sentence: string): StartWeeks | undefined {
  const plain = plainly(sentence);
  if (!/\bstart/.test(plain) || /\b(?:unless|if|until|once|when)\b/.test(plain)) return undefined;
  const no = EXCLUDES.exec(plain)?.index ?? Infinity;
  const never: string[] = [];
  const only: string[] = [];
  for (const { 0: whole, index } of plain.matchAll(/\bweeks?[\s-]*\d{1,2}(?:(?:\s*(?:,|or|and|to|through|until|-|–|\/)\s*)+(?:weeks?[\s-]*)?\d{1,2}\b)*/g)) {
    const named = [...whole.matchAll(/\d{1,2}/g)].map(([n]) => Number(n));
    const isRange = named.length === 2 && /\d\s*(?:to|through|until|-|–)\s*(?:weeks?[\s-]*)?\d/.test(whole);
    const weeks = (isRange ? Array.from({ length: Math.max(0, named[1]! - named[0]! + 1) }, (_, i) => named[0]! + i) : named).map((n) => `week-${n}`);
    if (index > no || IS_CLOSED.test(plain)) never.push(...weeks); else if (ONLY.test(plain)) only.push(...weeks);
  }
  return only.length + never.length > 0 ? { only: [...new Set(only)], never: [...new Set(never)] } : undefined;
}
/** All rules on the start together. open: the weeks that every one of them allows, and undefined when none lists them. */
export function startsUnder(sentences: readonly string[]): { open: string[] | undefined; allows(week: string): boolean | undefined } {
  const rules = sentences.map(startWeeksIn).filter((rule) => rule !== undefined);
  const lists = rules.filter(({ only }) => only.length > 0);
  const barred = (week: string) => rules.some(({ never }) => never.includes(week)) || lists.some(({ only }) => !only.includes(week));
  return { open: lists.length === 0 ? undefined : [...new Set(lists.flatMap(({ only }) => only))].filter((week) => !barred(week)), allows: (week) => (barred(week) ? false : lists.length > 0 ? true : undefined) };
}
