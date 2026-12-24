import type * as z from "zod";
import { Discovery } from "../discovery/discovery.ts";
import { PermanentError, WaitError } from "../errors.ts";
import type { TaskPayload } from "../executor/agent-run.ts";
import { Memory } from "../memory/memory.ts";
import { ReplyPayload } from "../memory/schema.ts";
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

/** Records the message word for word and gives the agent that answers prospects one task. */
export function messageWorkflow(store: Store, registry: () => Registry): Workflow {
  return async ({ event: { source, eventId, payload }, runId }) => {
    const current = registry();
    const { prospect } = ReplyPayload.parse(payload);
    const task = answerTask(current, prospect, { source, eventId });
    return () => {
      const memory = new Memory(store, current);
      memory.recordReply(source, eventId);
      new Discovery(memory).sync(prospect, runId);
      store.queue.accept({ source: "runtime", eventId: replyTask({ source, eventId }), kind: "agent_task", payload: task }, { workflow: AGENT_WORKFLOW, maxAttempts: ATTEMPTS });
    };
  };
}

export const waitsFor = (kind: string) => `reader:${kind}`;
