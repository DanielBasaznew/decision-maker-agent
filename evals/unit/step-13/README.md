# Step 13: discovery and qualification

How it works and its limits: [src/discovery/README.md](../../../src/discovery/README.md). All teams, people and directories are invented. **No message was sent to a prospect and no order was placed.**

| File | Shows |
| --- | --- |
| [offline-demo/](offline-demo/) | `npm run demo:discovery`: the stages of all teams after each round, the plan, refused findings, a restart, a replay, the score, the variant with one agent, and the traces. The model is scripted. |
| [live/result.json](live/result.json) | Three teams read by the real model, with every finding, run and request |
| [contexts/](contexts/) | The contexts of the five agents with their sizes, and the compaction sizes (`npm run demo:memory`) |
| [verification-6963661.txt](verification-6963661.txt) | The full check in a fresh clone: 632 tests |

## Offline: what it proves

14 records of two directories became 13 teams. All 11 decisions with an expected answer were right, and 31 facts were stored with their quote. **The scripted model gives prepared answers, so this proves the code and says nothing about how well a model reads.** Four bad findings were refused: an invented quote, a number that the quote does not state, a range, and a text with hidden instructions.

## With the real model: weak and too small to judge

Six requests, the limit that Daniel set, on the free tier. No wrong fact was recorded.

| Team | Expected | Result |
| --- | --- | --- |
| `cobalt-orchard` | Qualified for the delivery harness | **Wrong product.** Four facts were right. It missed that the team wants code, which rules the audit out, so code preferred the audit. The fact stays on the list to ask before an offer. |
| `thistle-lane` | Insufficient | **Not finished.** One request got HTTP 503, one was spent on reading what the context already held, and then the limit was reached. |
| `hazel-studio` | Insufficient | Right. Nothing was stated, and nothing was recorded. |

One of three decisions was right. Afterwards the instruction of `research` was made clearer for both mistakes (version 1.2.0). **That change was not tried with the real model.**

## Not shown

- How often the real model reads correctly. Step 18 needs repeated runs.
- A real directory or any tool of the market.
- An answer of the owner to the three questions, except by the stand-in.
- The comparison of one agent with several. Both variants run, but only with the script.
