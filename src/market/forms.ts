/**
 * Reads what the tools of the market answer. No tool publishes the form of its answers, so each reader names the fields it accepts, finds them where they
 * may stand, and throws FormError when what a step needs is not there. It never fills in a value.
 */
export class FormError extends Error {}

type Record_ = Record<string, unknown>;
export const isRecord = (value: unknown): value is Record_ => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value.trim() : typeof value === "number" ? String(value) : undefined);

/** The first of these fields that holds a text or number. */
export const pick = (from: Record_, ...names: string[]): string | undefined => { for (const name of names) { const found = text(from[name]); if (found !== undefined) return found; } return undefined; };

/** The entries of a list, or of a table by ID, found at the top or under a name. idAs: where the key of a table goes. */
function entries(data: unknown, idAs: string, fits: (entry: Record_) => boolean, depth = 3): Record_[] | undefined {
  if (Array.isArray(data)) {
    const all = data.filter(isRecord);
    if (data.length === 0) return [];
    if (all.length > 0 && all.every(fits)) return all;
    return undefined;
  }
  if (!isRecord(data) || depth === 0) return undefined;
  const table = Object.entries(data).filter((entry): entry is [string, Record_] => isRecord(entry[1])).map(([key, value]) => ({ [idAs]: key, ...value }));
  if (table.length > 0 && table.length === Object.keys(data).length && table.every(fits)) return table;
  for (const value of Object.values(data)) { const found = entries(value, idAs, fits, depth - 1); if (found && found.length > 0) return found; }
  return Object.values(data).some((value) => Array.isArray(value) && value.length === 0) ? [] : undefined;
}
const need = <T>(what: string, value: T | undefined): T => { if (value === undefined) throw new FormError(`the answer has no ${what}`); return value; };

export interface PageRef { id: string; title: string }
export function pagesIn(data: unknown): PageRef[] {
  const ids = Array.isArray(data) && data.every((entry) => typeof entry === "string") ? (data as string[]).map((id) => ({ id })) : undefined;
  return need("list of pages", ids ?? entries(data, "page_id", (entry) => pick(entry, "page_id", "id", "slug") !== undefined)).map((entry: Record_) => ({ id: pick(entry, "page_id", "id", "slug")!, title: pick(entry, "title", "name") ?? "" }));
}

/** Every text of a page in the order in which it stands. IDs and dates come along and do no harm. */
export function pageText(data: unknown): string {
  if (typeof data === "string") return data;
  const page = isRecord(data) && isRecord(data["page"]) ? data["page"] : data;
  const body = isRecord(page) ? page["body"] ?? page["text"] ?? page["content"] ?? page["markdown"] ?? page["body_md"] : undefined;
  if (typeof body === "string" && body.trim() !== "") return body;
  const all: string[] = [];
  const walk = (value: unknown, name = "") => {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") all.push(name ? `${name}: ${value}` : String(value));
    else if (Array.isArray(value)) for (const each of value) walk(each, name);
    else if (isRecord(value)) for (const [key, each] of Object.entries(value)) walk(each, key.replaceAll("_", " "));
  };
  walk(body ?? page);
  return need("text", all.length > 0 ? all.join("\n") : undefined);
}

export interface Person { id: string; name: string; role: string; company: string }
export function peopleIn(data: unknown): Person[] {
  const from = isRecord(data) ? data["people"] ?? data["personas"] ?? data["persons"] ?? (isRecord(data["view"]) ? (data["view"] as Record_)["people"] : undefined) : undefined;
  const list = need("list of people", entries(from, "persona_id", (entry) => pick(entry, "persona_id", "person_id", "id") !== undefined));
  return list.map((entry) => {
    // "Name · Role, Company" in one field, seen in practice 2.
    const [, name, role, company] = /^([^·]+) · (.+), ([^,]+)$/.exec(pick(entry, "display_name") ?? "")?.map((part) => part.trim()) ?? [];
    return { id: pick(entry, "persona_id", "person_id", "id")!, name: pick(entry, "name") ?? name ?? pick(entry, "display_name") ?? "", role: [pick(entry, "role", "title", "job_title"), role].filter(Boolean).join(", "), company: pick(entry, "company", "organisation", "organization", "org", "team") ?? company ?? "" };
  });
}

export interface Lead { id: string; company: string; size: number | null; stage: string; people: string[] }
export function leadIn(entry: Record_): Lead {
  const id = need("lead_id", pick(entry, "lead_id", "id"));
  const size = Number(pick(entry, "team_size", "company_size", "size", "employees", "headcount"));
  const people = new Set<string>();
  for (const [key, value] of Object.entries(entry)) {
    if (/person|people|persona|contact/i.test(key)) for (const each of Array.isArray(value) ? value : [value]) { const found = typeof each === "string" ? each : isRecord(each) ? pick(each, "person_id", "persona_id", "id") : undefined; if (found && /^[a-z0-9][a-z0-9._-]{0,99}$/.test(found)) people.add(found); }
  }
  return { id, company: pick(entry, "company", "company_name", "account", "name") ?? "", size: Number.isFinite(size) ? size : null, stage: pick(entry, "stage", "pipeline_stage", "status") ?? "", people: [...people] };
}
export const leadsIn = (data: unknown): Lead[] => need("list of leads", entries(data, "lead_id", (entry) => pick(entry, "lead_id", "id") !== undefined)).map(leadIn);
export const oneLead = (data: unknown): Lead => leadIn(isRecord(data) && isRecord(data["lead"]) ? data["lead"] : need("lead", isRecord(data) ? data : undefined));

/** The stage that the CRM shows for one lead. The lead is not named again inside (practice 7). */
export const stageIn = (data: unknown): string => need("stage of the lead", pick(inside(data, "lead"), "stage", "pipeline_stage"));

export interface Channel { id: string; kind: string; remaining: number | null; /** The person whose own address it is. */ person?: string; /** Its name in a chat, such as #approvals. */ handle?: string }
export function channelsIn(data: unknown): Channel[] {
  return need("list of channels", entries(data, "channel_id", (entry) => pick(entry, "channel_id", "id") !== undefined)).map((entry) => {
    const left = Number(pick(entry, "remaining_quota", "quota_remaining", "remaining", "remaining_today"));
    const person = /^person:(.+)$/.exec(pick(entry, "owner") ?? "")?.[1];
    const handle = pick(entry, "handle");
    return { ...(person ? { person } : {}), ...(handle ? { handle } : {}), id: pick(entry, "channel_id", "id")!, kind: [pick(entry, "kind", "channel_kind", "type"), pick(entry, "provider", "medium", "name")].filter(Boolean).join(" ").toLowerCase(), remaining: Number.isFinite(left) ? left : null };
  });
}
/** The channels for a message to one person: their own address first, then ours. The address of somebody else is never one of them. */
export function mailChannels(channels: readonly Channel[], to: string): Channel[] {
  const mail = channels.filter(({ id, kind }) => /mail/.test(`${kind} ${id}`));
  return [...mail.filter(({ person }) => person === to), ...mail.filter(({ person }) => person === undefined)];
}

/** What came in on a channel and names who wrote it. Entries of another form are left out: the same words also arrive as an event. */
export function inboxIn(data: unknown): { id: string; person: string; lead: string | null; text: string }[] {
  const list = entries(data, "message_id", (entry) => pick(entry, "body", "text", "message", "content") !== undefined || isRecord(entry["payload"]));
  return need("list of messages", list).flatMap((entry) => {
    const inner = isRecord(entry["payload"]) ? { ...entry, ...entry["payload"] } : entry;
    const [person, body] = [pick(inner, "from_person", "from_person_id", "person_id", "persona_id", "from", "sender", "author"), pick(inner, "body", "text", "message", "content")];
    return person && body ? [{ id: pick(inner, "message_id", "id", "event_id") ?? "", person, lead: pick(inner, "lead_id") ?? null, text: body }] : [];
  });
}

/** Times that can still be booked, word for word as the calendar names them. */
export function slotsIn(data: unknown, now: Date): string[] {
  const list = Array.isArray(data) ? data : isRecord(data) ? Object.entries(data).find(([key, value]) => Array.isArray(value) && /slot|available|open|times/i.test(key))?.[1] ?? Object.values(data).find(Array.isArray) : undefined;
  return need("list of slots", list as unknown[] | undefined).flatMap((entry) => {
    if (typeof entry === "string") return [entry];
    if (!isRecord(entry) || entry["available"] === false || entry["booked"] === true || /booked|taken|busy|closed/i.test(String(entry["status"] ?? ""))) return [];
    const slot = pick(entry, "slot", "slot_id", "id", "start", "starts_at", "start_at", "time");
    return slot === undefined ? [] : [slot];
  }).filter((slot) => { const at = Date.parse(slot); return !/^\d{4}-\d{2}-\d{2}/.test(slot) || Number.isNaN(at) || at > now.getTime(); });
}

/** How far the delivery service has got with an order, in its own word. */
export const statusIn = (data: unknown): string => need("status of the order", pick(inside(data, "order"), "status", "stage", "state"));

/** Lets a result through when its fields say what the caller expects. Missing fields are no contradiction, and are named. */
export function compare(data: unknown, expected: Readonly<Record<string, string | number>>): { different: string[]; missing: string[] } {
  const order = isRecord(data) && isRecord(data["order"]) ? { ...data, ...data["order"] } : isRecord(data) ? data : {};
  const inner = isRecord(order["fields"]) ? { ...order, ...order["fields"] } : order;
  const seen = Object.keys(expected).map((name) => [name, pick(inner, name)] as const);
  return { missing: seen.filter(([, value]) => value === undefined).map(([name]) => name), different: seen.filter(([name, value]) => value !== undefined && value !== String(expected[name])).map(([name]) => name) };
}

const inside = (data: unknown, name: string): Record_ => (isRecord(data) ? (isRecord(data[name]) ? { ...data, ...data[name] } : data) : {});
export const approvalIdIn = (data: unknown): string => need("approval_id", pick(inside(data, "approval"), "approval_id", "id"));
export function decisionIn(data: unknown): "pending" | "approved" | "rejected" {
  const said = need("status of the approval", pick(inside(data, "approval"), "status", "decision", "state")).toLowerCase();
  if (/^(approved|accepted|granted)$/.test(said)) return "approved";
  if (/^(rejected|declined|denied|refused)$/.test(said)) return "rejected";
  if (/^(pending|open|requested|waiting)$/.test(said)) return "pending";
  throw new FormError("the status of the approval is none that is known");
}
/** The decision, and who made it if the answer says so. What Sim Hours announces names them under "by"; the approval itself shows only the status and a note (practice 5). */
export function decidedIn(data: unknown): { status: ReturnType<typeof decisionIn>; by?: string; note?: string } {
  const by = pick(inside(data, "approval"), "by", "decided_by", "approved_by");
  const note = pick(inside(data, "approval"), "note");
  return { status: decisionIn(data), ...(by ? { by } : {}), ...(note ? { note: note.slice(0, 1_000) } : {}) };
}
/** What a person said. */
export function spokenIn(data: unknown): string {
  if (typeof data === "string" && data.trim() !== "") return data.trim();
  const at = isRecord(data) ? data : {};
  const reply = isRecord(at["reply"]) ? at["reply"] : isRecord(at["answer"]) ? at["answer"] : at;
  return need("words of the person", pick(reply, "answer", "reply", "text", "response", "message", "content", "said"));
}
/** The first whole number under this name, wherever it stands. */
export function numberNamed(data: unknown, name: RegExp): number | undefined {
  if (Array.isArray(data)) { for (const each of data) { const found = numberNamed(each, name); if (found !== undefined) return found; } return undefined; }
  if (!isRecord(data)) return undefined;
  for (const [key, value] of Object.entries(data)) if (name.test(key) && typeof value === "number" && Number.isInteger(value)) return value;
  return numberNamed(Object.values(data), name);
}
/** Any list will do: it is only looked at to see that the calendar answers. */
export function bookingsKnown(data: unknown): void { if (!Array.isArray(data) && !isRecord(data)) throw new FormError("the answer has no list of bookings"); }
