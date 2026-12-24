# Step 12: operator endpoint, relay connector and local services

How it works and its limits: [src/endpoint/README.md](../../../src/endpoint/README.md). All data is invented. Nothing left the machine, no model request was sent, and no endpoint was registered.

| File | Shows |
| --- | --- |
| [verification-4f918a6.txt](verification-4f918a6.txt) | A fresh clone: install, type check, 567 tests, registry, build, start, and most tests again without a network |
| [local-check.json](../../contracts/operator-v1/local-check.json) | The real program under our own contract check: each call, its answer and its time against the deadline, with repeats, a killed process, a stop and the owner's resume |
| [broken-behaviour.txt](broken-behaviour.txt) | 21 deliberate breaks of the new code, all noticed by a test |

**One call took 30 seconds**, against a deadline of 60. The relay had handed it to the process that was killed, and offers such a message again only after 30 seconds. All other calls were answered within about a second.

## Not shown

- The real relay with this contract, and the checks of Sim Hours. The stand-in for the relay is ours.
- What real events contain. The path from a mail to an authorized reply is tested with an invented form ([slice.test.ts](../../../test/endpoint/slice.test.ts)) that the program itself does not know.
- Any tool of the market.
