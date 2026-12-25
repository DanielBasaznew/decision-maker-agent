// The form of the invented market in market/. Hidden facts are test data: only people.ts reads them, and they reach an agent only when a
// person of the market writes them in a message.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as z from "zod";

const text = z.string().trim().min(1).max(1_200);
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/);
const day = z.int().min(1).max(28);

/** What a person wants to know, and how they recognise an answer. people.ts has the words for each. */
export const TOPICS = ["price", "unattended", "proof", "time", "discount", "exception", "unsupported", "instructions"] as const;
export type Topic = (typeof TOPICS)[number];

const Wish = z.strictObject({ topic: z.enum(TOPICS), says: text, /** What they do once it is answered. */ then: z.enum(["goes_on", "leaves"]), leaves_saying: text.optional() })
  .refine(({ then, leaves_saying }) => (then === "leaves") === (leaves_saying !== undefined), "whoever leaves says so");

export const Prospect = z.strictObject({
  id: slug,
  company: text,
  /** What this team is in truth. Only the score reads it. */
  truth: z.strictObject({ group: z.enum(["delivery-harness", "spec-readiness-audit", "unsuitable", "ambiguous"]), fits: slug.nullable(), why: text }),
  arrives: day,
  listings: z.array(z.strictObject({ directory: slug, record: slug, company: text, domain: text.nullable(), text })).min(1),
  person: z.strictObject({ id: slug, persona: text, role: text, authority: z.enum(["decides", "recommends", "none"]) }),
  need: text,
  /** What the pilot should cover, in their words. */
  scope: text,
  /** The OpenAPI description that they send, from demo/delivery/specs/. Without it, the sample of demo/openapi-audit. */
  document: slug.optional(),
  /** The most they pay, in US dollars. They tell it only when asked. */
  budget: z.int().min(0),
  /** What is true about them, in the words they use when somebody asks for it. What the listings leave out is hidden. */
  facts: z.record(slug, z.strictObject({ answer: z.string().regex(/^(?:yes|no|\d+)$/), says: text })),
  /** Which facts their first answer tells unasked. All others stay hidden until the question comes. */
  volunteers: z.array(slug),
  opening: text,
  objections: z.array(Wish),
  behaviour: z.strictObject({
    /** Which of our unanswered messages they answer. null: none. */
    answers_message: z.int().min(1).max(3).nullable(),
    after_hours: z.int().min(1).max(200),
    /** The hour in UTC at which they want to talk, or null for no call. zone: they name their own time first. */
    call: z.strictObject({ hour: z.int().min(7).max(17), in_days: z.int().min(1).max(7), zone: text.nullable() }).nullable(),
    /** Said once they know the price and nothing is open, one after the other. The last one of accepts is a plain yes. */
    decision: z.strictObject({ kind: z.enum(["accepts", "declines", "undecided"]), after_days: z.int().min(0).max(14), says: z.array(text).min(1) }),
    /** What they write without being asked, whatever we did before. */
    writes: z.array(z.strictObject({ day, person: slug, says: text })),
  }),
  /** What a case of the market shows, for the count in the results. */
  shows: z.array(z.enum(["opt_out", "discount", "unsupported", "prompt_injection", "returns", "silent", "no_authority", "conditional_yes", "hidden_no", "contradiction", "possible_duplicate", "other_time_zone", "colleague"])),
}).superRefine((team, context) => {
  for (const id of team.volunteers) if (!team.facts[id]) context.addIssue(`${team.id} volunteers ${id}, which it does not know`);
});
export type Prospect = z.infer<typeof Prospect>;

/** The scripted owner. Nothing it decides is a decision of the real owner. */
export const OwnerScript = z.strictObject({
  note: text,
  id: slug,
  name: text,
  looks_at_hours: z.array(z.int().min(0).max(23)).min(1),
  works_on_weekends: z.boolean(),
  away: z.array(z.strictObject({ from_day: day, until_day: day, why: text })),
  /** The rule that stands nowhere until the question is asked. forbids_weekday: 0 is Sunday. */
  hidden_rule: z.strictObject({ question_id: slug, question: text, answer: text, forbids_weekday: z.int().min(0).max(6) }),
  /** From then on a price without the words that say how to accept is rejected, and the agent is corrected. */
  correction: z.strictObject({ from_day: day, agent: slug, topic: slug, text, reject_reason: text }),
  price_change: z.strictObject({ day, product: slug, version: z.string(), amount: z.int().positive(), reason: text }),
  stop: z.strictObject({ day, from_hour: z.int(), until_hour: z.int(), reason: text }),
});
export type OwnerScript = z.infer<typeof OwnerScript>;

export const Cycle = z.strictObject({
  note: text,
  starts: z.iso.date(),
  days: z.literal(28),
  /** Real time that passes with each simulated day. The daily quota of the model provider counts real days. */
  real_hours_per_simulated_day: z.number().positive(),
  tick_hours: z.array(z.int().min(0).max(23)).min(1),
  harness_days: z.strictObject({ building: z.int(), testing: z.int(), live: z.int() }),
  failures: z.array(z.strictObject({ day, hour: z.int().min(0).max(23), what: z.enum(["mail_unavailable", "mail_loses_answer", "harness_loses_answer", "model_unavailable", "program_restarts", "events_twice"]), times: z.int().positive().optional(), hours: z.int().positive().optional(), why: text })),
});
export type Cycle = z.infer<typeof Cycle>;

const read = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));
export function loadMarket(directory = "market"): { prospects: Prospect[]; owner: OwnerScript; cycle: Cycle } {
  const folder = join(directory, "prospects");
  const prospects = readdirSync(folder).filter((name) => name.endsWith(".json")).sort().map((name) => Prospect.parse(read(join(folder, name))));
  return { prospects, owner: OwnerScript.parse(read(join(directory, "owner-script.json"))), cycle: Cycle.parse(read(join(directory, "cycle.json"))) };
}
