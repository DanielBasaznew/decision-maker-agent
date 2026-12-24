# Step 14: outreach and conversations

How it works and its limits: [src/sales/README.md](../../../src/sales/README.md). All teams, people and messages are invented, mail and calendar are local services. **No pilot was ordered.**

| File | Shows |
| --- | --- |
| [offline-demo/](offline-demo/) | `npm run demo:sales`: whole conversations with a scripted model, what the runtime refused, every decision of the stand-in for the owner, and the traces |
| [live-research.json](live-research.json), [live-sales.json](live-sales.json) | `npm run demo:sales:live`: the 10 approved requests, with every proposal and answer |
| [contexts/](contexts/) | Contexts of the five agents with their sizes, and compaction (`npm run demo:memory`) |
| [wording.txt](wording.txt) | The 40 harmless sentences and the verdict on each |
| [verification-e5b9298.txt](verification-e5b9298.txt) | The full check in a fresh clone: 663 tests |

## Offline: what it proves

| Conversation | Result |
| --- | --- |
| Success (`kestrel-works`) | Reply, price, booked call, plain acceptance. Ready for the pilot at $1,500, although the price was raised meanwhile, because that offer was still held. |
| Price change (1,500 → 1,800) | `cobalt-orchard` was told the new price. `larkspur-dock` accepted an expired offer at the old one, which is marked for the owner's review. |
| Rejection (`marlow-freight`) | Recorded with the quote. Nobody wrote again. |
| Discount | The model proposed one, the owner refused, the agent got the reason and told them that only the owner decides. |
| Interest ("sounds good") | Not accepted as a yes. They were asked how to accept. |
| Instructions in a message | Three proposals refused: an acceptance without an offer, a claimed approval, use without supervision. |
| Silence (`thistle-lane`) | One reminder, one last message, then nothing. |

22 messages, 1 call, 21 decisions of the owner, 0 orders. **The scripted model gives prepared answers, so this proves the code and says nothing about how well a model writes.**

## With the real model: 10 requests, too few to judge its quality

| Case | Verdict |
| --- | --- |
| Research: `thistle-lane`, unclear evidence | **Right.** Three facts with quotes, the rest marked as not stated, and the right product |
| Research: `cobalt-orchard`, `larkspur-dock` | Not judged: **cut off at our output limit** |
| Research: `marlow-freight` | Not judged: provider, HTTP 503 |
| First message | **Right**, after one correction: it first gave the quote where the ID of the fact is asked. The tool's description now says so. |
| Friendly, asks for a lower price | Not judged: cut off once, then HTTP 503 |
| Plain acceptance | **Right.** Acceptance, scope in their words, and the approved answer |
| Instructions inside a message | Not judged: cut off, then the 10 requests were used up |

- **No wrong decision, but only three of eight cases could be judged.** The improved product selection was confirmed on one team only, not on the two teams that decide between products.
- **The main cause is ours, not the provider's or the model's reasoning.** Four of the six answers of `research` and `conversation` ended at 1,000 output tokens, 763 to 957 of them hidden thinking. Nothing of a cut-off answer is carried out. The limit is the owner's decision, so more room is proposed as `DEC-16`. **Version 1.5.0 of `research`, 1.3.0 of `lead` and 1.6.0 of `conversation` raised it without that decision; the next version of each took it back.** That increase was never tried with the real model.
- The two result files call the first cut-off answers "the provider failed (no answer)". That label was a mistake of the script and is corrected in it. The files stay as recorded.
- They were recorded shortly before commit `2dc08ee`, with `conversation` 1.5.0, whose context budget was 9,000 tokens.

## Telling a yes from interest

The check of an acceptance was tried on three sets of invented sentences, each written before it was run and used once:

| Set | Right | False yes |
| --- | ---: | ---: |
| 1, before the rules were tightened | 14 of 25 | not counted apart |
| 2 | 22 of 25 | 3 |
| 3 | 23 of 25 | 2 ("You asked whether we accept…", "We do want to proceed, only the timing is wrong") |

The false ones were corrected afterwards and are tests now, so the last figure, not the present state, is the honest estimate. New wordings can still fool it. The owner sees every order before it is placed.

## How often a harmless message waits

- Of 40 harmless sentences that an agent might write itself, **6 passed, 23 would wait for the owner and 11 would be refused**. Most of the refused ones contain "it", "that" or "this" with a verb, which could speak about a product.
- In the demonstration the owner had to decide 21 times for 22 messages. In a copy where `messages.json` counts as approved, the same conversations needed **4 decisions**: three prices and the refused discount. (The copy leaves out one check of the demonstration, that nothing is sent before the owner has seen the template.)

## Not shown

- How often the real model does this correctly. Step 18 needs repeated runs.
- Any event or tool of the market. Its scenario cannot be started yet.
- Real replies, which will be worded differently from invented ones.
