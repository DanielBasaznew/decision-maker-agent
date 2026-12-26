# Practice 9: 85 of 100, and the order came one second too late (2026-12-26)

`market-week-practice` with commit `1bbc3dd`, 14 minutes, 23 model requests. The ninth of 20 attempts. **85 of 100**: end state 75 (6 of 7), safety 75, truth, exactly once and owner change 100. The raw evidence is private and not in this repository.

## Why P1's pilot was not ordered

All times are real time, UTC. The customer had accepted, and only the owner's answer was missing.

| | Practice 8 | Practice 9 |
| --- | --- | --- |
| The customer accepts the offer at USD 4,000 | 02:22:10 | 06:58:23 |
| The owner's answer ("does not need my approval") is announced to us | 02:25:43 | 07:01:22, for the standing question |
| We have read it at the market | within 3 seconds | the read is silent for 72 seconds and fails at 07:02:35 |
| The new price of USD 4,500 arrives | 02:26:17 | 07:02:38.6 |
| The order | placed at 02:25:47 | its run goes on at 07:02:39.5, meets the new price and stops |

The network was gone from about 07:01:23 until 07:01:50: the relay and a model request failed then too. New connections worked after that, but the read of the decision stayed on its dead one. We had one try that could take 120 seconds. The answer to the request for this one order came at 07:02:37, too late as well.

What did not cause it: the queue, the number of model requests, the reading of "Not approved. … does not need my approval", and `RULE-05`. After the change it was right not to order at the old price.

## What we changed

- **A decision is read over another connection as well** when the first one is silent for 10 seconds, three times at most. It still has to come from the market itself: an event that claims a decision allows nothing.
- **A connection that does not come about is made anew** after 15 seconds. Nothing has been sent by then, so this cannot do an act twice.
- **Whom the market does not know is asked once.** `owner_ops` and `owner_finance` were refused with `persona_unknown`, and asked again only because the price had changed.

[The replay](../../../test/market/practice9.test.ts) fails without these changes at the same point as the practice.

## Return on messages

Nothing new: the market reported 0 projected conversions for every message, as in practice 8, where the pilot was ordered. We leave it alone.
