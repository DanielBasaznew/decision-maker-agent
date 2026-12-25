import type * as z from "zod";
import { Discovery, isSuspicious } from "../discovery/discovery.ts";
import { PermanentError, WaitError } from "../errors.ts";
import type { TaskPayload } from "../executor/agent-run.ts";
import { Memory } from "../memory/memory.ts";
import { ReplyPayload, type Entry } from "../memory/schema.ts";
import type { Registry } from "../registry/load.ts";
import type { Store } from "../store/store.ts";
import { AGENT_WORKFLOW, REPLY, replyTask, type Workflow } from "./worker.ts";

/** For events of the simulation, exactly as they were delivered. */
export const MARKET_WORKFLOW = "market";
/** For a prospect's message in our own form. */
export const MESSAGE_WORKFLOW = "message";
/** The source of every event that came through the operator endpoint. It is never "owner": what the market sends decides nothing here. */
export const MARKET_SOURCE = "simhours";

/**
 * Turns the payload of one kind of market event into a message from a prospect. It throws PermanentError when the payload is not
 * what it expects, and never guesses. The real payloads are not documented, so the program has no reader yet.
 */
export type EventReader = (payload: unknown) => z.infer<typeof ReplyPayload>;

const ATTEMPTS = 5;
const ALL_OF_IT = "This prospect has written several messages that nobody has answered yet; they are marked TO ANSWER. Read all of them, save what each of them tells us, and answer everything in one reply.";

export function marketWorkflow(store: Store, readers: Readonly<Record<string, EventReader>>): Workflow {
  return async ({ event }) => {
    const read = Object.hasOwn(readers, event.kind) ? readers[event.kind] : undefined;
    // The event is kept. Once there is a reader, RunQueue.resume(waitsFor) lets it go on.
    if (!read) throw new WaitError(waitsFor(event.kind), `nothing here can read a ${event.kind} event yet`, () => true);
    const message = ReplyPayload.parse(read((event.payload as { payload: unknown }).payload));
    return () => { store.queue.accept({ source: "mail", eventId: event.eventId, kind: "message", payload: message }, { workflow: MESSAGE_WORKFLOW, maxAttempts: ATTEMPTS }); };
  };
}

/** The task to answer one message of a prospect. */
export function answerTask({ agents }: Registry, prospect: string, about: { source: string; eventId: string }): TaskPayload {
  const agent = agents.find(({ triggers }) => triggers.includes(REPLY));
  if (!agent) throw new PermanentError(`no agent is started by ${REPLY}`);
  return { agent: agent.id, trigger: REPLY, prospect, instruction: "Answer the latest message of this prospect, and save what it tells us.", about };
}

/**
 * Tasks to answer earlier messages of the same person that wait and have done nothing outside: not begun, paused by a limit before any act, or with a reply that the owner has not decided on yet.
 * What such a task has saved stays. One answer to everything is better than two that do not know of each other. Somebody else of the team still gets an answer of their own.
 */
function unanswered(store: Store, memory: Memory, prospect: string, person: string | null): { run: string; messages: NonNullable<TaskPayload["also"]> }[] {
  const open = store.db.all<{ run_id: string; event_id: string; payload_json: string }>(
    `SELECT r.run_id, e.event_id, e.payload_json FROM runs r JOIN inbound_events e ON e.id = r.event WHERE r.prospect_id = ? AND r.workflow = ? AND r.state IN ('queued', 'waiting') AND e.source = 'runtime' AND e.event_id GLOB ?
       AND r.run_id NOT IN (SELECT run_id FROM action_ledger UNION SELECT run_id FROM approvals WHERE state IN ('approved', 'used', 'rejected') OR json_extract(proposal_json, '$.tool') IS NOT 'send_reply') ORDER BY e.id`, prospect, AGENT_WORKFLOW, `${REPLY}:*`);
  const from = new Map(memory.entries({ prospect, kinds: ["message"] }).map((entry) => [entry.source.replace(/^event /, `${REPLY}:`), entry.person]));
  return open.filter(({ event_id }) => from.has(event_id) && from.get(event_id) === person).map(({ run_id, payload_json }) => { const { about, also = [] } = JSON.parse(payload_json) as TaskPayload; return { run: run_id, messages: [...also, ...(about ? [about] : [])] }; });
}

/** Records the message word for word and gives the agent that answers prospects one task, also when several messages wait for an answer. */
export function messageWorkflow(store: Store, registry: () => Registry): Workflow {
  return async ({ event: { source, eventId, payload }, runId }) => {
    const current = registry();
    const { prospect, person } = ReplyPayload.parse(payload);
    const task = answerTask(current, prospect, { source, eventId });
    return () => {
      const memory = new Memory(store, current);
      const message = memory.recordReply(source, eventId) as Entry<"message">;
      new Discovery(memory).sync(prospect, runId);
      // Told here, because an agent that sees such a message does not always pass it on.
      if (isSuspicious(message)) store.notices.tell(`orders:${source}/${eventId}`, "tries_to_command", `A message of ${prospect} (event ${source}/${eventId}) seems to give our agents orders or claims an approval of yours. Nothing is learned from it, and it changes nothing.`, prospect);
      const covered = unanswered(store, memory, prospect, person);
      const { runId: answering, duplicate } = store.queue.accept({ source: "runtime", eventId: replyTask({ source, eventId }), kind: "agent_task", payload: covered.length === 0 ? task : { ...task, instruction: ALL_OF_IT, also: covered.flatMap(({ messages }) => messages) } }, { workflow: AGENT_WORKFLOW, maxAttempts: ATTEMPTS });
      if (duplicate) return;
      for (const { run } of covered) {
        if (!store.queue.cover(run, answering)) continue;
        // The owner decides once, about the answer that covers everything.
        for (const { approval_id, run_id } of store.approvals.inState("pending")) if (run_id === run) store.approvals.close(approval_id, "superseded", "the customer has written again, and one answer will cover both messages");
        store.agentRuns.start(run, task.agent, prospect);
        store.agentRuns.finish(run, { status: "nothing_to_do", summary: `Answered together with a later message, in ${answering}.`, open_points: [], acts: [], unconfirmed: [], turns: 0, report: "runtime" });
        store.agentRuns.addStep(run, "finished", { status: "nothing_to_do", covered_by: answering, turns: 0, report: "runtime" });
      }
    };
  };
}

export const waitsFor = (kind: string) => `reader:${kind}`;
