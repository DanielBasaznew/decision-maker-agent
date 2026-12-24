# Model access

**Decided on 2026-12-24 (`DEC-09`): Gemini 3.5 Flash-Lite on the free tier of Google AI Studio, for all five agents.** No other model, no subscription and no paid use. It has answered five small requests, and nothing was spent. Week 2 keeps its own models and is not affected.

## What was verified

| Question | Answer | How we know |
| --- | --- | --- |
| Model name | `gemini-3.5-flash-lite`, version `3.5-flash-lite-07-2026`, 1,048,576 input and 65,536 output tokens | Google's API, 2026-12-24 |
| Free tier | The project is "Free: billing not set up" | Daniel read it in AI Studio on 2026-12-24. The API does not tell the tier of a key. |
| Price on the free tier | No charge for input or output. Tool calls and structured output are supported. Stable, no shutdown date announced. | [Model page](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite), [deprecations](https://aistudio.google.com/docs/deprecations) |
| Quota | 15 requests and 250,000 input tokens a minute, 500 requests a day, for the project. It resets at midnight Pacific time. | Daniel read it in the [dashboard](https://aistudio.google.com/rate-limit) on 2026-12-24 |
| Shared with Week 2 | No, it is a separate project | Daniel, 2026-12-24 |
| Our own ceilings | 12 requests and 200,000 input tokens a minute, 450 requests a day | [registries/models.json](../registries/models.json) |

**Measured** ([record](../evals/unit/step-09/real-model-check.txt)): five of the six approved requests, all answered at the first attempt, 1,415 tokens in all, 0.5 to 1.9 seconds each.

- A structured answer was right in every field. A budget the prospect had not mentioned stayed empty.
- A tool proposal, and the answer after the tool's result, were right.
- A LangChain `createAgent` run on the gateway proposed two tool calls in one turn and returned a valid structured result.
- The ledger holds exactly the usage that Google reported. One answer used 153 thinking tokens, which Google shows only in the total. The ledger counts them.

**Still uncertain**

- Five requests say nothing about reliability or quality in long conversations. In Week 2 this service answered HTTP 503 to 36 of 86 attempts, and there is now no second model. The gateway tries four times, then the job is tried again later.
- **The daily quota may be tight in Steps 17 to 19.** If every task used all its turns, 450 requests would be 56 tasks of the lead (8 turns) or 112 of outreach (4 turns). Four simulated weeks may need several real days, or fewer turns. Measure this from Step 13 on.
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

Google AI Studio's free tier first, because it has small requests and documented native tool calls and cannot use up a subscription that Daniel needs. Claude Code was the suggested backup and `gemini-3.1-flash-lite` the suggested fallback. **Neither was approved, and neither is configured.** Google will shut `gemini-3.1-flash-lite` down on 2027-05-07. Another model or access needs a new decision by Daniel and a new version of `registries/models.json`.

## Conditions

- Google may use free-tier text to improve its products. Send invented data only, which is our rule anyway.
- After a tool call, Gemini wants its thought signature back unchanged. The gateway does this.

Sources, read on 2026-12-23 and 2026-12-24: [pricing](https://ai.google.dev/gemini-api/docs/pricing), [billing](https://aistudio.google.com/docs/billing), [rate limits](https://aistudio.google.com/docs/rate-limits), [OpenAI compatibility](https://ai.google.dev/gemini-api/docs/openai), [thought signatures](https://ai.google.dev/gemini-api/docs/generate-content/thought-signatures).

## Repeating the check

`npm run model:check` sends three small requests with invented data, and never more than six in all from one state folder. Five are used, so it can send only one more. Another check needs Daniel's approval and a new `DMA_STATE_DIR`.
