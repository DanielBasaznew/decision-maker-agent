# Readiness audit before Step 9

2026-12-23. The question was whether Steps 1 to 8 are correct and fit the [revised roadmap](../../../planning/MASTER_ROADMAP.md). It started from commit `08171e0`, where a fresh clone installed, built and passed its 244 tests. All data was invented; no model or outside service was called.

## Defects found and corrected

Numbers 1 to 7 were first shown by tests that fail on the old code.

| # | Step | What went wrong | Correction | Commit |
| --- | --- | --- | --- | --- |
| 1 | 8 | Forgetting failed ("database table is locked") when it ran inside a stage's local change, which is where an agent's request would run it | Cleaning the log waits for the outermost commit | `16e27cd` |
| 2 | 8 | Memory files could show a write that was then rolled back | The files are refreshed only after the commit | `16e27cd` |
| 3 | 8 | Forgetting a person kept facts learned from their event if the message was not recorded and the fact did not name them | Every stored event from that person counts | `16e27cd` |
| 4 | 8 | A fact about one prospect could cite a non-message event about another | Refused | `16e27cd` |
| 5 | 7 | A worker that was shutting down could wait for ever for a service that ignores its stop signal | The stop is checked before the call | `c79526a` |
| 6 | 5 | The logger hid context sizes such as `estimatedTokens`, which traces need | Numbers under such names stay readable | `8523a04` |
| 7 | 8 | Shortening a long conversation dropped "We accept the pilot at 1500 dollars", "Not interested any more" or "Never call our office" without a warning | More patterns, and a mark where text is missing | `1c8af38` |
| 8 | 2, 6, 8 | Documents, code comments and the agents' own contexts named steps and an architecture that the revised roadmap replaced | Catalog 1.3.0, `ADR-13`, updated documents | `f9e07f8`, `c1de7f5` |
| 9 | 7 | If the test with a frozen process failed, that process was never ended and the whole suite hung instead of reporting it. Seen when the suite ran without a loopback device. | The process is ended after the test | `5181700` |

Number 7 still works with English word patterns and can miss a sentence, for example "Please send the invoice to finance". A promise has to be recorded as a commitment, which shortening cannot touch.

## Checked and found sound

- Two tool calls at once under one lease: the same act is sent once, different acts both.
- A refused action is not sent and does not appear in the conversation.
- None of the five contexts holds another prospect's words. The lead does not see another prospect's risks when it works on one.
- An overtaken worker cannot write memory, if the write goes through `queue.fenced`.
- The three interim scenarios and the world files are unchanged and match their evidence documents.
- The LangChain and LangGraph experiment gives the same results on the corrected code ([ADR-13](../../../planning/ARCHITECTURE_DECISIONS.md#5-revised-decision-adr-13-2026-12-23)).

## Left for later steps

[What later steps must take over](../../../planning/MASTER_ROADMAP.md#what-later-steps-must-take-over).

## Evidence

- [evidence/](evidence/): contexts, forgetting and compaction from `npm run demo:memory` on `f9e07f8`. Contexts differ from [Step 8](../step-08/evidence/) only in step numbers, in what a shortened turn keeps, and in the catalog version. The Step 8 record is unchanged.
- `verification-<commit>.txt`: the commands and their output, in a fresh clone.
