const DAY = 86_400_000;
const DAYS_AHEAD = 60;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** Another zone than UTC would need a conversion that nobody has confirmed. */
const OTHER_ZONE = /\b(?:C?ES?T|EDT|[CMP][SD]T|BST|IST|EAT|WAT|JST|[A-Z][a-z]+ time|local time|our time|(?:UTC|GMT)\s?[+-]\s?[1-9]\d?)\b/;

/** A time in the only form the policy gate reads as a booked call. */
export const callText = (start: string): string => {
  const iso = new Date(start).toISOString();
  return `${WEEKDAYS[new Date(start).getUTCDay()]} ${iso.slice(0, 10)}, ${iso.slice(11, 16)} UTC`;
};

/** Why a call cannot be booked at that time, or undefined. quote: the words in which they name it. */
export function whyNotThatTime(start: string, quote: string, now: Date, taken: readonly string[]): string | undefined {
  const at = new Date(start);
  if (Number.isNaN(at.getTime()) || !/Z$/.test(start)) return "start has to be a time in UTC, such as 2027-01-14T15:00:00Z";
  if (at <= now) return "that time is over";
  if (at.getTime() - now.getTime() > DAYS_AHEAD * DAY) return `that is more than ${DAYS_AHEAD} days ahead`;
  if (at.getUTCMinutes() % 15 !== 0 || at.getUTCSeconds() !== 0) return "a call starts on a quarter of an hour";
  if (taken.some((other) => Math.abs(Date.parse(other) - at.getTime()) < 30 * 60_000)) return "another call is booked at that time; ask for a different one";
  if (OTHER_ZONE.test(quote)) return "they name another time zone; ask for the time in UTC";
  const words = quote.toLowerCase();
  const times = [...words.matchAll(/(?<![\d-])(\d{1,2})(?:[:.](\d{2}))?\s?(am|pm|h|o'clock|utc|gmt)?(?![\d-])/g)]
    .filter(([, , minutes, unit]) => minutes !== undefined || unit !== undefined)
    .map(([, hour, minutes = "00", unit]) => ((Number(hour) % (unit === "am" || unit === "pm" ? 12 : 24)) + (unit === "pm" ? 12 : 0)) * 60 + Number(minutes));
  if (/\bnoon\b/.test(words)) times.push(12 * 60);
  if (!times.includes(at.getUTCHours() * 60 + at.getUTCMinutes())) return "the quote does not name that hour; quote the words with the day and the time";
  const iso = at.toISOString().slice(0, 10);
  const next = new Date(now.getTime() + DAY).toISOString().slice(0, 10);
  const weekday = WEEKDAYS[at.getUTCDay()]!.toLowerCase();
  const inMonth = new RegExp(`\\b${at.getUTCDate()}(?:st|nd|rd|th)?\\b(?:\\s+of)?\\s+${MONTHS[at.getUTCMonth()]!.slice(0, 3)}|${MONTHS[at.getUTCMonth()]!.slice(0, 3)}[a-z]*\\.?\\s+${at.getUTCDate()}\\b`);
  const named = WEEKDAYS.map((name) => name.toLowerCase()).find((name) => words.includes(name));
  const far = at.getTime() - now.getTime() > 14 * DAY;
  if (named !== undefined && named !== weekday) return `they named ${named}, and that date is a ${weekday}`;
  if (words.includes(iso) || inMonth.test(words) || (named === weekday && !far) || (/\btomorrow\b/.test(words) && iso === next)) return undefined;
  return "the quote does not name that day; quote the words with the day and the time, or ask for them";
}
