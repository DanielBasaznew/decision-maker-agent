import * as z from "zod";
import { PermanentError } from "../errors.ts";
import type { TaskPayload } from "../executor/agent-run.ts";
import { AGENT_WORKFLOW, type Workflow } from "../jobs/worker.ts";
import { Memory } from "../memory/memory.ts";
import { ListingPayload } from "../memory/schema.ts";
import type { Registry } from "../registry/load.ts";
import type { Store } from "../store/store.ts";
import { fingerprint } from "../util.ts";
import { Discovery } from "./discovery.ts";
import { domainKey, nameKey, newId } from "./identity.ts";

/** For a directory's text about a team, in our own form. */
export const LISTING_WORKFLOW = "listing";
/** For an answer of the owner. The owner's desk has stored it already. */
export const OWNER_ANSWER_WORKFLOW = "owner_answer";
/** The source of every listing. Like the market, it decides nothing here. */
const DIRECTORY = "directory";
const ATTEMPTS = 5;

/**
 * One record of a directory in our own form. An adapter for a real directory makes these once its form has been seen; until then
 * only invented ones exist.
 */
export const Listing = ListingPayload.omit({ prospect: true, listing: true }).extend({ text: ListingPayload.shape.listing });
export type Listing = z.infer<typeof Listing>;
export type Received = "new" | "known" | "possible_duplicate" | "closed";

/**
 * Stores a listing and says which team it is about. Only two things make it a team we know: the same record of the same
 * directory, or the same domain with the same name. When only one of the two matches, two teams could be mixed up, so it becomes
 * a possible duplicate and waits for the owner. The same listing again changes nothing.
 */
export function receiveListing(store: Store, registry: Registry, input: unknown): { prospect: string; result: Received } {
  const { directory, record, company, domain, text } = Listing.parse(input);
  const memory = new Memory(store, registry);
  const discovery = new Discovery(memory);
  const { pipeline } = store;
  return store.db.tx(() => {
    const name = nameKey(company);
    const host = domain === null ? null : domainKey(domain);
    let result: Received = "known";
    let prospect = pipeline.seen(directory, record);
    if (prospect === undefined) {
      const teams = pipeline.all();
      prospect = teams.find((team) => host !== null && team.domain_key === host && team.name_key === name)?.prospect_id;
      if (prospect === undefined) {
        // Somebody who wrote to us, or whom we were asked to forget, may not be in the pipeline.
        const like = teams.find((team) => team.name_key === name || (host !== null && team.domain_key === host))?.prospect_id ?? memory.prospects().find((id) => nameKey(id) === name);
        prospect = newId(company, `${directory}/${record}`, new Set(memory.prospects()));
        pipeline.add({ prospect_id: prospect, name_key: name, domain_key: host, same_as: like ?? null });
        result = like === undefined ? "new" : "possible_duplicate";
      }
      pipeline.see(directory, record, prospect);
    }
    if (discovery.view(prospect).stage === "closed") return { prospect, result: "closed" };
    const payload = { prospect, directory, record, company, domain, listing: text };
    store.queue.accept({ source: DIRECTORY, eventId: `${directory}/${record}/${fingerprint([company, domain, text]).slice(0, 12)}`, kind: "listing", payload }, { workflow: LISTING_WORKFLOW, maxAttempts: ATTEMPTS });
    discovery.sync(prospect);
    return { prospect, result };
  });
}

/** Keeps the listing word for word and tells the lead that there is something to plan. */
export function listingWorkflow(store: Store, registry: () => Registry): Workflow {
  return async ({ event: { source, eventId, payload }, runId }) => {
    const current = registry();
    const { prospect } = ListingPayload.parse(payload);
    return () => {
      const memory = new Memory(store, current);
      const discovery = new Discovery(memory);
      // They may have opted out since it arrived.
      if (discovery.view(prospect).stage === "closed") return;
      memory.recordListing(source, eventId);
      discovery.sync(prospect, runId);
      wakeLead(store, current, "new_prospect", store.clock().toISOString().slice(0, 10));
    };
  };
}

/** An answer may change what the lead plans. */
export function ownerAnswerWorkflow(store: Store, registry: () => Registry): Workflow {
  return async ({ event: { eventId } }) => () => { wakeLead(store, registry(), "owner_decision", eventId); };
}

/** Gives the lead one planning task for an occasion. The same occasion again gives none. */
export function wakeLead(store: Store, registry: Registry, trigger: "new_prospect" | "owner_decision" | "heartbeat", occasion: string): string {
  const lead = registry.agents.find(({ kind, triggers }) => kind === "lead" && triggers.includes(trigger));
  if (!lead) throw new PermanentError(`no lead agent is started by ${trigger}`);
  const payload: TaskPayload = {
    agent: lead.id, trigger, prospect: null,
    instruction: "Plan prospect research: read the pipeline, give the teams on the shortlist to research while places are free, and ask the owner the questions that are still open.",
  };
  return store.queue.accept({ source: "runtime", eventId: `${trigger}:${occasion}`, kind: "agent_task", payload }, { workflow: AGENT_WORKFLOW, maxAttempts: ATTEMPTS }).runId;
}
