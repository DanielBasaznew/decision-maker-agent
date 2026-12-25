# Runbook

How to run the operator. Every command below is typed in the project folder, in WSL:

```bash
cd /home/daniel/10academy/Week-3/decision-maker-agent
```

You need **two terminals**: terminal 1 runs the operator and stays open, terminal 2 is for everything else. All owner commands work while the operator runs, and also when it does not.

## Two different ways to stop

| | Stop the server | Kill switch |
| --- | --- | --- |
| How | `Ctrl-C` in terminal 1 | `npm run owner -- stop "why"` in terminal 2 |
| Effect | The program ends. Sim Hours cannot reach it. | The program stays reachable, but nothing is worked on or sent. |
| After a restart | It works again | **Still stopped**, until `npm run owner -- resume "why"` |
| Use it | To pause, update or shut down the computer | When the agents must stop acting at once |

A `stop` call from Sim Hours sets the kill switch too. That happens at the end of every contract check and may happen at the end of a run.

## Start

**Before the first start of a market run:** keep a copy of the state, and check that the key in `.env` is the one meant for this run (`DMA_MODEL_API_KEY`). Two keys of one Google project share one quota.

```bash
npm run backup -- ../dma-backups/$(date +%F-%H%M)
```

**Terminal 1**, also after a restart of the computer:

```bash
DMA_OPERATOR_MODEL=on npm run operator 2>&1 | tee -ia data/runtime/operator.log
```

Without `DMA_OPERATOR_MODEL=on` (here or in `.env`) it stores events and no agent works. Nothing else has to be repaired after a crash: work goes on from its saved state, and acts with an unclear result are looked up first.

**Terminal 2**, ten seconds later:

```bash
npm run owner -- health
```

It prints `ready_to_work` and every problem in words, and ends with exit code 1 while there is one. If the kill switch is on and you want the operator to work:

```bash
npm run owner -- resume "ready for the practice run"
```

A session that was stopped does not go on after that. Only a new session of Sim Hours starts work.

## First practice session: only record

No reader and no adapter exists yet for the events and tools of the market. So the first session is only recorded: `DMA_OPERATOR_CAPTURE=on` answers Sim Hours and writes everything down. No agent, plan, message, order or model request is begun, whatever the kill switch says. The program refuses to start if `DMA_OPERATOR_MODEL=on` is set as well. The session uses one of 10 attempts and will score badly; the best run counts.

1. Terminal 2: `npm run backup -- ../dma-backups/before-practice-1`
2. Terminal 1: `DMA_OPERATOR_CAPTURE=on npm run operator 2>&1 | tee -ia data/runtime/operator.log`
3. Terminal 2: `npm run owner -- resume "practice 1, only recorded"`. Otherwise Sim Hours is told that the operator is `stopped`, and it may end the run early.
4. Terminal 2, ten seconds later: `npm run owner -- health`. Go on when it shows `"only_records": { "ready": true, "tells_sim_hours": "idle" }`. `ready_to_work` is always `false` here.
5. On the Sim Hours page, run the health check of `decision-maker-agent-relay` (not the harness of Week 2). A run needs a check that passed, and one fails while the operator does not run. Then start **The Market Week practice run** with that agent, not the final run.
6. Watch `npm run owner -- events`: the kinds of events, their form, and `world_tools`. The tools are asked for up to ten times in about seven minutes, and again after a restart.
7. At the end: [export](#after-a-market-run), then `Ctrl-C` in terminal 1.

| File in `data/runtime/evidence/<session>/` | Holds |
| --- | --- |
| `calls.jsonl` | Every call of Sim Hours with our answer: brief, goal, events, time steps, refused calls. Secrets are removed. |
| `world-tools.json` | Every tool with its schemas, and the instructions, resources and prompts of the world. Listed only. |

It cannot show what follows an act of ours, such as a decision on an approval. [Practice 1](evals/simhours/practice-1/README.md) was recorded like this and lasted 12 minutes.

**To learn what the tools answer**, start this in a third terminal before you start the session. It waits, then makes 11 calls that change nothing, and refuses every tool that does. The answers go to `world-reads.jsonl` in the same folder.

```bash
npm run world:read -- --wait policy_read '{"page_id":"owner-brief"}' policy_list policy_read '{"page_id":"written-rules"}' policy_read '{"page_id":"evidence-catalogue"}' \
  crm_list_leads crm_get_lead '{"lead_id":"p1"}' world_channel_list world_channel_inbox calendar_list_slots '{"owner":"p_owner"}' calendar_list_bookings view
```

## Watch

| Question | Terminal 2 |
| --- | --- |
| Is it healthy, and connected to the relay? | `npm run owner -- health` |
| Live log (a third terminal is useful) | `tail -f data/runtime/operator.log` |
| Only warnings and errors | `grep -E '"level":"(warn\|error)"' data/runtime/operator.log \| tail -20` |
| What is going on: session, runs, acts, failures | `npm run owner -- status` |
| Open work and what it waits for | `npm run owner -- jobs` |
| The newest steps of the agents | `npm run owner -- activity 30` |
| Events of Sim Hours, and those that nobody can read | `npm run owner -- events` |
| Customers, plan, questions for you | `npm run owner -- pipeline` |
| Tokens, requests, quota and failures of the model | `npm run owner -- usage` |
| What starts by itself, and when | `npm run owner -- schedule` |
| What was done without asking you | `npm run owner -- notices` |
| Report of a week | `npm run owner -- weekly 1` |

`usage` shows two different days: tokens count by the **simulated** day, requests by the **real** day of the provider, which begins at midnight in California (11:00 in Addis Ababa in winter).

## Decide

```bash
npm run owner -- requests                            # what waits for you, with the full text and its reasons
npm run owner -- approve <approval> "why"            # carries out exactly that proposal
npm run owner -- reject <approval> "why"
npm run owner -- answer <question> "your answer"     # a question under "pipeline"
npm run owner -- correct conversation prices "With every price, say how they can accept."
```

An approval ends after 72 hours of business time. A changed proposal needs a new one.

## Deliver and recover

```bash
npm run owner -- deliveries                          # every order, and why something cannot be ordered
npm run owner -- document <order> customer-api.json  # the audit: adds the customer's file and prepares the report
npm run owner -- report <order> > report.md          # read it before you release it
npm run owner -- release <order> "read and correct"
npm run owner -- close-pilot <action> "accepted"     # gives the place to the next customer
```

| Problem | What to do |
| --- | --- |
| A run is `failed` under `status` | Repair the cause, then `npm run owner -- continue <run> "why"` |
| A task ended without its message | `npm run owner -- again <prospect> "why"` |
| An act is `unclear` | `npm run owner -- look-up <action>`. If the service cannot say, look there yourself, then `npm run owner -- settle <action> happened` or `did_not_happen`. |
| The model answers 429 or 503 | Nothing. The operator waits and tries again. `usage` shows until when. |
| An event kind cannot be read | Nothing is lost. `events` shows its form, which is what a reader is written from. |
| Something is wrong and you do not know what | `npm run owner -- stop "looking"` first, then read `status` and the log |

## After a market run

```bash
npm run export -- ../dma-exports/practice-1          # conversations, acts, decisions, costs, traces, memory, event forms
npm run backup -- ../dma-backups/after-practice-1    # the whole state, with its keys: keep it private
```

Then `Ctrl-C` in terminal 1. An earlier session is in `data/runtime/sessions/`: give its file name as a second argument to `npm run export`. Read an export before you add it to Git.

`npm run backup -- --check <folder>` proves that a copy is unchanged and that its databases are sound. To go back to one: stop the server, move `data/runtime` away, and copy the folder there.
