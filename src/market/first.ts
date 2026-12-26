import { NotAuthorizedError } from "../errors.ts";
import type { Knowledge, Passage } from "./knowledge.ts";
import { outcomeOf, tell } from "./serve.ts";
import { Refused, type Work } from "./work.ts";

/** What became of a first message or a reminder. */
export const FIRST_DONE = "first:";

/** Somebody there whom we may write to: whoever the CRM names, or else somebody of that company. */
export function personOf(know: Knowledge, lead: string): string | undefined {
  const record = know.leads.find(({ id }) => id === lead);
  return record?.people.find((id) => !know.isOptedOut(lead, id)) ?? (record?.company ? know.people.find(({ company }) => company.toLowerCase() === record.company.toLowerCase())?.id : undefined);
}
/** Why nobody writes to them first any more. undefined: a message is still wanted. */
export function notWanted(know: Knowledge, lead: string): string | undefined {
  const person = personOf(know, lead);
  const rule = know.approvalBeforeContact(lead)[0];
  if (rule) return `the owner wants to approve a first message to a company of this size: "${rule.text.slice(0, 200)}"`;
  return !person || know.mails.some((mail) => mail.lead === lead) || outcomeOf(know, lead) || know.isOptedOut(lead, person) ? "no message is wanted any more, or nobody is known there" : undefined;
}
/** The sentence about the product that is used when nobody chooses one. */
export const usualQuote = (know: Knowledge): Passage | undefined => know.passages.find((passage) => know.pages.some(({ id }) => id === passage.from) && know.mayBeQuoted(passage) && passage.text.toLowerCase().includes(know.product(know.products[0]!).name.toLowerCase()) && /\s/.test(passage.text) && passage.text.length > 40);

/** Sends the first message (n = 0) or a reminder. Returns what happened. */
export async function firstMessage(work: Work, lead: string, n: number, quote: Passage | undefined): Promise<string> {
  const { know } = work;
  const stop = notWanted(know, lead);
  // A run that starts again after its send may still have to tell the CRM.
  if (stop && !work.store.actions.get(work.idOf(lead, "message"))) return stop;
  const person = personOf(know, lead)!;
  const product = know.products[0]!;
  try {
    const parts = n === 0 ? [{ say: "hello" }, { say: "from-client" }, { say: "about" }, ...(quote ? [{ quote: quote.text, from: quote.from }] : []), { say: "interest" }, { say: "goodbye" }] : [{ say: "follow-up" }, { say: "about" }, { say: "interest" }, { say: "goodbye" }];
    const sent = await tell(work, "message", { lead, person, product, as: "first", mail: null, subject: `${know.product(product).name} for your team`, parts, evidence: quote ? [quote.id] : [] });
    if (sent && n === 0) await work.act("stage contacted", "crm_upsert_lead", { lead_id: lead, stage: "contacted", reason: "First message sent. No answer yet." }, { as: "record", lead });
  } catch (error) {
    if (!(error instanceof Refused) && !(error instanceof NotAuthorizedError)) throw error;
    return `nothing was sent: ${error.message}`.slice(0, 300);
  }
  return n === 0 ? "first message sent" : "reminder sent";
}
