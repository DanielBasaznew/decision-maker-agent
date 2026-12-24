import * as z from "zod";
import type { MEMORY_SCOPES } from "../registry/schema.ts";

export type MemoryScope = (typeof MEMORY_SCOPES)[number];

const text = z.string().trim().min(1).max(2_000);
const day = z.iso.date();
const slug = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, "must be a short lower-case identifier");
const productRef = z.strictObject({ id: slug, version: z.string().regex(/^\d+\.\d+\.\d+$/) });

/**
 * What can be remembered. Each kind belongs to one scope and has a fixed form. There is no kind for a price, rule, capability
 * or permission: those live only in the registries, so memory cannot compete with them.
 */
export const KINDS = {
  /** What a prospect said, word for word. Written only from the stored event. */
  message: { scope: "prospect", value: z.strictObject({ text: z.string().min(1).max(20_000) }) },
  /** A directory's text about a team, word for word. Written only from the stored event. */
  listing: { scope: "prospect", value: z.strictObject({ company: z.string().min(1).max(200), domain: z.string().nullable(), directory: slug, text: z.string().min(1).max(8_000) }) },
  /** The answer to one fact of the discovery strategy, with the words that show it. Its source is the message or listing they stand in. */
  finding: { scope: "prospect", value: z.strictObject({ answer: z.string().min(1).max(20), quote: z.string().min(1).max(400) }) },
  /** important: must reach every agent that reads the profile. */
  fact: { scope: "prospect", value: z.strictObject({ text, important: z.boolean() }) },
  preference: { scope: "prospect", value: z.strictObject({ text }) },
  objection: { scope: "prospect", value: z.strictObject({ text, status: z.enum(["open", "answered"]) }) },
  question: { scope: "prospect", value: z.strictObject({ text, priority: z.enum(["required", "preferred"]), status: z.enum(["open", "answered"]) }) },
  /** What they last said about our offer, in their words. Only code makes an agreement out of it (src/sales/). */
  decision: { scope: "prospect", value: z.strictObject({ answer: z.enum(["accepted", "declined", "interested"]), product: productRef.nullable(), quote: z.string().min(1).max(400) }) },
  /** A promise by either side. product is the version the terms were agreed on. */
  commitment: {
    scope: "operational",
    value: z.strictObject({ by: z.enum(["us", "them"]), text, due: day.nullable(), status: z.enum(["open", "fulfilled", "cancelled"]), product: productRef.nullable() }),
  },
  pilot_specification: { scope: "operational", value: z.strictObject({ product: productRef, scope: text, agreed_on: day, missing: z.array(text) }) },
  risk: { scope: "operational", value: z.strictObject({ text, status: z.enum(["open", "closed"]) }) },
  owner_answer: { scope: "business", value: z.strictObject({ question: text, answer: text }) },
  /** A correction of the owner. withdrawn: they have taken it back. */
  style_note: { scope: "business", value: z.strictObject({ text, withdrawn: z.literal(true).optional() }) },
  /** What the business learned from its own results, and when. */
  learning: { scope: "business", value: z.strictObject({ text, observed_on: day }) },
} as const satisfies Record<string, { scope: MemoryScope; value: z.ZodType }>;

export type Kind = keyof typeof KINDS;
export type ValueOf<K extends Kind> = z.infer<(typeof KINDS)[K]["value"]>;

/** Where an entry comes from. Each one must exist, so a source cannot be invented. */
export const SourceSchema = z.union([
  z.strictObject({ event: z.strictObject({ source: z.string().min(1), eventId: z.string().min(1) }) }),
  z.strictObject({ action: z.string().min(1) }),
  z.strictObject({ entry: z.string().min(1) }),
  z.strictObject({ run: z.string().min(1) }),
]);
export type Source = z.infer<typeof SourceSchema>;

/**
 * What a caller may say about a new entry. The author, scope and prospect are not part of it: they come from the session and
 * the kind, and any extra field is refused.
 */
export const WriteSchema = z.strictObject({
  kind: z.enum(Object.keys(KINDS) as [Kind, ...Kind[]]),
  /** Names the fact, for example "budget". It outlives a request to forget only as a hash. */
  key: slug,
  person: slug.optional(),
  value: z.unknown(),
  source: SourceSchema,
  confidence: z.enum(["confirmed", "inferred"]),
  /** The current entry this one replaces. Needed when the fact already has another value. */
  replaces: z.string().optional(),
  /** Keeps a contradicting answer next to the current one, until a replacement settles it. */
  keepBoth: z.literal(true).optional(),
});
export type MemoryWrite = z.infer<typeof WriteSchema>;

export const ProspectId = slug;

/** Payload of the event that carries a prospect's message. */
export const ReplyPayload = z.object({ prospect: slug, person: slug.nullable(), text: z.string().min(1) });
/** Payload of the event that carries a listing. The prospect was set when it arrived (src/discovery/intake.ts). It has no field "text", so it is never taken for a message. */
export const ListingPayload = z.strictObject({ prospect: slug, directory: slug, record: z.string().min(1).max(200), company: z.string().trim().min(1).max(200), domain: z.string().max(253).nullable(), listing: z.string().trim().min(1).max(8_000) });
/** Payload of a message in the action ledger. */
export const OutgoingPayload = z.object({ person: slug.nullable(), text: z.string().min(1) });

export interface Entry<K extends Kind = Kind> {
  id: string;
  version: number;
  scope: MemoryScope;
  prospect: string | null;
  person: string | null;
  kind: K;
  key: string;
  value: ValueOf<K>;
  source: string;
  sourceAt: string;
  confidence: "confirmed" | "inferred";
  writtenBy: string;
  recordedAt: string;
  status: "active" | "superseded";
  supersededBy: string | null;
}

export interface Turn {
  /** Entry ID of a received message, or action ID of one we sent. */
  id: string;
  direction: "received" | "sent" | "sent, not confirmed";
  person: string | null;
  text: string;
  at: string;
}
