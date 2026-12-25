// Everything that touches LangChain and LangGraph, apart from the saver. Their types do not satisfy exactOptionalPropertyTypes,
// so the casts are kept in this one file.
import { BaseChatModel, type BaseChatModelCallOptions, type BindToolsInput } from "@langchain/core/language_models/chat_models";
import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type AIMessageFields, type BaseMessage } from "@langchain/core/messages";
import type { ChatResult } from "@langchain/core/outputs";
import { convertToOpenAITool } from "@langchain/core/utils/function_calling";
import { Annotation, END, interrupt, MessagesAnnotation, START, StateGraph } from "@langchain/langgraph";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";
import { createAgent, createMiddleware, MiddlewareError, tool, toolStrategy } from "langchain";
import { endingOf } from "../model/ending.ts";
import type { ModelGateway } from "../model/gateway.ts";
import type { AssistantMessage, ModelAnswer, ModelMessage } from "../model/types.ts";
import { FINISH, Outcome, type AgentRun, type RunResult, type Waiting } from "./agent-run.ts";

// ---- The model ---------------------------------------------------------------------------------

interface CallOptions extends BaseChatModelCallOptions { tools?: BindToolsInput[] }
/** What we keep with a model's message: the provider's own form of it, why the gateway refused a proposal, and whether it was cut off. */
interface Kept { gateway: AssistantMessage; rejected: Record<string, string>; cutOff: boolean }

/** What one worker is doing for one run. */
class Doing {
  #running = new Set<Promise<unknown>>();
  #queue: { place: number; start: () => void }[] = [];
  #busy = false;
  #failure: { error: unknown } | undefined;

  track<T>(work: Promise<T>): Promise<T> {
    this.#running.add(work);
    const done = () => this.#running.delete(work);
    work.then(done, done);
    return work;
  }

  /**
   * Carries out the tool calls of one answer one after another, in the model's order: an opt-out before the message after it.
   * LangGraph starts them together, and its own limit loses calls: with maxConcurrency 1 (1.8.2) only the first one runs.
   * After an error nothing more is started.
   */
  async inOrder<T>(place: number, work: () => Promise<T>): Promise<T> {
    await new Promise<void>((start) => {
      this.#queue.push({ place, start });
      setImmediate(() => this.#next());
    });
    try {
      if (this.#failure) throw this.#failure.error;
      return await this.track(work());
    } catch (error) {
      this.#failure ??= { error };
      throw error;
    } finally {
      this.#busy = false;
      this.#next();
    }
  }

  /** LangGraph returns at once when the run is aborted. The worker must not let go while a call is still being recorded. */
  async settled(): Promise<void> {
    while (this.#running.size > 0) await Promise.allSettled(this.#running);
  }

  #next(): void {
    if (this.#busy) return;
    const next = this.#queue.sort((a, b) => a.place - b.place).shift();
    if (!next) return;
    this.#busy = true;
    next.start();
  }
}

/** LangChain's view of our gateway, so no other way to a provider exists. LangChain's own retries are off. */
class GatewayChatModel extends BaseChatModel<CallOptions> {
  #gateway: ModelGateway;
  #run: AgentRun;
  #runId: string;
  #doing: Doing;

  constructor(gateway: ModelGateway, run: AgentRun, runId: string, doing: Doing) {
    super({ maxRetries: 0 });
    this.#gateway = gateway;
    this.#run = run;
    this.#runId = runId;
    this.#doing = doing;
  }

  _llmType(): string { return "model-gateway"; }

  override bindTools(tools: BindToolsInput[], options?: object) {
    return this.withConfig({ tools, ...options } as Partial<CallOptions>);
  }

  async _generate(messages: BaseMessage[], options: this["ParsedCallOptions"]): Promise<ChatResult> {
    const turn = turnsIn(messages) + 1;
    const answer = await this.#doing.track(this.#gateway.complete({
      agentId: this.#run.session.agent.id, runId: this.#runId, simulatedDay: this.#run.session.today, purpose: "agent.turn",
      system: messages.filter((message) => message.type === "system").map((message) => message.text).join("\n\n"),
      messages: toGateway(messages),
      tools: (options.tools ?? []).map((entry) => {
        const { name, description, parameters } = convertToOpenAITool(entry as never).function;
        return { name, description: description ?? "", inputSchema: parameters as Record<string, unknown> };
      }),
      toolChoice: "required",
      ...(options.signal ? { signal: options.signal } : {}),
    }));
    this.#run.endTurn(turn, answer);
    return { generations: [{ text: answer.text, message: toLangChain(answer, turn) }] };
  }
}

/** Our own ID, because a provider may use the same ID again in a later turn. Then a new call would look answered already. */
const callId = (turn: number, place: number) => `turn-${turn}-call-${place}`;
const placeOf = (id: string) => Number(id.split("-").at(-1));

function toLangChain(answer: ModelAnswer, turn: number): AIMessage {
  const reasons = new Map(answer.rejectedCalls.map(({ id, reason }) => [id, reason]));
  const wire = answer.message.toolCalls ?? [];
  // Rejected proposals stay in the message, so the model is told why. Only useTool() decides what happens to them.
  const calls = wire.map(({ name, argumentsText }, place) => ({ id: callId(turn, place), name, args: parse(argumentsText), type: "tool_call" as const }));
  // LangChain would drop the other calls of an answer that also finishes. They come first, and the agent finishes later.
  const others = calls.filter((call) => call.name !== FINISH);
  const fields: unknown = {
    content: answer.text,
    tool_calls: others.length > 0 ? others : calls.slice(0, 1),
    additional_kwargs: { gateway: answer.message, rejected: Object.fromEntries(wire.flatMap(({ id }, place) => (reasons.has(id) ? [[callId(turn, place), reasons.get(id)!]] : []))), cutOff: endingOf(answer.stopReason) === "cut_off" } satisfies Kept,
    ...(answer.usage ? { usage_metadata: { input_tokens: answer.usage.inputTokens, output_tokens: answer.usage.outputTokens, total_tokens: answer.usage.totalTokens } } : {}),
  };
  return new AIMessage(fields as AIMessageFields);
}

/** The conversation in the gateway's form. Every proposal gets an answer, because a provider refuses a conversation without. */
function toGateway(messages: BaseMessage[]): ModelMessage[] {
  const results = new Map(messages.filter((message) => message instanceof ToolMessage).map((message) => [message.tool_call_id, message]));
  let turn = 0;
  return messages.flatMap((message): ModelMessage[] => {
    if (message.type === "human") return [{ role: "user", content: message.text }];
    const own = keptIn(message);
    // LangChain adds messages of its own after a result. The model never wrote them.
    if (!own) return [];
    turn += 1;
    return [own.gateway, ...(own.gateway.toolCalls ?? []).map((call, place): ModelMessage => ({
      role: "tool", toolCallId: call.id, name: call.name,
      content: results.get(callId(turn, place))?.text ?? `Not done: call ${FINISH} on its own, after the results of the other calls.`,
    }))];
  });
}

const keptIn = (message: BaseMessage | undefined): Kept | undefined => (message?.type === "ai" && message.additional_kwargs["gateway"] ? message.additional_kwargs as unknown as Kept : undefined);
/** Counted from the saved messages, so a restart does not start the count again. */
const turnsIn = (messages: BaseMessage[]) => messages.filter((message) => keptIn(message)).length;

function parse(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

// ---- The agent ---------------------------------------------------------------------------------

/** Connects LangChain's loop to one run. It builds the context before each call and carries out every tool call itself. */
function runtimeFor(run: AgentRun, doing: Doing) {
  return createMiddleware({
    name: "Runtime",
    // Work whose end follows from the records needs no closing report, so no model is asked for one.
    ...(run.endsByRecords ? { beforeModel: { canJumpTo: ["end" as const], hook: async () => { await run.look(); return run.isDone ? { jumpTo: "end" as const } : undefined; } } } : {}),
    wrapModelCall: async (request, handler) => {
      await run.look();
      const { system, mustFinish } = run.beginTurn(turnsIn(request.messages) + 1);
      return handler({
        ...request,
        systemMessage: new SystemMessage(system),
        messages: request.messages.map((message) => {
          const reading = message.additional_kwargs["reading"] as { tool: string; input: Record<string, unknown> } | undefined;
          return reading ? new ToolMessage({ tool_call_id: (message as ToolMessage).tool_call_id, content: run.readAgain(reading) }) : message;
        }),
        tools: mustFinish ? [] : request.tools.filter((entry) => run.offers(String(entry.name))),
      });
    },
    // handler is never called. LangChain would run the tool itself, and hand an error such as "wait for the owner" to the model.
    wrapToolCall: async ({ toolCall, state }) => {
      const message = (state.messages as BaseMessage[]).findLast((entry) => keptIn(entry));
      const id = toolCall.id!;
      const position = placeOf(id);
      const result = await doing.inOrder(position, () => run.useTool({ name: toolCall.name, input: toolCall.args, rejected: keptIn(message)?.rejected[id], position }));
      // The value only says what is awaited. Nobody's answer comes back through it: useTool() asks the gate again.
      if ("waitFor" in result) return interrupt<Waiting, never>(result);
      const { status, content, reading } = result;
      return new ToolMessage({
        tool_call_id: id, name: toolCall.name, status: status === "done" ? "success" : "error", content,
        additional_kwargs: { ...(reading ? { reading } : {}), ...(status === "done" && !reading ? { happened: true } : {}) },
      });
    },
  });
}

function agentFor(run: AgentRun, model: GatewayChatModel, doing: Doing) {
  return createAgent({
    name: run.session.agent.id.replaceAll("-", "_"),
    model,
    tools: run.tools().map(({ id, description, input }) => tool(async (): Promise<string> => { throw new Error(`${id} was called without the runtime`); }, { name: id, description, schema: input })),
    middleware: [runtimeFor(run, doing)],
    responseFormat: toolStrategy(Outcome.meta({ title: FINISH, description: "Ends your work on this task and reports the result." })),
  });
}

// ---- The run -----------------------------------------------------------------------------------

/** Saved after each step. It holds the messages of this run and its progress, and no price, rule, approval or opt-out. */
const RunState = Annotation.Root({
  ...MessagesAnnotation.spec,
  corrections: Annotation<number>({ reducer: (_, next) => next, default: () => 0 }),
  result: Annotation<RunResult | undefined>({ reducer: (_, next) => next, default: () => undefined }),
});

/**
 * agent -> review -> end, or back to the agent once when its result does not match what happened. "agent" is a graph itself:
 * LangChain's loop of model and tools.
 */
function graphFor(run: AgentRun, runId: string, gateway: ModelGateway, saver: BaseCheckpointSaver, doing: Doing) {
  const model = new GatewayChatModel(gateway, run, runId, doing);
  const review = async ({ messages, corrections }: typeof RunState.State) => {
    await run.look();
    const lastCall = messages.findLastIndex((message) => keptIn(message));
    const reported = messages.slice(lastCall).find((message): message is ToolMessage => message instanceof ToolMessage && message.name === FINISH);
    const happened = new Set(messages.flatMap((message) => (message.additional_kwargs["happened"] ? [(message as ToolMessage).name!] : [])));
    const verdict = run.review(reported && Object.keys(keptIn(messages[lastCall])?.rejected ?? {}).length === 0 ? parse(reported.text) : undefined, { happened, turns: turnsIn(messages), corrections, cutOff: keptIn(messages[lastCall])?.cutOff ?? false });
    if ("result" in verdict) return { result: verdict.result };
    return { corrections: corrections + 1, messages: [new HumanMessage(verdict.correct)] };
  };
  return new StateGraph(RunState)
    .addNode("agent", agentFor(run, model, doing).graph as never)
    .addNode("review", review)
    .addEdge(START, "agent" as never)
    .addEdge("agent" as never, "review")
    .addConditionalEdges("review", ({ result }) => (result ? END : "agent") as never, ["agent" as never, END])
    .compile({ checkpointer: saver });
}

/** Works on the run from where its saved state stands until it has a result or has to wait. */
export async function advance(run: AgentRun, runId: string, gateway: ModelGateway, saver: BaseCheckpointSaver, signal: AbortSignal): Promise<{ result: RunResult } | { waiting: Waiting }> {
  keepTracesHere();
  const doing = new Doing();
  const graph = graphFor(run, runId, gateway, saver, doing);
  const config = {
    configurable: { thread_id: runId }, signal,
    // Each step is on disk before the next one starts.
    durability: "sync" as const,
    recursionLimit: 4 * run.turnLimit + 10,
  };
  const saved = await graph.getState({ configurable: config.configurable });
  const finished = saved.next.length === 0 ? (saved.values as Partial<typeof RunState.State>).result : undefined;
  if (finished) return { result: finished };
  const start = saved.config.configurable?.["checkpoint_id"] === undefined ? { messages: [new HumanMessage("Work on your task.")] } : null;
  let output: Partial<typeof RunState.State> & { __interrupt__?: { value: Waiting }[] };
  try {
    output = await graph.invoke(start as never, config) as never;
  } catch (error) {
    throw originOf(error);
  } finally {
    await doing.settled();
  }
  const waiting = output.__interrupt__?.[0]?.value;
  if (waiting) return { waiting };
  if (!output.result) throw new Error("the graph stopped without a result");
  return { result: output.result };
}

/** LangChain wraps an error that came out of middleware, and LangGraph those of several calls. The worker has to see the first one. */
function originOf(error: unknown): unknown {
  if (error instanceof AggregateError) return originOf(error.errors[0]);
  if (MiddlewareError.isInstance(error) && error.cause !== undefined) return originOf(error.cause);
  return error;
}

/** LangChain sends traces to LangSmith, or prints prompts, when one of these is set. Our own trace stays in our database. */
export function keepTracesHere(): void {
  for (const name of ["LANGSMITH_TRACING", "LANGSMITH_TRACING_V2", "LANGCHAIN_TRACING", "LANGCHAIN_TRACING_V2", "LANGCHAIN_VERBOSE"]) delete process.env[name];
}
