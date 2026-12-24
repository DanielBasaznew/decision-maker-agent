# Model gateway

The only way to call a model. It proposes and never acts. The failure and safety tests use a scripted provider. **Gemini 3.5 Flash-Lite has answered five small requests through it**, two of them from a LangChain agent: see [MODEL_ACCESS.md](../../planning/MODEL_ACCESS.md).

```ts
const gateway = new ModelGateway({ registry, store, transport: new OpenAiTransport(registry.models.provider.base_url, key), log });
const answer = await gateway.complete({ agentId, runId, simulatedDay: "2026-12-23", purpose: "plan", system, messages, tools, signal });
```

| File | Does |
| --- | --- |
| [gateway.ts](gateway.ts) | Chooses the model, checks limits, retries, falls back, returns the answer |
| [http.ts](http.ts) | One request in the OpenAI-compatible format. Another kind of access needs another `Transport`. |
| [ledger.ts](ledger.ts) | `model_calls`: reserves tokens and money before a request and records what the provider reported |
| [proposals.ts](proposals.ts) | Checks proposed tool calls, and writes them as JSON for models without native tools |
| [structured.ts](structured.ts) | `completeJson`: one JSON object that matches a Zod schema |
| [errors.ts](errors.ts) | Errors, split by whether trying later can help |
| [check.ts](check.ts), [cli.ts](cli.ts) | `npm run model:check`, the only command that contacts a provider |

## What it guarantees

- **Nothing leaves this machine without approval.** `approved` in [models.json](../../registries/models.json) must name the owner. Daniel approved one model on the free tier (`DEC-09`). There is no fallback, so no failure can lead to another model.
- **The limits come from the registry**: tokens for each agent, for all agents, and for the cycle, and US dollars. They are checked and reserved in one transaction before every attempt, so parallel calls cannot overshoot. A paid model cannot even be registered while the owner allows $0.
- **Unknown usage is never invented.** A request that may have used tokens, but reported none, keeps its reservation. That includes a request cut short by a crash. Free and subscription models have no cost (`cost_usd` is empty). `list_price_usd` is an estimate of the paid price and is kept apart.
- **A proposal is checked for form only.** The tool must have been offered and the arguments must match its schema. Everything else is in `rejectedCalls`, with a reason. Whether an action is allowed is for the policy gate (Step 11).
- **No prompt, answer or key** is logged or stored, and no words of the provider, because they can repeat a prospect's.

## When something goes wrong

| Situation | What happens |
| --- | --- |
| HTTP 503, other 5xx, timeout, lost connection, unreadable or empty answer | Up to 4 attempts for a model, with growing pauses |
| HTTP 429 | Waits as long as the provider asks, up to 90 seconds. A used-up daily quota closes the model until the provider's next day, also after a restart. |
| Model still busy (503), gone (404) or out of quota | The next model in `fallbacks`, except in a conversation that already has tool calls |
| Other HTTP 4xx, an owner limit, a request that is too large | `ModelFinalError`, which is a `PermanentError`: the worker fails the run at once |
| Provider unavailable, answer in the wrong form, cancelled | `ModelRetryableError`: the worker's normal retry applies |
| Answer in the wrong form | One correction, which counts as a normal call. None if the answer was cut off. |

## What Step 10 needs to know

[A trial outside this repository](../../evals/unit/step-09/langchain-trial.txt) ran LangChain `createAgent` on this gateway with a scripted provider, in both tool modes, and [later with the real model](../../evals/unit/step-09/real-model-check.txt). Three findings shape the adapter:

- **Keep `answer.message`** in the message that LangChain stores (`additional_kwargs`), and send it back unchanged. It holds the model's name and the thought signatures.
- **Pass rejected proposals on as tool calls**, and refuse them in the tool middleware with their reason. If they are left out, LangChain ends the loop and the model never learns what was wrong. They must never reach a tool.
- **Turn off LangChain's own retries** (`maxRetries: 0`). Errors arrive unchanged, but a cancelled run gives LangChain's `AbortError`. The ledger records the call as cancelled.

Step 10 also has to:

- enforce `turns_per_task`. The gateway limits tokens, money and requests, not turns.
- offer only the tools in the agent's record. The gateway checks against what it is offered.
- supply the simulated day, and pass the job's signal so that a lost lease stops the request.
- give every run the registry it has loaded. A gateway keeps no state of its own.

## Limits of this version

- `max_output_tokens` was not tried near its limit. Gemini may count thinking against it, which could cut an answer off.
- Whether the provider's project is free is configured, not detected.
- Not streamed, text only, one provider at a time.
- Input is estimated at one token for three bytes until the provider reports the real count.
- A cycle is the 28 simulated days that end with the current one.
- Requests are counted for each state folder. Two folders that share a key do not see each other, but both obey the provider's 429.
- A provider's own structured output is not used. `completeJson` checks the answer itself, which works with every model.
