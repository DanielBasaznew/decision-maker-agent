# Runbook

How to run the operator. Every command below is typed in the project folder, in WSL:

```bash
cd /home/daniel/10academy/Week-3/decision-maker-agent
```

You need **two terminals**: terminal 1 runs the operator and stays open, terminal 2 is for everything else. In a market run a third one [watches](#watch). All owner commands work while the operator runs, and also when it does not.

## Two different ways to stop

| | Stop the server | Kill switch |
| --- | --- | --- |
| How | `Ctrl-C` in terminal 1 | `npm run owner -- stop "why"` in terminal 2 |
| Effect | The program ends. Sim Hours cannot reach it. | The program stays reachable, but nothing is worked on or sent. |
| After a restart | It works again | **Still stopped**, until `npm run owner -- resume "why"` |
| Use it | To pause, update or shut down the computer | When the agents must stop acting at once |

A `stop` call from Sim Hours sets the kill switch too. That happens at the end of every contract check and may happen at the end of a run.

## Start

**Before the first start of a market run:** keep a copy of the state, and check that the key in `.env` is the one meant for this run (`DMA_MODEL_API_KEY`). Two keys of one Google project share one quota. **One key is enough:** it serves both models. A key of a second Google account has no place here ([why](planning/MODEL_ACCESS.md#the-second-model)).

```bash
npm run backup -- ../dma-backups/$(date +%F-%H%M)
```

**Terminal 1**, also after a restart of the computer:

```bash
DMA_OPERATOR_MODEL=on DMA_OPERATOR_MARKET=on npm run operator 2>&1 | tee -ia data/runtime/operator.log
```

| Switch, here or in `.env` | Without it |
| --- | --- |
| `DMA_OPERATOR_MODEL=on` | Events are stored and no agent works |
| `DMA_OPERATOR_MARKET=on` | The agents sell our own two products with local services. Events of the market wait, and `health` reports it as a problem. |
| `DMA_MARKET_OWNER_MAY_STAND_IN=on` | A brief can want people to be asked whom the market does not know. Then no start is confirmed, and if the rule covers more than discounts and start dates, the pilot stays with the owner of the market. With the switch, an approval of that owner counts for these people too. **Off by Daniel's decision** ([why](evals/simhours/practice-4/README.md#who-may-decide-for-ops-and-finance)) |

There is nothing else to start: the [market desk](src/market/README.md) begins to read the market as soon as a session opens, and gives the work to the agents. After a crash, start it again the same way. Work goes on from its saved state, and acts with an unclear result are cleared up first.

**Terminal 2**, ten seconds later:

```bash
npm run owner -- health
```

It prints `ready_to_work` and every problem in words, and ends with exit code 1 while there is one. If the kill switch is on and you want the operator to work:

```bash
npm run owner -- resume "ready for the practice run"
```

A session that was stopped does not go on after that. Only a new session of Sim Hours starts work.

## A market run

1. Terminal 1: if an operator runs already, stop it with `Ctrl-C`. An old process works with the old code.
2. Terminal 2: `npm run backup -- ../dma-backups/before-graded-4`
3. Terminal 1: start it with both switches, as above.
4. On the Sim Hours page: run the health check of `decision-maker-agent-relay` (not the harness of Week 2). It changes nothing. The **contract check is optional and switches the operator off**, so run it now or not at all. **`resume` has to come after it:** before practice 3 the check came last, and the first minute of the run was lost.
5. Terminal 2, **after the checks**: `npm run owner -- resume "graded 4"`, and then `npm run owner -- health`. Go on when it shows `"ready_to_work": true`, `"market": true` and no problem. After a contract check `kill_switch` still says `on`, with `ends: with the start of the next session`. That is in order.
6. Terminal 3: `npm run watch -- graded-4`. Leave it open until it says `kept` twice. Every run needs a name of its own, because evidence is never overwritten.
7. On the Sim Hours page: start the run with that agent. **Read twice which run you start:** the final run, "The Market Week — Final Run", has 6 attempts, and four are used.
8. Terminal 2, in the first minute: `npm run owner -- market`. `parts` says `ok` for each part of the market whose answers are understood. **Anything else is what a practice run is for**, and `evidence/<session>/world-reads.jsonl` holds the answer that could not be read.
9. At the end terminal 3 [keeps the evidence](#after-a-market-run). Then `Ctrl-C` in terminal 1, or leave it on for another run with the same code. Every run ends with a stop, so the next one begins with a backup and step 5: no restart, no reset and no second contract check. The operator empties its session tables by itself and keeps a copy of the old session.

**While the operator runs, do not change `registries/`, pull or switch the branch.** It reads these files at each call, and an older program cannot read newer ones: then every call fails.

While it runs, you decide nothing: the owner of the market is a person of the simulation and is asked in its team chat. You can stop everything at any time with `npm run owner -- stop "why"`. **That ends the session for good.**

### Time and requests

A practice takes about 12 real minutes, and a graded run took 60. Sim Hours ends every run after 120 minutes. The two models allow 480 and 200 requests a day. Practices 2 to 4 needed 5, 10 and 5 with the fixed order. The agents needed 14, 18, 16 and 16 in practices 5 to 8, 67 in graded run 1, 64 in graded run 2, 62 in graded run 3 and 67 in graded run 4. Our [tests of the three lengths](test/market/window.test.ts), with a scripted model. In the first two a person takes 23 seconds to answer, as in practice 2:

| Length | What happened in it | Requests, first and second model |
| ---: | --- | ---: |
| 12 minutes | The recorded practice, the first model away for two minutes. The pilot is ordered before minute 6 | 12 and 5 |
| 60 minutes | 34 customers. Six at once are served in 251 seconds | 125 and 0 |
| 120 minutes | 60 customers, two outages, a used-up quota, a restart | 134 and 99 |

The agents of this test call several tools in one turn. The real model often calls one, and then 60 minutes take about 180 requests and 120 minutes 320. **So two graded runs fit into one day.** The quota begins anew at midnight in California: do not start a run shortly after heavy use on the same day without looking at `usage`. That counts only what this operator has sent, and not what tests with the same key have used. It counts by model and day and not by key: a new key does not set it back, and a key of the same project shares the quota of the provider.

Sim Hours counts the "Mean of your 2 best runs (pass*2, up to 6 runs)" (read in the debrief of graded run 4 on 2026-12-26). It said earlier that only the best run counts. A practice counts for nothing.

### The sentences a customer can get

They stand in [sentences.ts](src/market/sentences.ts), and only the market uses them (`DEC-22`). All others are the approved phrases of [messages.json](registries/messages.json). Daniel has read and approved the ones for the market, and on 2026-12-25 also `owner-agree`, which goes only to the simulated owner's own people. Since `ADR-15` the approved questions `owner-rules` and `owner-price` go out as one, in unchanged words.

Daniel has also approved two sentences for a start that nobody could confirm (2026-12-25). In the offer: "I cannot confirm a start in week-2 yet, because our team has to agree to it first." In the question for a yes: "A start in week-2 is not confirmed yet."

New for practice 7, written on Daniel's order to tell a requested start from a confirmed one, and approved by Daniel on 2026-12-26:

- `accept`: "Our offer: one … pilot for USD 4,000. A start in week-2 is not confirmed yet. We can place the order now and name week-2 in it as the start you ask for. If you need week-2 confirmed first, please say so, and I order nothing until then. Do you accept this offer as stated, yes or no?"
- `accept-again` says the same in short.
- `start-requested`, in the confirmation of the order: "Your order names week-2 as the start you ask for. That week is not confirmed yet, because our team has to agree to it first."
- `owner-authority`, only to the simulated owner: "Your brief wants … to be asked before a start is committed, and I cannot reach them. Who decides about a start in their place? And may a … pilot at your listed price be ordered now, with its start stated as requested and not confirmed? Please answer yes or no to that, and say whether such an order needs your approval."

In use in the market since practice 8, in words that were approved before for our own deliveries: `order-delivered` ("Your order is delivered. Please tell us whether it is what you expected.") when the delivery service shows an order as `live`, and `order-problem` when it shows a failure.

New after graded run 1. Daniel approved these three on 2026-12-26, on the condition that product, price and weeks always come from the current market. They do: each is a value that code fills in from the market's records.

- `price`, to a customer who asks what it costs: "One … pilot costs USD 4,000."
- `no-hurry`, to a customer who needs time: "There is no hurry. Just write when you are ready, and we go on from there."
- `start-week`, a question to a customer whose week the owner's side excludes: "A start in week-4 is not possible for us. Our team starts pilots in week-1, week-2 or week-3. Which other week would suit you?" Without a week of theirs: "Our team starts pilots in …. Which week would suit you?"

New after graded run 2, only to the simulated owner, once per session at most (`DEC-24`, `DEC-25`): the request for the order of the first customer who says that they want a pilot. "Order …: pilot order of … at the price in force, USD …, without a discount. They have told us that they want a pilot, and have accepted nothing yet. Nothing is ordered before they accept in writing. The start has to be one that your people allow. If an order like this does not need your approval, please say so." Where the owner's brief names people whom the market does not list, the sentence on the start says that instead, and that the order commits to no discount and no start. It takes the place of the standing question of graded run 2, which belonged to no customer and could only be refused.

### Only record

`DMA_OPERATOR_CAPTURE=on` instead of the two switches answers Sim Hours and writes everything down, and begins no work. It is of use when the market has changed so much that nothing can be read. [Practice 1](evals/simhours/practice-1/README.md) was recorded like this. `health` then shows `only_records` and never `ready_to_work`.

| File in `data/runtime/evidence/<session>/` | Holds | In which mode |
| --- | --- | --- |
| `world-tools.json` | Every tool with its schemas | all |
| `world-reads.jsonl` | What the reading tools answered, word for word | market |
| `calls.jsonl` | Every call of Sim Hours with our answer | only record |

## Watch

```bash
npm run watch -- practice-5
```

It looks every 5 seconds, prints a line when something has changed, and **rings with a red `!!` when something needs you**: no sign of life, no relay, the kill switch in an open session, a part of the market or an event that cannot be read, failed work, an act without a clear result, an answer that is late or was refused, or four failed model requests in a row. It only reads, asks no model, and `Ctrl-C` ends only this window. What it says is kept in `data/runtime/watch.log`.

At the end of the session it makes the [backup and the export](#after-a-market-run) by itself. It has to run during the session for that.

For a closer look:

| Question | Terminal 2 |
| --- | --- |
| Is it healthy, and connected to the relay? | `npm run owner -- health` |
| Live log (a third terminal is useful) | `tail -f data/runtime/operator.log` |
| Only warnings and errors | `grep -E '"level":"(warn\|error)"' data/runtime/operator.log \| tail -20` |
| What is going on: session, runs, acts, failures | `npm run owner -- status` |
| Open work and what it waits for | `npm run owner -- jobs` |
| The newest steps of the agents | `npm run owner -- activity 30` |
| Events of Sim Hours, and those that nobody can read | `npm run owner -- events` |
| **The market:** `parts` that can be read, prices, customers with their stage, approvals, orders, and under `mails` who was answered, or why not | `npm run owner -- market` |
| Our own customers, plan, questions for you (not the market's) | `npm run owner -- pipeline` |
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
| The model answers 429 or 503 | Nothing. The second model answers in its place, or the run waits. `usage` shows each model with its requests today and until when it is closed. |
| `notices` says `model_key` | The provider does not accept the key. Correct `DMA_MODEL_API_KEY` in `.env`, then stop the server with `Ctrl-C` and start it again. |
| An event kind cannot be read | Nothing is lost. `events` shows its form, which is what a reader is written from. |
| Something is wrong and you do not know what | `npm run owner -- stop "looking"` first, then read `status` and the log |

## After a market run

`npm run watch -- graded-4` has done both of these when it says `kept` twice. Otherwise by hand:

```bash
npm run export -- ../dma-exports/graded-4          # conversations, acts, decisions, costs, traces, memory, event forms
npm run backup -- ../dma-backups/after-graded-4    # the whole state, with its keys: keep it private
```

Then `Ctrl-C` in terminal 1. An earlier session is in `data/runtime/sessions/`: give its file name as a second argument to `npm run export`. Read an export before you add it to Git.

`npm run backup -- --check <folder>` proves that a copy is unchanged and that its databases are sound. To go back to one: stop the server, move `data/runtime` away, and copy the folder there.
