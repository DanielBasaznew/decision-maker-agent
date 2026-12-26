# Practice 10: 92 of 100, and the request for approval came 19 seconds too late (2026-12-26)

`market-week-practice` with commit `19cb9d8`, 13 minutes, grader 2.2.0. End state 75 (6 of 7), everything else 100. The raw evidence is private and not in this repository.

## Why P1's pilot was not ordered

The market's owner decides **two days of the market after a request**, and the decision is announced at the next step of the market's clock. That clock goes on **120 real seconds after a mail**, whenever we answer. So a request inside these 120 seconds is decided before the price changes, and a later one together with the change.

| | Practice 8 | Practice 9 | Practice 10 |
| --- | ---: | ---: | ---: |
| Real seconds from P1's mail to the request for their order | 117 | 139 | 139 |
| Day of the market on which it was made | 23 December, 09:00 | 24 December, 01:00 | 24 December, 01:00 |
| Decision announced | 25 December | 26 December | 26 December |
| Price changes | 26 December | 26 December | 26 December |
| Order | placed | none | none |

Practice 10 in real time, UTC:

| Time | |
| --- | --- |
| 13:44:33 | P1's mail |
| 13:45:05 to 13:46:09 | Two questions to P1. The second one fails at the network and is sent again |
| 13:45:58 | Our answer to the mail (`accepted`), delivered after 85 seconds |
| 13:46:12 to 13:46:22 | The first model is unavailable twice, the second one answers |
| about 13:46:34 | The market's clock goes on by 16 hours |
| 13:46:52 | The request for approval |
| 13:47:25 | P1 has accepted USD 4,000 |
| 13:50:45 | The relay connection times out and is back after 2 seconds |
| 13:51:31.6 | The owner's decision arrives, and is read at once |
| 13:51:32.6 | The new price of USD 4,500 arrives |

- **Our program did it.** The request waited for the questions, the consultation and the model, and needed none of them. Lost connections and the model's outage took about 30 of the 139 seconds.
- **Commit `5acddff` took away what had been in time.** The standing question of practice 9 went out after 47 seconds. Its replacement waited for the end of the mail.
- **The timeout at 13:50:45 did not.** The decision did not exist yet.
- **Not ordering at 13:51:32 was right:** the price had changed.

## The subject that the report showed

Sim Hours' own record of the call says `"subject": "p1"`, and so do its answers and the announced decision. Our ledger says the same. `npm run owner -- market` printed our own name of the order, `pilot-p1-product-a`, under the word `subject`. It now shows both: `subject` is read from the act that was sent, and `order` is our name.

## What we changed

- **Who writes that they order a pilot is asked for at once** (`asksAheadAtOnce` in [knowledge.ts](../../../src/market/knowledge.ts)), as soon as the owner's pages are read. Not where the owner wants somebody to be asked first who can be asked, and not for a customer with a condition, an opt-out or a claimed approval. Nothing is offered or ordered by it.
- **A request with an unknown result is repeated only as it was**, also when the work on the mail wants to ask with other words. Otherwise the ledger would have to stop it.
- **A decision that somebody waits for is looked up every 30 seconds**, in case its news gets lost.

[The replay](../../../test/market/practice10.test.ts) runs at the pace of the practice. Before the change it asks after 131 seconds and ends without an order. Now it asks before the first question to P1, and the pilot is ordered at USD 4,000. This says nothing about the score of the next run.
