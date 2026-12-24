# Step 10 evidence

| File | Shows |
| --- | --- |
| [verification-e4583d9.txt](verification-e4583d9.txt) | All commands in a fresh clone, once more without a network |
| [broken-rules-e4583d9.txt](broken-rules-e4583d9.txt) | 36 rules broken one at a time, and which tests notice |
| [evidence/offline-demo/](evidence/offline-demo/) | `npm run demo:agents`: summary and seven traces, with a scripted model |
| [evidence/live/](evidence/live/) | The one trial with the real model, 20 requests, on commit `838c570`: report and five traces. The trace export got the field `stop` afterwards, from data recorded during the trial. |
| [../../recovery/step-10-side-by-side-9e7e0fe.txt](../../recovery/step-10-side-by-side-9e7e0fe.txt) | Old stage loop and LangGraph on the same commit |
| [../../recovery/step-10-e4583d9.txt](../../recovery/step-10-e4583d9.txt) | The same recovery tests on the final code |

Commit `ec24453` did not pass the type check because of one line in a test. `52e40da` corrected it.
