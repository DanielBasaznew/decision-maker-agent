# What starts by itself

Messages, listings and answers of the owner start work when they arrive. The scheduler starts the rest: what follows from the time, the goal, a changed record or a failure. **It asks no model and sends nothing.** It puts work into [the queue](../store/README.md), and everything after that is the same way as for a message: worker, executor, [policy gate](../policy/README.md), ledger.

```mermaid
flowchart LR
  E["Event of the simulation<br/>(brings business time)"] --> L
  C["This computer's clock<br/>(every 30 s)"] --> L
  R["Changed record"] --> L
  L{"Anything new?<br/>operator.ts"} -->|no| Z["Nothing is read or asked"]
  L -->|yes| S["Scheduler.sync()<br/>one transaction"]
  S --> N["Notice to the owner"]
  S --> Q["Queue: planning run,<br/>end of week, resumed run"]
  Q --> W["Worker"] --> X["Five agents"]
  K["Kill switch"] -.->|on: nothing at all| L
```

| What | When | What happens |
| --- | --- | --- |
| Heartbeat | Nothing is due or running | Code reads the plan. The lead is woken only for teams to give away or questions to ask. The same plan wakes it once a day, and a day has 12 planning runs at most (`DEC-19`). |
| Reminder to a customer | The pause of the owner's limits is over | [follow-up.ts](../sales/follow-up.ts) checks without a model whether it still makes sense |
| Request to the owner | 24 hours before it expires, and when it has | A notice. Nothing is sent. |
| Offer | Its last day is over without an acceptance | A notice, once |
| Order | Its [next check](../delivery/README.md) is due; no news for 3 days | The channel is asked; a notice |
| Week | Its last day is over | Forecasts are scored, the report is written, a goal at risk is noted, the lead plans the next week |
| Changed record | At the next look | The gate applies it to pending and later acts. The owner is told, and the lead plans again if the plan rests on that record. |
| Task without its result | It ended, and the customer waits or got no first message | A notice. `npm run owner -- again <prospect>` starts it again. |
| Failed run | Its attempts were used up by an outage | It goes on after 1 hour and again after 6 hours of business time (`DEC-19`). Then, or when trying cannot help, or when the result of one of its acts is unclear, it is for the owner. |
| Model paused after failures in a row | A probe answers ([breaker](../model/README.md)) | All agents wait, and the owner gets one notice for the outage and one for its end |
| Model quota used up | Until the provider's reset | The run waits in **real** time, and nothing new is planned |
| Our own daily token limit reached | Until the next **simulated** day | The run waits |

## Rules

- **Business time is only read.** It comes from `virtual_now` of the simulation. Before the simulation has said it, it stands still, nothing that depends on it starts, and the owner is told. Real time drives leases, the short pauses between attempts, quotas and nothing else.
- **Named after its cause.** The end of week 2 is `week_over:2` and a reminder is `follow_up:<message>`, so any number of looks, processes or restarts start it once.
- **No order by time.** Business time stands still between two events, so what came first is decided by counts and by the order of the records.
- **One planning run at a time**, and occasions that arrive before it has begun share it. Each team has one run at a time.
- **A late look does everything once.** After a long stop, each week still gets its report, and one planning run sees all of it.
- An error of the scheduler is logged and never holds up queued work.

## Learning

- **Forecast.** Before the first outreach of a week the lead has to record four numbers with a reason. They cannot be changed. At the end of the week code counts what came, and the next plan shows the lead both.
- **Rejection.** The reason goes to whoever works on the same team later, and to nobody else, because it may name that team.
- **Correction.** `npm run owner -- correct <agent>|all <topic> <text>` says how to work from now on. Each has versions, and the weekly report counts the owner's rejections before and after it. It allows nothing: prices, rules and tiers stand in the registries.
- No agent changes its own instructions, limits or tools. Those change by the owner's decision, with a version.

The owner reads all of it with `weekly`, `schedule`, `notices` and `corrections`. [report.ts](report.ts) counts the report from the records; no model writes it.

## Try it

`npm run demo:operation -- <new folder>` plays four weeks offline. Results: [evals/unit/step-16/](../../evals/unit/step-16/README.md).

## Limits

- The simulation decides how often time is told. What falls due between two events starts with the next one.
- The form of real market events is unknown, so today only ticks and our own invented messages were seen ([endpoint](../endpoint/README.md)).
- An outage lasts in real time, and the later tries follow business time. When the simulation jumps ahead, both can be over before the outage is. Then the owner is told, and `continue` starts the run again.
- The 24 hours and the 3 days are chosen by the implementation.
- Whether a real model makes better forecasts or follows a correction has not been measured.
- The report shows teams, offers and orders as they are when it is written. After a stop that is later than the end of its week, and it says so.
- Notices are kept for the owner to read. Nothing calls them.
