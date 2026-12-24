import type { Registry } from "../registry/load.ts";
import { OwnerProof } from "../owner/boundary.ts";
import type { ActionRow } from "../store/actions.ts";
import { approvalKey } from "../store/approvals.ts";
import type { Store } from "../store/store.ts";
import { canonicalJson, errorMessage, fingerprint } from "../util.ts";
import { KINDS, ListingPayload, OutgoingPayload, ProspectId, ReplyPayload, WriteSchema, type Entry, type Kind, type MemoryScope, type MemoryWrite, type Source, type Turn } from "./schema.ts";

export class MemoryError extends Error {}
/** The fact has another value now. The caller must replace that entry by name, or keep both. */
export class MemoryConflictError extends MemoryError {}
/** The content was forgotten on request. A replayed event or an old summary cannot bring it back. */
export class ForgottenError extends MemoryError {}

export interface Tombstone {
  entry_id: string | null;
  prospect_id: string;
  person_id: string | null;
  forgotten_at: string;
  requested_by: string;
  request_ref: string;
}

export interface OptOut {
  /** null: the whole team. */
  person: string | null;
  source: string;
  at: string;
}

export interface Agreement {
  specification: Entry<"pilot_specification">;
  /** The message in which they agreed. */
  event: { source: string; eventId: string };
  message: string;
  /** When that message arrived, in business time. */
  acceptedAt: string;
}

export interface ForgetResult {
  forgotten: number;
  /** Open promises that went with it. The owner should know, because nothing will remind us of them. */
  openCommitments: number;
  /** False while another connection still reads old pages, or when a surrounding transaction is not committed yet. The file is then cleaned later. */
  fileCleaned: boolean;
}

interface Row {
  entry_id: string; fact_id: string; version: number; scope: MemoryScope; prospect_id: string | null; person_id: string | null; kind: Kind; fact_key: string;
  value_json: string; source_type: string; source_ref: string; source_at: string; confidence: "confirmed" | "inferred"; written_by: string; recorded_at: string;
  status: "active" | "superseded"; superseded_by: string | null;
}

interface CheckedSource {
  type: string; ref: string; at: string;
  /** Whose message it is, if it is one. */
  person: string | null;
  /** The fact ID of that message. Once it is forgotten, nothing new may be learned from its event. */
  message: string[];
}

/**
 * The memory of the business: one SQLite table, with what happened to each entry. It knows nothing about permissions. Agents
 * never get this object; they get an AgentSession, which checks the agent's record first.
 */
export class Memory {
  readonly registry: Registry;
  readonly store: Store;
  /** Called after each change is committed, for example to refresh the memory files. */
  onChange: () => void = () => {};

  constructor(store: Store, registry: Registry) {
    this.store = store;
    this.registry = registry;
  }

  /**
   * Stores an entry. The same write again returns the first result, so repeated work is harmless. A different value for a
   * known fact needs `replaces` or `keepBoth`, so nothing is overwritten by accident.
   */
  write(input: MemoryWrite, author: { by: string; prospect: string | null }): Entry {
    const parsed = WriteSchema.safeParse(input);
    if (!parsed.success) throw new MemoryError(`memory entry refused: ${parsed.error.issues.map((issue) => `${issue.path.join(".") || "entry"}: ${issue.message}`).join("; ")}`);
    if (isOriginal(parsed.data.kind)) throw new MemoryError(`a ${parsed.data.kind} is recorded from its event, not written by an author`);
    return this.#insert(parsed.data, author);
  }

  /** Keeps a prospect's message word for word. The text comes from the stored event, so no agent can put words in their mouth. */
  recordReply(source: string, eventId: string): Entry {
    const reply = ReplyPayload.safeParse(this.#event(source, eventId).payload);
    if (!reply.success) throw new MemoryError(`event ${source}/${eventId} is not a message from a prospect`);
    const { prospect, person, text } = reply.data;
    return this.#insert({ kind: "message", key: messageKey(source, eventId), ...(person ? { person } : {}), value: { text }, source: { event: { source, eventId } }, confidence: "confirmed" }, { by: "runtime", prospect });
  }

  /** Keeps a directory's text about a team word for word, as recordReply does with a message. */
  recordListing(source: string, eventId: string): Entry {
    const listing = ListingPayload.safeParse(this.#event(source, eventId).payload);
    if (!listing.success) throw new MemoryError(`event ${source}/${eventId} is not a listing`);
    const { prospect, directory, company, domain, listing: text } = listing.data;
    return this.#insert({ kind: "listing", key: messageKey(source, eventId), value: { company, domain, directory, text }, source: { event: { source, eventId } }, confidence: "inferred" }, { by: "runtime", prospect });
  }

  #insert(input: MemoryWrite, { by, prospect }: { by: string; prospect: string | null }): Entry {
    const { scope } = KINDS[input.kind];
    const owned = scope === "business" ? null : prospect;
    if (scope === "business" && input.person) throw new MemoryError("business memory is about the business, not about a person");
    if (owned === null && (scope === "prospect" || input.person)) throw new MemoryError(`${input.kind} needs a prospect`);
    if (owned !== null && !ProspectId.safeParse(owned).success) throw new MemoryError(`${owned} is not a prospect ID`);
    const value = KINDS[input.kind].value.safeParse(input.value);
    if (!value.success) throw new MemoryError(`${input.kind} refused: ${value.error.issues.map((issue) => `${issue.path.join(".") || "value"}: ${issue.message}`).join("; ")}`);
    const json = canonicalJson(value.data);
    const person = input.person ?? null;
    const factId = factIdOf(scope, owned, person, input.kind, input.key);

    const entry = this.store.db.tx(() => {
      const source = this.#checkSource(input, owned, scope);
      const versions = this.#rows("fact_id = ?", factId);
      const same = versions.find((row) => row.value_json === json && row.source_type === source.type && row.source_ref === source.ref);
      const active = versions.filter((row) => row.status === "active");
      // A repeat names an entry that is no longer current. One that names the current entry really goes back to an older value.
      if (same && (same.status === "active" || !active.some((row) => row.entry_id === input.replaces))) return toEntry(same);
      this.#refuseForgotten([factId, ...source.message], owned, [person, source.person], source.at);
      this.#checkContent(input.kind, value.data, json, scope);
      if (active.length > 0 && !input.keepBoth) {
        if (!input.replaces) throw new MemoryConflictError(`${input.kind} "${input.key}" already has another value in ${active.map((row) => row.entry_id).join(", ")}; replace it or keep both`);
        if (!active.some((row) => row.entry_id === input.replaces)) throw new MemoryConflictError(`${input.replaces} is no longer the current ${input.kind} "${input.key}"; read it again`);
      } else if (input.replaces && active.length === 0) throw new MemoryConflictError(`${input.replaces} is not a current ${input.kind} "${input.key}"`);
      const version = (versions.at(-1)?.version ?? 0) + 1;
      const id = `mem_${fingerprint([factId, version]).slice(0, 12)}`;
      if (input.replaces) this.store.db.run("UPDATE memory_entries SET status = 'superseded', superseded_by = ? WHERE fact_id = ? AND status = 'active'", id, factId);
      this.store.db.run(
        `INSERT INTO memory_entries (entry_id, fact_id, version, scope, prospect_id, person_id, kind, fact_key, value_json, source_type, source_ref, source_at, confidence, written_by, recorded_at, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
        id, factId, version, scope, owned, person, input.kind, input.key, json, source.type, source.ref, source.at, input.confidence, by, this.#now());
      return toEntry(this.#rows("entry_id = ?", id)[0]!);
    });
    this.#changed();
    return entry;
  }

  entry(id: string): Entry | undefined {
    const row = this.#rows("entry_id = ?", id)[0];
    return row && toEntry(row);
  }

  /** Entries in the order they were recorded. prospect: undefined for all, null for entries about no prospect. */
  entries(filter: { scope?: MemoryScope; prospect?: string | null; kinds?: readonly Kind[]; includeReplaced?: boolean } = {}): Entry[] {
    const where = ["1 = 1"];
    const params: (string | null)[] = [];
    if (filter.scope) { where.push("scope = ?"); params.push(filter.scope); }
    if (filter.prospect !== undefined) { where.push("prospect_id IS ?"); params.push(filter.prospect); }
    if (filter.kinds) { where.push("kind IN (SELECT value FROM json_each(?))"); params.push(JSON.stringify(filter.kinds)); }
    if (!filter.includeReplaced) where.push("status = 'active'");
    return this.#rows(where.join(" AND "), ...params).map(toEntry);
  }

  /** The conversation, oldest first, and at the same moment their message before our answer. What we sent is read from the action ledger, which is the only record of it. */
  thread(prospect: string): Turn[] {
    const received = this.entries({ scope: "prospect", prospect, kinds: ["message"] })
      .map((entry): Turn => ({ id: entry.id, direction: "received", person: entry.person, text: (entry as Entry<"message">).value.text, at: entry.sourceAt }));
    const sent = this.actions("message", prospect).flatMap((action): Turn[] => {
      if (!["succeeded", "uncertain", "needs_owner"].includes(action.state)) return [];
      const payload = OutgoingPayload.safeParse(JSON.parse(action.payload_json));
      if (!payload.success) throw new MemoryError(`message ${action.action_id} has no readable text`);
      if (this.#isForgotten(prospect, payload.data.person, action.created_at)) return [];
      return [{ id: action.action_id, direction: action.state === "succeeded" ? "sent" : "sent, not confirmed", person: payload.data.person, text: payload.data.text, at: action.last_dispatched_at! }];
    });
    return [...received, ...sent].sort((a, b) => a.at.localeCompare(b.at) || a.direction.localeCompare(b.direction) || a.id.localeCompare(b.id));
  }

  /** What we did or tried to do, from the action ledger. */
  actions(kind: ActionRow["kind"], prospect?: string): ActionRow[] {
    return this.store.db.all<ActionRow>("SELECT * FROM action_ledger WHERE kind = ? AND (? IS NULL OR scope = ?) ORDER BY created_at, action_id", kind, prospect ?? null, prospect ?? null);
  }

  /** Everybody we know of, including those we only wrote to or were asked to forget. */
  prospects(): string[] {
    return this.store.db.all<{ id: string }>(
      `SELECT prospect_id AS id FROM memory_entries WHERE prospect_id IS NOT NULL UNION SELECT prospect_id FROM prospect_controls UNION SELECT prospect_id FROM memory_tombstones UNION SELECT prospect_id FROM pipeline
       UNION SELECT scope FROM action_ledger WHERE kind IN ('message', 'pilot_order') ORDER BY id`).map((row) => row.id).filter((id) => ProspectId.safeParse(id).success);
  }

  /**
   * The customer's agreement to a pilot: the one confirmed specification for the product, taken from a message of theirs.
   * undefined when there is none, or when several are current and nobody can say which was agreed.
   */
  agreement(prospect: string, product: string): Agreement | undefined {
    const [specification, ...others] = (this.entries({ prospect, kinds: ["pilot_specification"] }) as Entry<"pilot_specification">[]).filter(({ value }) => value.product.id === product);
    if (!specification || others.length > 0 || specification.confidence !== "confirmed") return undefined;
    const event = this.store.db.get<{ source: string; event_id: string; payload_json: string; received_at: string }>("SELECT source, event_id, payload_json, received_at FROM inbound_events WHERE 'event ' || source || '/' || event_id = ?", specification.source);
    const reply = event && ReplyPayload.safeParse(JSON.parse(event.payload_json));
    if (!reply?.success || reply.data.prospect !== prospect) return undefined;
    return { specification, event: { source: event!.source, eventId: event!.event_id }, message: reply.data.text, acceptedAt: event!.received_at };
  }

  /** What the team has written after that event, oldest first, also when no agent has read it yet. */
  messagesSince(prospect: string, { source, eventId }: { source: string; eventId: string }): string[] {
    return this.store.db.all<{ text: string }>("SELECT payload_json ->> '$.text' AS text FROM inbound_events WHERE json_valid(payload_json) AND payload_json ->> '$.prospect' = ? AND payload_json ->> '$.text' IS NOT NULL AND id > (SELECT id FROM inbound_events WHERE source = ? AND event_id = ?) ORDER BY id", prospect, source, eventId).map(({ text }) => text);
  }

  // ---- Opt-out ---------------------------------------------------------------------------------

  optOut(prospect: string, person: string | null, source: string, by: string): void {
    this.#control(prospect, person, true, source, by);
  }

  /** Only the owner can lift an opt-out (RULE-01). Whom it concerns comes from their command. */
  liftOptOut(proof: OwnerProof): void {
    const { prospect, person } = OwnerProof.read(proof, "lift_opt_out");
    this.#control(prospect, person, false, `command/${proof.commandId}`, proof.owner);
  }

  /** Current opt-outs of a team and its people. */
  optOuts(prospect: string): OptOut[] {
    return this.store.db.all<{ person_id: string | null; opted_out: number; source_ref: string; recorded_at: string }>(
      "SELECT * FROM prospect_controls WHERE id IN (SELECT MAX(id) FROM prospect_controls WHERE prospect_id = ? GROUP BY person_id) ORDER BY person_id", prospect)
      .filter((row) => row.opted_out === 1).map((row) => ({ person: row.person_id, source: row.source_ref, at: row.recorded_at }));
  }

  /** True when what this person asked for at that time has been dealt with: an opt-out was recorded since, or the owner said that there is none. */
  optOutSettled(prospect: string, person: string | null, since: string): boolean {
    return this.store.db.get("SELECT 1 AS n FROM prospect_controls WHERE prospect_id = ? AND (person_id IS NULL OR person_id IS ?) AND recorded_at >= ? LIMIT 1", prospect, person, since) !== undefined;
  }

  #control(prospect: string, person: string | null, optedOut: boolean, source: string, by: string): void {
    if (![prospect, person ?? "x"].every((id) => ProspectId.safeParse(id).success)) throw new MemoryError("an opt-out needs a valid prospect or person ID");
    // The owner's word that there is no opt-out is kept also when none was recorded: it settles a request that only looks like one.
    if (optedOut && this.optOuts(prospect).some((entry) => entry.person === person)) return;
    this.store.db.run("INSERT INTO prospect_controls (prospect_id, person_id, opted_out, source_ref, recorded_by, recorded_at) VALUES (?, ?, ?, ?, ?, ?)",
      prospect, person, optedOut ? 1 : 0, source, by, this.#now());
    this.#changed();
  }

  // ---- Forgetting ------------------------------------------------------------------------------

  /**
   * Deletes entries for good: every version of them, everything learned from them, and the message they came from. A tombstone keeps only that an entry
   * existed, when it was forgotten and who asked. Opt-outs stay, so forgetting never makes a person contactable again.
   */
  forget(request: { prospect: string; person?: string; entries?: readonly string[] }, by: string, requestRef: string): ForgetResult {
    const { prospect, person, entries } = request;
    const result = this.store.db.tx(() => {
      const all = this.#rows("prospect_id = ?", prospect);
      const chosen = new Set<string>();
      if (entries) {
        for (const id of entries) {
          const row = all.find((candidate) => candidate.entry_id === id);
          if (!row) throw new MemoryError(`${id} is not an entry of ${prospect}`);
          for (const version of all) if (version.fact_id === row.fact_id) chosen.add(version.entry_id);
        }
      } else for (const row of all) if (person === undefined || row.person_id === person) chosen.add(row.entry_id);
      // An event from this person counts as their message, also when nobody recorded it as one.
      const heard = entries || person === undefined ? [] : this.store.db.all<{ ref: string }>(
        `SELECT source || '/' || event_id AS ref FROM inbound_events
         WHERE CASE WHEN json_valid(payload_json) THEN payload_json ->> '$.prospect' = ? AND payload_json ->> '$.person' = ? END`, prospect, person).map((row) => row.ref);
      // Downwards: what was learned from a forgotten message, listing or entry, with every version of it, repeats that content.
      for (let size = -1; size !== chosen.size;) {
        size = chosen.size;
        const messages = new Set([...heard, ...all.filter((row) => isOriginal(row.kind) && chosen.has(row.entry_id)).map((row) => row.source_ref)]);
        for (const row of all) {
          if (!(row.source_type === "entry" ? chosen.has(row.source_ref) : row.source_type === "event" && messages.has(row.source_ref))) continue;
          for (const version of all) if (version.fact_id === row.fact_id) chosen.add(version.entry_id);
        }
      }
      // Upwards: the message or listing that a forgotten fact came from states it word for word. Other facts from that message stay.
      const origins = new Set(all.filter((row) => row.source_type === "event" && chosen.has(row.entry_id)).map((row) => row.source_ref));
      for (const row of all) if (isOriginal(row.kind) && origins.has(row.source_ref)) chosen.add(row.entry_id);
      const now = this.#now();
      const mark = (entryId: string | null, factId: string | null, personId: string | null) => this.store.db.run(
        "INSERT INTO memory_tombstones (entry_id, fact_id, prospect_id, person_id, forgotten_at, requested_by, request_ref) VALUES (?, ?, ?, ?, ?, ?, ?)", entryId, factId, prospect, personId, now, by, requestRef);
      if (!entries) mark(null, null, person ?? null);
      // What a run has read or concluded about this prospect may repeat the content too.
      this.store.agentRuns.forget(prospect);
      this.store.pipeline.forget(prospect);
      this.store.deliveries.forget(prospect);
      this.store.reviews.forget(prospect);
      this.store.schedule.forget();
      for (const { approval_id } of this.store.approvals.forget(prospect)) this.store.queue.resume(approvalKey(approval_id));
      let openCommitments = 0;
      for (const row of all) {
        if (!chosen.has(row.entry_id)) continue;
        if (row.kind === "commitment" && row.status === "active" && JSON.parse(row.value_json).status === "open") openCommitments++;
        mark(row.entry_id, row.fact_id, row.person_id);
        this.store.db.run("DELETE FROM memory_entries WHERE entry_id = ?", row.entry_id);
      }
      return { forgotten: chosen.size, openCommitments };
    });
    let fileCleaned = false;
    this.store.db.afterCommit(() => { fileCleaned = this.store.db.truncateLog(); });
    this.#changed();
    return { ...result, fileCleaned };
  }

  tombstones(prospect: string): Tombstone[] {
    return this.store.db.all<Tombstone>("SELECT entry_id, prospect_id, person_id, forgotten_at, requested_by, request_ref FROM memory_tombstones WHERE prospect_id = ? ORDER BY id", prospect);
  }

  /** True for content about this prospect, or this person, from before a request to forget all of it. */
  #isForgotten(prospect: string, person: string | null, at: string): boolean {
    return this.store.db.get("SELECT 1 FROM memory_tombstones WHERE entry_id IS NULL AND prospect_id = ? AND (person_id IS NULL OR person_id = ?) AND forgotten_at >= ?", prospect, person, at) !== undefined;
  }

  #refuseForgotten(factIds: string[], prospect: string | null, people: (string | null)[], at: string): void {
    if (prospect === null) return;
    if (people.some((person) => this.#isForgotten(prospect, person, at)) || factIds.some((id) => this.store.db.get("SELECT 1 FROM memory_tombstones WHERE fact_id = ? AND forgotten_at >= ?", id, at))) {
      throw new ForgottenError(`${prospect} asked us to forget this; a source from before that request cannot restore it`);
    }
  }

  /** Checks that a request really arrived, and that it came from this prospect or from the owner. person: who wrote it, undefined for the owner. */
  request(source: Source, prospect: string | null): { ref: string; person: string | null | undefined } {
    if (!("event" in source)) throw new MemoryError("a request needs the event it arrived in");
    const { source: from, eventId } = source.event;
    const reply = ReplyPayload.safeParse(this.#event(from, eventId).payload);
    if (from !== "owner" && reply.data?.prospect !== prospect) throw new MemoryError("the request did not come from this prospect");
    return { ref: `${from}/${eventId}`, person: from === "owner" ? undefined : reply.data!.person };
  }

  // ---- Checks ----------------------------------------------------------------------------------

  #checkSource(input: MemoryWrite, prospect: string | null, scope: MemoryScope): CheckedSource {
    const { source } = input;
    if ("event" in source) {
      const { receivedAt, payload } = this.#event(source.event.source, source.event.eventId);
      const reply = ReplyPayload.safeParse(payload);
      if (reply.success && reply.data.prospect !== prospect) throw new MemoryError(`the source is a message from another prospect`);
      const about = (payload as { prospect?: unknown } | null)?.prospect;
      if (prospect !== null && typeof about === "string" && about !== prospect) throw new MemoryError("the source is an event about another prospect");
      if ((input.kind === "owner_answer" || input.kind === "style_note") && source.event.source !== "owner") throw new MemoryError(`${input.kind} must come from the owner`);
      return { type: "event", ref: `${source.event.source}/${source.event.eventId}`, at: receivedAt, person: reply.data?.person ?? null,
        message: reply.success ? [factIdOf("prospect", reply.data.prospect, reply.data.person, "message", messageKey(source.event.source, source.event.eventId))]
          : ListingPayload.safeParse(payload).success ? [factIdOf("prospect", prospect, null, "listing", messageKey(source.event.source, source.event.eventId))] : [] };
    }
    if (input.kind === "owner_answer" || input.kind === "style_note") throw new MemoryError(`${input.kind} must come from the owner`);
    if (input.confidence !== "inferred" && !("action" in source)) throw new MemoryError("only an event or an action can confirm something; mark this as inferred");
    if ("action" in source) {
      const action = this.store.actions.get(source.action);
      if (!action || action.scope !== prospect) throw new MemoryError("the source is not an action for this prospect");
      return { type: "action", ref: source.action, at: action.created_at, person: null, message: [] };
    }
    if ("entry" in source) {
      const [row] = this.#rows("entry_id = ?", source.entry);
      if (!row || row.prospect_id !== prospect) throw new MemoryError("the source is not an entry about the same prospect");
      if (row.person_id !== null && row.person_id !== (input.person ?? null)) throw new MemoryError("the source is not an entry about the same person");
      return { type: "entry", ref: source.entry, at: row.source_at, person: row.person_id, message: [] };
    }
    const run = this.store.queue.run(source.run);
    if (!run) throw new MemoryError("the source is not a known run");
    if (scope === "prospect") throw new MemoryError("a fact about a prospect needs an event, an action or an entry as its source");
    return { type: "run", ref: source.run, at: run.created_at, person: null, message: [] };
  }

  #checkContent(kind: Kind, value: unknown, json: string, scope: MemoryScope): void {
    const product = (value as { product?: { id: string; version: string } | null }).product;
    if (product) {
      const known = this.registry.products.find((entry) => entry.id === product.id);
      if (!known?.lineage.some((entry) => entry.version === product.version)) throw new MemoryError(`${kind} refers to ${product.id} ${product.version}, which was never registered`);
    }
    if (scope !== "business") return;
    if (/\$\s?\d/.test(json)) throw new MemoryError("business memory cannot state an amount; prices and limits live only in the registries");
    const named = this.prospects().find((id) => new RegExp(`(^|[^a-z0-9])${id.split(/[-_]+/).join("[-_ ]?")}([^a-z0-9]|$)`, "i").test(json));
    if (named) throw new MemoryError("business memory cannot name a prospect; every agent that reads it would see that");
  }

  #event(source: string, eventId: string): { payload: unknown; receivedAt: string } {
    const row = this.store.db.get<{ payload_json: string; received_at: string }>("SELECT payload_json, received_at FROM inbound_events WHERE source = ? AND event_id = ?", source, eventId);
    if (!row) throw new MemoryError(`there is no event ${eventId} from ${source}`);
    try {
      return { payload: JSON.parse(row.payload_json), receivedAt: row.received_at };
    } catch (error) {
      throw new MemoryError(`event ${source}/${eventId} cannot be read: ${errorMessage(error)}`);
    }
  }

  #rows(where: string, ...params: (string | null)[]): Row[] {
    return this.store.db.all<Row>(`SELECT * FROM memory_entries WHERE ${where} ORDER BY seq`, ...params);
  }

  /** Waits for a surrounding transaction, so the files never show something that was rolled back. */
  #changed(): void {
    this.store.db.afterCommit(() => this.onChange());
  }

  #now(): string {
    return this.store.clock().toISOString();
  }
}

/** Kept word for word from its event. Everything else about a prospect is learned from one of these. */
const isOriginal = (kind: Kind) => kind === "message" || kind === "listing";

function messageKey(source: string, eventId: string): string {
  return `m-${fingerprint([source, eventId]).slice(0, 16)}`;
}

function factIdOf(scope: MemoryScope, prospect: string | null, person: string | null, kind: Kind, key: string): string {
  return fingerprint([scope, prospect, person, kind, key]);
}

function toEntry(row: Row): Entry {
  return {
    id: row.entry_id, version: row.version, scope: row.scope, prospect: row.prospect_id, person: row.person_id, kind: row.kind, key: row.fact_key,
    value: JSON.parse(row.value_json), source: `${row.source_type} ${row.source_ref}`, sourceAt: row.source_at, confidence: row.confidence,
    writtenBy: row.written_by, recordedAt: row.recorded_at, status: row.status, supersededBy: row.superseded_by,
  };
}
