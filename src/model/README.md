# Model gateway

The only way to call a model. It proposes and never acts. The failure and safety tests use a scripted provider. What the real models did is in [MODEL_ACCESS.md](../../planning/MODEL_ACCESS.md).

```ts
const gateway = new ModelGateway({ registry, store, transport: new OpenAiTransport(registry.models.provider.base_url, key), log });
const answer = await gateway.complete({ agentId, runId, simulatedDay: "2026-12-23", purpose: "plan", system, messages, tools, signal });
```

| File | Does |
| --- | --- |
| [gateway.ts](gateway.ts) | Chooses the model, checks limits, retries, falls back, returns the answer |
| [http.ts](http.ts) | One request in the OpenAI-compatible format. Another kind of access needs another `Transport`. |
| [ledger.ts](ledger.ts) | `model_calls`: reserves tokens and money before a request and records what the provider reported |
| [breaker.ts](breaker.ts) | The circuit breaker: pauses a model that does not answer, for all agents at once |
| [proposals.ts](proposals.ts) | Checks proposed tool calls, and writes them as JSON for models without native tools |
| [structured.ts](structured.ts) | `completeJson`: one JSON object that matches a Zod schema |
| [errors.ts](errors.ts) | Errors, split by whether trying later can help |
| [check.ts](check.ts), [cli.ts](cli.ts) | `npm run model:check`, the only command that contacts a provider |

## What it guarantees

- **Nothing leaves this machine without approval.** `approved` in [models.json](../../registries/models.json) must name the owner. Daniel approved Gemini 3.5 Flash-Lite and, for the times when it cannot answer, Gemini 3.1 Flash-Lite, both on the free tier (`DEC-23`). No failure leads anywhere else.
- **The limits come from the registry**: tokens for each agent, for all agents, and for the cycle, and US dollars. They are checked and reserved in one transaction before every attempt, so parallel calls cannot overshoot. A paid model cannot even be registered while the owner allows $0.
- **Unknown usage is never invented.** A request that may have used tokens, but reported none, keeps its reservation. That includes a request cut short by a crash. Free and subscription models have no cost (`cost_usd` is empty). `list_price_usd` is an estimate of the paid price and is kept apart.
- **A proposal is checked for form only.** The tool must have been offered and the arguments must match its schema. Everything else is in `rejectedCalls`, with a reason. Whether an action is allowed is for [the policy gate](../policy/README.md).
- **No prompt, answer or key** is logged or stored, and no words of the provider, because they can repeat a prospect's.

## When something goes wrong

| Situation | What happens |
| --- | --- |
| HTTP 503, other 5xx, timeout, unreadable or empty answer | 2 attempts, then the second model, which gets up to 4. Pauses grow. A 503 never counts as a used-up quota |
| The provider cannot be reached at all | Up to 4 attempts. The second model is not asked, because it has the same address |
| Five such failures in a row, counted over all agents | The model is paused for everybody: see below |
| HTTP 429 | The answer is read for the limit it means, and the ledger keeps it, for example `limit: 500 requests a day`. **A limit of one minute:** a wait of up to 20 seconds, and for longer ones the second model. **A used-up day:** the model is closed until the provider's next day, also after a restart, and the owner is told |
| HTTP 401, 403, or 400 with a wrong key | No other attempt and no other model. The owner is told (`model_key`) |
| A conversation that already has tool calls | Stays on its model, because Gemini's signatures belong to it |
| Both models are blocked | The run waits for the one that is free first |
| Other HTTP 4xx, an owner limit, a request that is too large | `ModelFinalError`, which is a `PermanentError`: the worker fails the run at once |
| Provider unavailable, answer in the wrong form, cancelled | `ModelRetryableError`: the worker's normal retry applies |
| **HTTP 200, but the answer was cut off or withheld** ([ending.ts](ending.ts)) | None of its proposals is used, also if they look whole. The caller is told which it was, and asks again in another way or not at all |
| **HTTP 200, but an abnormal end or none**, such as `malformed_function_call` | Counts as a failed attempt, like a 503 |
| Answer in the wrong form, or a call without its arguments | One correction, which counts as a normal call. None if the answer was cut off. |

### The circuit breaker

An outage used to cost up to four requests for every task that met it. In the recorded market run of Step 17, five hours without the provider cost 760 requests, which is almost two days of the free quota. Now the state of each model is one row in the database (`model_breakers`), so all agents, processes and restarts share it.

| State | What happens |
| --- | --- |
| In use | Requests go out. Any answer, also a refusal, sets the count of failures to 0. A 429 is not counted, because it has its own wait. |
| Paused | After 5 failures in a row nothing is sent for 1 minute. Runs that need the model wait without using up an attempt. The owner gets one notice for each outage (`model_paused`). |
| Probing | After the pause exactly one request goes out. If it fails, the next pause is twice as long, up to 30 minutes. If it is answered, all waiting runs go on at once (`model_back`). A probe whose process died blocks the next one for 2 minutes. |

A run that has waited 30 times fails and is redriven by the scheduler like any other failure of the outside. The times are real time, never simulated time. The numbers are ours, chosen for a free quota of 500 requests a day, and are constants in [breaker.ts](breaker.ts).

## Switching cannot repeat anything

A model call has no outside effect. What a model proposes is stored before a tool runs, and each act goes through the [ledger](../store/README.md) and the [policy gate](../policy/README.md), which do not know which model proposed it. The answer names the model that gave it, and `instead_of` in the trace says which one was meant and why it could not. `model_calls` holds every attempt with its model.

**Requests are counted** for each model, by the real day of the provider, with every attempt and retry. Calls that the work can do without, such as the choice of first messages, stop at 80 % of a day's requests.

## How the executor uses it

[graph.ts](../executor/graph.ts) gives LangChain a chat model that only forwards to this gateway. It keeps `answer.message` unchanged for the next turn, passes rejected proposals on so that the tool step can refuse them with their reason, and turns LangChain's own retries off. The turn limit is the executor's. A run whose quota is used up waits until `ModelRateLimitError.until`.

## Limits of this version

- **Gemini counts its hidden thinking against `max_output_tokens`.** With 800, two answers of the outreach agent were cut off before any content. An agent's record can therefore set its own `reasoning_effort`. Google documents `minimal`, `low`, `medium` and `high` for this model, and thinking cannot be switched off. See [MODEL_ACCESS.md](../../planning/MODEL_ACCESS.md).
- **Gemini 3.1 Flash-Lite sometimes does not answer at all** for 30 seconds and more. Google shuts it down on 2027-05-07.
- Whether the provider's project is free is configured, not detected.
- Not streamed, text only, one provider at a time.
- Input is estimated at one token for three bytes until the provider reports the real count.
- A cycle is the 28 simulated days that end with the current one.
- Requests are counted for each state folder. Two folders that share a key do not see each other, but both obey the provider's 429.
- A provider's own structured output is not used. `completeJson` checks the answer itself, which works with every model.
