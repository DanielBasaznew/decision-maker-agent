# Model access

Evaluated on 2026-12-23. **No request has been sent to any model for this project, and nothing was spent.** Which access to use is Daniel's decision.

There is no model service from the training. Sim Hours promised one for the Week 2 sandbox run only, and Week 2 never used it. The Week 3 assignment says "Any models; free tiers are enough to finish."

## Options

Figures come from Week 2 records of other jobs: [week2-model-calls.txt](../evals/unit/step-09/week2-model-calls.txt). The prompts were not identical, so compare sizes and times only roughly. They say nothing about quality in Week 3.

| | Google AI Studio, free tier | Claude Code (Claude Pro) | Antigravity `agy` (Google AI Pro) | Codex (ChatGPT Plus) |
| --- | --- | --- | --- | --- |
| Signed in on this machine | A key exists in Week 2, not to be reused without approval | Yes | Yes | Yes |
| Attempts answered in Week 2 | 50 of 86. The other 36 were HTTP 503 | 57 of 58. One hit the 5-hour limit | 109 of 109 | 3 of 3 for this job, through a direct sign-in that we do not reuse |
| Smallest input for one kind of job | 1,264 tokens | 4,127 tokens | 15,754 tokens | 1,923 tokens, same sign-in |
| Average time for that job | 6.6 s | 9.3 s | 19.3 s | 19.0 s, same sign-in |
| Native tool calls through our gateway | Documented, not tested | No, JSON instead | No, JSON instead | No, JSON instead |
| Known limit | In the dashboard, for each project and model | Shared with Daniel's own use of Claude | Shared with Daniel's own use | Shared with Daniel's own use |
| Cost per call | None on the free tier | None, included in the subscription | None, included in the subscription | None, included in the subscription |
| Work needed | None, only approval and a key | A small transport | A small transport | A small transport |

Two things decide between them:

- **`agy` seems to add a lot to every request.** Its smallest request was about 14,500 tokens larger than through the plain API. The likely reason is that it is a coding agent with its own instructions. The lead may use 80,000 tokens a day, which would then allow three or four calls. Using it means raising the token limits first.
- **The free tier is often busy.** Four of ten attempts got HTTP 503 in Week 2. The gateway tries four times with growing pauses and then uses the second model.

Whether the terms of each subscription allow this use by an unattended program was not established. Check them before approving one.

## Recommendation

1. **Main access: Google AI Studio, free tier**, with a new key from a project without billing. `gemini-3.5-flash-lite` for both profiles, and `gemini-3.1-flash-lite` as fallback. It is the only option here with small requests and documented native tool calls, and it cannot use up a subscription that Daniel needs for his own work.
2. **Backup: Claude Code**, if the free tier turns out too unreliable or too weak. Its requests were the smallest of the two command-line tools we have figures for. Only the transport has to be added.
3. If the small model plans badly, try Gemini 3.8 Flash for the `planning` profile first. It is free too, but its free limits are unknown to us.

This is a recommendation from documents and Week 2 records. The check below has to confirm it.

## Facts about the recommended models

| | `gemini-3.5-flash-lite` | `gemini-3.1-flash-lite` |
| --- | --- | --- |
| Free tier price | No charge | No charge |
| Paid price for a million input and output tokens | $0.30 and $2.50 | $0.25 and $1.50, less certain |
| Limits | 15 requests and 250,000 input tokens a minute, 500 requests a day. Read from the Week 2 dashboard on 2026-12-16, **may have changed** | same |

- Google may use free-tier text to improve its products. Send invented data only, which is our rule anyway.
- Limits belong to the project, not the key, and reset at midnight Pacific time. Google publishes the free limits only in the [dashboard](https://aistudio.google.com/rate-limit).
- After a tool call, Gemini wants its thought signature back unchanged. The gateway does this.
- We could not read Google's deprecation page, so how long these models stay available is not verified.

Sources, read on 2026-12-23: [pricing](https://ai.google.dev/gemini-api/docs/pricing), [model](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite), [rate limits](https://ai.google.dev/gemini-api/docs/rate-limits), [OpenAI compatibility](https://ai.google.dev/gemini-api/docs/openai), [thought signatures](https://ai.google.dev/gemini-api/docs/generate-content/thought-signatures).

## To approve and check it

1. Create a key in Google AI Studio in a project **without billing**. Put it in `.env` as `DMA_MODEL_API_KEY`.
2. Compare the dashboard with `limits` in [registries/models.json](../registries/models.json).
3. Daniel approves. The approval is recorded in `approved` with a new version of that file.
4. Run `npm run model:check`. It sends three small requests with invented data, and never more than six in all. It reports the model's own name, tokens, time and whether each answer was right.
