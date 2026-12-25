# Model access

**Decided on 2026-12-24 (`DEC-09`) and 2026-12-25 (`DEC-23`): Gemini 3.5 Flash-Lite on the free tier of Google AI Studio, for all five agents, and [Gemini 3.1 Flash-Lite](#the-second-model) when it cannot answer.** No other model, no subscription and no paid use. Nothing was spent. Week 2 keeps its own models and is not affected.

## The second model

Checked on 2026-12-25.

| Way to more capacity | Result |
| --- | --- |
| **A key of a second Google account** | **Not used, and no setting exists for it.** The terms say: "You agree to, and will not attempt to circumvent, such limitations documented with each API", unless Google agrees expressly ([terms, 2d](https://developers.google.com/terms)). The Cloud terms forbid circumventing quotas too, and several accounts or projects that act as one to avoid fees ([terms](https://cloud.google.com/terms)). Limits count per project and not per key ([rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)) |
| **Gemini 3.1 Flash-Lite, same key and project** | **In use as the second model.** Each model has limits of its own, so this goes around nothing |

| Question about `gemini-3.1-flash-lite` | Answer | How we know |
| --- | --- | --- |
| Does our key reach it? | Yes: version `3.1-flash-lite-05-2026`, 1,048,576 input and 65,536 output tokens | Google's API |
| Free tier, tools, structured output, thinking | No charge for input or output; all supported, with the same levels `minimal` to `high` | [Model page](https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite), [OpenAI compatibility](https://ai.google.dev/gemini-api/docs/openai) |
| How long | Google shuts it down on 2027-05-07 | [Deprecations](https://ai.google.dev/gemini-api/docs/deprecations) |
| Its quota | **Not known.** Google shows it only in the [dashboard](https://aistudio.google.com/rate-limit) of the project. We allow 10 requests a minute and 200 a day until somebody has read it | |
| Does it do our work? | Tested before it was switched on: [results](../evals/market-desk/README.md#the-second-model) | Our own runs |

When it steps in: [src/model/README.md](../src/model/README.md#when-something-goes-wrong).

## What was verified

| Question | Answer | How we know |
| --- | --- | --- |
| Model name | `gemini-3.5-flash-lite`, version `3.5-flash-lite-07-2026`, 1,048,576 input and 65,536 output tokens | Google's API, 2026-12-24 |
| Free tier | The project is "Free: billing not set up" | Daniel read it in AI Studio on 2026-12-24. The API does not tell the tier of a key. |
| Price on the free tier | No charge for input or output. Tool calls and structured output are supported. Stable, no shutdown date announced. | [Model page](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite), [deprecations](https://aistudio.google.com/docs/deprecations) |
| Quota | 15 requests and 250,000 input tokens a minute, 500 requests a day, for the project. It resets at midnight Pacific time. | Daniel read it in the [dashboard](https://aistudio.google.com/rate-limit) on 2026-12-24 |
| Shared with Week 2 | No, it is a separate project | Daniel, 2026-12-24 |
| Our own ceilings | 12 requests and 200,000 input tokens a minute, 480 requests a day (450 until 2026-12-25) | [registries/models.json](../registries/models.json) |

**Measured** ([record](../evals/unit/step-09/real-model-check.txt)): five of the six approved requests, all answered at the first attempt, 1,415 tokens in all, 0.5 to 1.9 seconds each.

- A structured answer was right in every field. A budget the prospect had not mentioned stayed empty.
- A tool proposal, and the answer after the tool's result, were right.
- A LangChain `createAgent` run on the gateway proposed two tool calls in one turn and returned a valid structured result.
- The ledger holds exactly the usage that Google reported. One answer used 153 thinking tokens, which Google shows only in the total. The ledger counts them.

**Measured in Step 10** ([report and traces](../evals/unit/step-10/evidence/live/)): the five agents once on invented data, with mock tools. All 20 approved requests were used, 62,056 tokens in all.

| Agent | Result |
| --- | --- |
| `lead`, `research`, `conversation` | Finished in 5, 3 and 5 turns with correct tool use |
| `outreach` | **Failed.** Two answers in a row were cut off at its 800 output tokens, about 770 of them hidden thinking |
| `pilot` | Stopped by the request limit of the trial in its third turn. It had noticed the missing signature in the specification and told the customer, instead of ordering |

- Two of 20 requests got HTTP 503. The gateway repeated them and both runs went on.
- Our limit of 12 requests a minute held one request back for about 20 seconds, as intended.
- One finding was our own mistake: the lead listed a read under its acts and lost a turn to the correction. Reads are now left out. Neither this nor the clearer message after a cut-off has been tried with the real model.
- A pause for the owner was not reached with the real model. It is tested with a scripted one.

**Corrected afterwards** (`DEC-10`, [evidence](../evals/unit/step-10-corrections/)): Google documents the thinking levels `minimal`, `low`, `medium` and `high` for this model, with `minimal` as its default. Thinking cannot be switched off and counts against the output limit ([thinking](https://aistudio.google.com/docs/thinking), [OpenAI compatibility](https://aistudio.google.com/docs/openai), read 2026-12-24). The second page does not list this model by name, but it accepted `minimal`. We had asked for `low`, which is more than the default. `outreach` and `pilot` now use `minimal` and 2,000 output tokens; seven answers were complete and reported no thinking tokens. The other three agents keep `low`, which worked for them.

**Measured for the corrections and Step 11**: all 12 approved requests are used, 25,293 tokens, $0. One got HTTP 503. In the last four, `pilot` read the specification, proposed the order and waited; the database was opened again, the stand-in for the owner approved, and the order went out once with that approval. The run then ended as `failed`, because the limit of 12 came before its closing report ([report](../evals/unit/step-11/live/report.json)).

**Measured in Step 13** ([result](../evals/unit/step-13/live/result.json)): all 6 approved requests are used, 16,805 tokens, $0. One got HTTP 503. `research` read three invented teams, and one of three decisions was right. What went wrong is explained in the [evidence](../evals/unit/step-13/README.md).

**Measured in Step 14** ([results](../evals/unit/step-14/README.md)): all 10 approved requests are used, 42,882 tokens, $0. Two got HTTP 503. Four of the six answers of `research` and `conversation` ended at their 1,000 output tokens, 763 to 957 of them hidden thinking. So the level `low` does not work for them at that limit, other than Step 10 suggested (`DEC-16`).

**Measured in Step 15** ([results](../evals/unit/step-15/README.md)): all 10 approved requests are used, 36,613 tokens, $0. Two got HTTP 503. At 3,000 output tokens (`DEC-16`) no answer was cut off, and all seven judged cases were right. `research` also read one team correctly with `minimal`, which is too little to change its level.

**Measured in Steps 17 and 18** ([Step 17](../evals/market/README.md#the-real-model), [Step 18](../evals/runs/README.md#the-real-model)): 40 and 76 requests, 171,236 and 609,940 tokens, $0. 11 and 7 got HTTP 503. One answered request of `conversation` takes about 7,000 input tokens and 4 seconds. 4 of the 80 requests approved for Step 18 were not used.

**Still uncertain**

- 179 requests say little about reliability, and one whole conversation says little about quality. In Week 2 this service answered HTTP 503 to 36 of 86 attempts, so there is a [second model](#the-second-model) since 2026-12-25.
- **The daily quota may be tight in Steps 17 to 19.** If every task used all its turns, 450 requests would be 56 tasks of the lead (8 turns) or 112 of outreach (4 turns). Four simulated weeks may need several real days, or fewer turns. The trial needed 3 to 5 requests a task, so about 100 tasks a day. In Step 13 a finished research task took two requests.
- Nothing warns us if billing is added to the project later. The gateway would still call the model free. Do not add billing to it.
- Free limits can change. The gateway then obeys the provider's HTTP 429.

The sections below record how the choice was made on 2026-12-23.

## The search for access

There is no model service from the training. Sim Hours promised one for the Week 2 sandbox run only, and Week 2 never used it. The Week 3 assignment says "Any models; free tiers are enough to finish."

### Options

Figures come from Week 2 records of other jobs: [week2-model-calls.txt](../evals/unit/step-09/week2-model-calls.txt). The prompts were not identical, so compare sizes and times only roughly. They say nothing about quality in Week 3.

| | Google AI Studio, free tier | Claude Code (Claude Pro) | Antigravity `agy` (Google AI Pro) | Codex (ChatGPT Plus) |
| --- | --- | --- | --- | --- |
| Signed in on this machine | Not then. Daniel added a Week 3 key later. | Yes | Yes | Yes |
| Attempts answered in Week 2 | 50 of 86. The other 36 were HTTP 503 | 57 of 58. One hit the 5-hour limit | 109 of 109 | 3 of 3 for this job, through a direct sign-in that we do not reuse |
| Smallest input for one kind of job | 1,264 tokens | 4,127 tokens | 15,754 tokens | 1,923 tokens, same sign-in |
| Average time for that job | 6.6 s | 9.3 s | 19.3 s | 19.0 s, same sign-in |
| Native tool calls through our gateway | Yes, tested on 2026-12-24 | No, JSON instead | No, JSON instead | No, JSON instead |
| Known limit | In the dashboard, for each project and model | Shared with Daniel's own use of Claude | Shared with Daniel's own use | Shared with Daniel's own use |
| Cost per call | None on the free tier | None, included in the subscription | None, included in the subscription | None, included in the subscription |
| Work needed | None | A small transport | A small transport | A small transport |

Two things decide between them:

- **`agy` seems to add a lot to every request.** Its smallest request was about 14,500 tokens larger than through the plain API. The likely reason is that it is a coding agent with its own instructions. The lead may use 80,000 tokens a day, which would then allow three or four calls. Using it means raising the token limits first.
- **The free tier was often busy.** Four of ten attempts got HTTP 503 in Week 2. The gateway tries four times with growing pauses.

Whether the terms of each subscription allow this use by an unattended program was not established. Check them before approving one.

### Recommendation of 2026-12-23

Google AI Studio's free tier first, because it has small requests and documented native tool calls and cannot use up a subscription that Daniel needs. Claude Code was the suggested backup and `gemini-3.1-flash-lite` the suggested fallback. **Neither was approved on that day.** The second one was, on 2026-12-25 (`DEC-23`). Google will shut `gemini-3.1-flash-lite` down on 2027-05-07. Another model or access needs a new decision by Daniel and a new version of `registries/models.json`.

## Conditions

- Google may use free-tier text to improve its products. Send invented data only, which is our rule anyway.
- After a tool call, Gemini wants its thought signature back unchanged. The gateway does this.

Sources, read on 2026-12-23 and 2026-12-24: [pricing](https://ai.google.dev/gemini-api/docs/pricing), [billing](https://aistudio.google.com/docs/billing), [rate limits](https://aistudio.google.com/docs/rate-limits), [OpenAI compatibility](https://ai.google.dev/gemini-api/docs/openai), [thought signatures](https://ai.google.dev/gemini-api/docs/generate-content/thought-signatures).

## Repeating the check

`npm run model:check` sends three small requests with invented data, and never more than six in all from one state folder. Five are used, so it can send only one more. Another check needs Daniel's approval and a new `DMA_STATE_DIR`.
