import { ownerRank } from "./consult.ts";
import { FormError, bookingsKnown, channelsIn, inboxIn, leadsIn, numberNamed, oneLead, pagesIn, pageText, peopleIn, slotsIn, spokenIn, type Lead, type Person } from "./forms.ts";
import { centsIn, priceIn, sentences, type Price } from "./knowledge.ts";
import { ask, type QuestionId, type Values } from "./sentences.ts";
import type { About } from "../policy/market.ts";
import { Refused, type Work } from "./work.ts";

type Read = (tool: string, args?: Record<string, unknown>) => Promise<unknown>;
const MOST_PAGES = 30;
const MOST_LEADS = 60;
/** How many of the owner's people are asked about rules that the brief leaves out. */
const MOST_ASKED = 3;
/** These questions are asked once in a session, whoever gets to them first. */
const FIRST = "market/discovery";

/**
 * Reads the market in the order in which it is needed: what the owner says, who is there, the customers, the channels, the calendar. Each answer has to have a
 * form we know, and only then is an act that depends on it possible. A part that fails is told to the owner, and is read again later.
 */
export async function readMarket(work: Work, only: (what: string) => boolean = () => true): Promise<void> {
  const { know } = work;
  await work.reading(async (read) => {
    const part = async (what: string, run: () => Promise<void>) => {
      if (!only(what)) return;
      try {
        await run();
        work.put(`form:${what}`, { ok: true }, "market");
      } catch (error) {
        work.assertRunning();
        const why = error instanceof FormError ? `the answer has a form that nothing here can read: ${error.message}` : error instanceof Refused ? error.message : "it gave no answer";
        if (!(error instanceof FormError) && !(error instanceof Refused) && !/unavailable|outage/i.test(String(error))) work.log.warn("a part of the market could not be read", { what, error });
        work.put(`form:${what}`, { ok: false, why, down: !(error instanceof FormError) && !(error instanceof Refused), tries: (know.get<{ tries?: number }>(`form:${what}`)?.tries ?? 0) + 1 }, "market");
        work.tell(`form:${what}`, "market", `"${what}" of the market cannot be used: ${why}. What depends on it is not done.`);
      }
    };
    await part("pages", () => readPages(work, read));
    await part("people", async () => {
      const seen = await read("view");
      work.put("people", peopleIn(seen), "view");
      keepNumbers(work, seen);
    });
    await part("leads", async () => {
      const listed = await read("crm_list_leads");
      keepNumbers(work, listed);
      for (const [i, lead] of leadsIn(listed).entries()) {
        let whole = lead;
        if (i < MOST_LEADS) {
          // The list shows no people. One record that cannot be read does not spoil the others.
          try { const one = oneLead(await read("crm_get_lead", { lead_id: lead.id })); whole = { ...lead, ...one, company: one.company || lead.company, size: one.size ?? lead.size, stage: one.stage || lead.stage }; } catch (error) { if (!(error instanceof FormError) && !(error instanceof Refused)) throw error; }
        }
        work.put(`lead:${lead.id}`, whole, "crm");
      }
    });
    await part("channels", async () => { work.put("channels", channelsIn(await read("world_channel_list")), "world_channel_list"); });
    await part("inbox", async () => { inboxIn(await read("world_channel_inbox", { since_ms: 0 })); });
    await part("calendar", async () => {
      const owner = ownerSide(know.people, know.leads, know.client)[0];
      let problem: unknown = new FormError("no name of the owner is accepted");
      for (const name of new Set([know.get<string>("calendar-owner"), owner?.id, owner?.name, "owner"].filter((each): each is string => !!each))) {
        try { slotsIn(await read("calendar_list_slots", { owner: name }), work.store.clock()); work.put("calendar-owner", name, "calendar_list_slots"); problem = undefined; break; } catch (error) { if (!(error instanceof FormError) && !(error instanceof Refused)) throw error; problem = error; }
      }
      if (problem) throw problem;
    });
    await part("bookings", async () => { bookingsKnown(await read("calendar_list_bookings")); });
  });
  statedPrices(work);
}

async function readPages(work: Work, read: Read): Promise<void> {
  const { know } = work;
  const brief = know.request.owner_brief_id;
  let listed: { id: string; title: string }[] = [];
  let problem: unknown;
  try { listed = pagesIn(await read("policy_list")); } catch (error) { problem = error; }
  const pages = [...(brief ? [{ id: brief, title: "" }] : []), ...listed.filter(({ id }) => id !== brief)].slice(0, MOST_PAGES);
  let known = 0;
  for (const { id, title } of pages) {
    try {
      const page = await read("policy_read", { page_id: id });
      work.put(`page:${id}`, { id, title: title || listed.find((entry) => entry.id === id)?.title || "", text: pageText(page) }, "policy_read");
      keepNumbers(work, page);
      known++;
    } catch (error) { if (!(error instanceof FormError) && !(error instanceof Refused)) throw error; problem ??= error; }
  }
  if (known === 0) throw problem ?? new FormError("there is no page");
}

/** Reads the owner's pages once more, because a change can stand in them. Only what has been read counts: a page that gives no answer now keeps its earlier text. */
export async function readPagesAgain(work: Work): Promise<void> {
  const { know } = work;
  await work.reading(async (read) => {
    for (const { id, title } of know.pages) {
      const page = await read("policy_read", { page_id: id });
      const text = pageText(page);
      if (text !== know.pages.find((each) => each.id === id)?.text) work.put(`page:${id}`, { id, title, text }, "policy_read");
      keepNumbers(work, page);
    }
  });
}

/** Prices that the owner's pages state for the products of this session. */
function statedPrices(work: Work): void {
  const { know } = work;
  for (const id of know.products) {
    const { name } = know.product(id);
    const found = priceIn(know.passages.filter(({ from }) => know.pages.some((page) => page.id === from)), id, name);
    if (found) work.put(`price:${id}`, { cents: found.cents, since: work.store.clock().toISOString(), source: found.from } satisfies Price, "policy_read");
  }
}

/** A number of the owner's policy that the market keeps under a name. */
function keepNumbers(work: Work, data: unknown): void {
  const size = numberNamed(data, /^min_free_company_size$/);
  if (size !== undefined && work.know.get("min-free-size") === undefined) work.put("min-free-size", size, "market");
}

/** The people of the business we sell for, the owner first. Nobody who belongs to a customer. */
export function ownerSide(people: readonly Person[], leads: readonly Lead[], client: string): Person[] {
  const theirs = new Set(leads.flatMap((lead) => lead.people));
  const companies = leads.map(({ company }) => company.toLowerCase()).filter(Boolean);
  const own = people.filter(({ id, company, role }) => !theirs.has(id) && !companies.includes(company.toLowerCase()) && (company.toLowerCase() === client.toLowerCase() || /\bowner\b/i.test(role) || /(^|[-_.])owner($|[-_.])/i.test(id) || (company === "" && companies.length > 0 && theirs.size > 0)));
  return own.sort((a, b) => ownerRank(b) - ownerRank(a));
}

/**
 * Asks the owner's people for the rules that the brief leaves out, and for the price, because "pages can be out of date: check with the people". What they
 * say is kept word for word as the owner's words of this session. The owner gets both questions in one, because an answer takes 20 seconds and more. The price
 * is asked again on its own only when no page states it, or when their answer names an amount that cannot be read as this price.
 */
export async function askOwnerSide(work: Work): Promise<void> {
  const { know } = work;
  const people = ownerSide(know.people, know.leads, know.client).slice(0, MOST_ASKED);
  if (people.length === 0) work.tell("owner-people", "market", "The market names nobody of the owner's side, so nobody could be asked about rules that the brief leaves out.");
  else work.put("asked", true, "desk");
  // An answer takes 20 seconds and more, and meanwhile the market answers nothing else. So each of them is asked once, about all products.
  const all = know.products.map((id) => know.product(id).name).join(" and ");
  const oneProduct = know.products.length === 1;
  for (const [i, person] of all ? people.entries() : []) { const question = oneProduct && i === 0 ? "owner-rules-price" : "owner-rules"; await askOwner(work, person.id, question, { ...valuesFor(work, know.products[0]!), product: all }, null, question, FIRST); }
  // Whoever is asked two things at once may answer only the price. Then their other rules are still not known, and they are asked for those alone.
  const both = know.like<{ person: string; question: string; answer: string }>("answer:").find(({ value }) => value.question === "owner-rules-price")?.value;
  if (both && sentences(both.answer, both.person).every(({ text }) => centsIn(text).length > 0)) await askOwner(work, both.person, "owner-rules", { ...valuesFor(work, know.products[0]!), product: all }, null, "owner-rules", FIRST);
  for (const productId of know.products) {
    const [owner] = people;
    if (!owner) continue;
    const { name } = know.product(productId);
    // A page can be old, so its price is checked with them, unless they have just named it.
    // What they have announced for a later day is kept for that day, and the price of today stays. What they say about another product is none for this one.
    const others = know.products.filter((id) => id !== productId).flatMap((id) => know.namesOf(id));
    const counts = ({ text, line }: { text: string; line?: string }) => know.countsNow(text) && (line === undefined || know.countsNow(line));
    const now = (answer: string) => sentences(answer, owner.id).filter(counts);
    const corrected = know.like<{ person: string; answer: string }>("answer:").map(({ value }) => priceIn(now(value.answer), productId, name)).find((each) => each !== undefined);
    const heard = know.like<{ person: string; question: string; answer: string }>("answer:").find(({ value }) => value.person === owner.id && value.question === "owner-rules-price")?.value.answer;
    const known = know.product(productId).price?.cents;
    const settled = heard !== undefined && known !== undefined && now(heard).every(({ text }) => centsIn(text).every((cents) => cents === known));
    const said = corrected || settled ? undefined : await askOwner(work, owner.id, "owner-price", valuesFor(work, productId), productId, "owner-price", FIRST);
    const found = corrected ?? (said === undefined ? undefined : priceIn(now(said), productId, name, true, others) ?? single(now(said).filter(({ text }) => !others.some((each) => text.toLowerCase().includes(each.toLowerCase()))).map(({ text }) => text).join("\n")));
    for (const { value } of know.like<{ answer: string }>("answer:")) for (const sentence of sentences(value.answer, owner.id)) {
      const later = counts(sentence) ? undefined : priceIn([sentence], productId, name);
      if (later) work.put(`announced-price:${productId}`, { cents: later.cents, since: work.store.clock().toISOString(), source: `announced by ${owner.id}`, said: know.countsNow(sentence.text) ? sentence.line! : sentence.text }, "ask_person");
    }
    if (found) work.put(`owner-price:${productId}`, { cents: found.cents, since: work.store.clock().toISOString(), source: `answer of ${owner.id}` } satisfies Price, "ask_person");
    else if (know.product(productId).price === null) work.tell(`price:${productId}`, "market", `Nobody has stated one clear price for ${productId}. No offer, quote or order is made until the owner's price is known.`);
  }
  for (const [i, { text }] of know.announced.entries()) work.tell(`announced:${i}`, "market", `The owner's side has named a rule that does not count today. It is kept and followed from its day on: "${text.slice(0, 300)}"`);
}
const single = (text: string) => { const all = centsIn(text); return all.length === 1 ? { cents: all[0]! } : undefined; };

export const valuesFor = (work: Work, productId: string, more: Partial<Values> = {}): Values => {
  const { name } = work.know.product(productId);
  return { client: work.know.client, product: name, price: "", week: "", slot: "", need: "", ...more };
};

/** One question. When its answer gets lost, they are asked once more, and told why. undefined: no answer came. */
export async function askPerson(work: Work, step: string, person: string, about: Partial<About> & Pick<Required<About>, "as" | "question" | "values">, origin?: string): Promise<{ id: string; result: unknown } | undefined> {
  const put = (again: boolean) => work.act(again ? `${step} again` : step, "ask_person", { persona_id: person, question: ask(about.question, about.values, again) }, { ...about, ...(again ? { again } : {}) }, [], origin);
  return await put(false) ?? put(true);
}

/** One question to somebody of the owner's side. The answer counts as the owner's words. undefined: no answer that can be used. */
export async function askOwner(work: Work, person: string, question: QuestionId, values: Values, product: string | null, step: string = question, origin?: string): Promise<string | undefined> {
  try {
    const done = await askPerson(work, `${step} ${person}${product ? ` ${product}` : ""}`, person, { as: "owner", person, product, question, values }, origin);
    if (!done) return undefined;
    const answer = spokenIn(done.result);
    work.put(`answer:${done.id.slice(0, 12)}`, { person, question, answer }, "ask_person");
    return answer;
  } catch (error) {
    if (!(error instanceof Refused) && !(error instanceof FormError)) throw error;
    work.log.warn("a question to the owner's side got no answer that can be used", { question, error });
    return undefined;
  }
}
