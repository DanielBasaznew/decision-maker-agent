# Operator contract `operator@1.0.0`

What we know about the contract our endpoint must meet in Sim Hours, read on 2026-12-23 through the read-only tools of the Week 3 connection. Nothing was registered, started or changed. This is not Factory contract v1, which our Week 2 harness serves and which has other tools.

**Status: the endpoint is built from the guide (Step 12) and tested on this machine: [src/endpoint/README.md](../src/endpoint/README.md). It is registered over the relay and [passed the official check](#the-official-check-2026-12-24): healthy, and all 10 rules. What the events carry and what the market's own tools are is still unknown.** The sections from "Before the guide" on are earlier records and are not updated.

## The guide (2026-12-24)

Daniel added "Operator contract v1 (operator@1.0.0): the guide for the Week 3 front door" (PDF, 2 pages, SHA-256 `e4d9acfb…75a4c0e`) to `simhours/contracts/` while Step 11 was being built. Step 12 is built from it.

**Source evidence.** File `Operator contract v1 (operator@1.pdf`, 80,747 bytes, SHA-256 `e4d9acfbce82e046a065dcabc353791fc8d0fc939760335cf89210b9875a4c0e`, provided by Daniel from the course on 2026-12-24. It stays on this machine and out of Git, because neither the PDF nor the assignment says that it may be passed on. The table below restates its fields in our words.

| Tool | Answer within | In | Out |
| --- | --- | --- | --- |
| `describe` | 5 s | | `contract: "operator"`, `contract_version: "1"`, `name`, `version`, optional `repo_url`, `models`, `products`, `capabilities` |
| `start_session` | 60 s | `run_id`, `client_name`, `brief`, `goal {text, measure}`, `world {mcp_url, operator_token, expires_at}`, `virtual_now`, optional `owner_brief_id`, `products`, `deadline_at` | `accepted`, optional `message` |
| `deliver` | 60 s, at most 120 s | `event_id`, `kind`, `virtual_now`, `payload` | `event_id`, `status` (`handled`, `deferred`, `ignored`, `accepted`), optional `ack`, `summary` (2,000 characters), `usage` |
| `status` | 5 s | | `state` (`working`, `idle`, `stopped`, `restarting`), optional `in_flight`, `memory_version` |
| `stop` | 15 s | `stop_id`, `reason`, `virtual_now` | `stopped`, optional `open_actions` |

Kinds of event: `tick`, `mail.received`, `approval.decided`, `owner.changed`; the brief also names `call.updated` and `delivery.updated`. A call is repeated once after a network error, with the same key, and must then get the first answer again. HTTPS requests are signed with Standard Webhooks. The relay needs no public address, and nothing on it is signed. **It also carries webhooks** of the market's services, first seen in [practice 5](../evals/simhours/practice-5/README.md): `webhook_id`, `type` and `body {type, timestamp, data}`, sent up to four times.

**How our design meets it**

| Contract | What we have |
| --- | --- |
| One event, delivered twice | `inbound_events` takes `(source, event_id)` once |
| `stop`: no more writes to the world | The kill switch stops claims, model calls, run writes and sends, measured under 0.2 s |
| `stop` answers how many acts are open | `OwnerDesk.status()` lists acts with an unclear result |
| `status` while stopped | Reading works while the switch is on |
| `virtual_now` | Business time is separate from real time |

**What Step 12 had to solve, and how**

- **A run takes longer than `deliver` may.** At 12 model requests a minute, several agents cannot finish in 60 seconds. Done: the event is stored and answered, and the work follows. Whether virtual time waits for us is not said. **Changed on 2026-12-25 after [practice 3](../evals/simhours/practice-3/README.md#why-p3-counted-as-wrong):** a phase ends as soon as its last event is answered, so in the market the answer now [waits for the work](../src/endpoint/README.md#the-five-tools) as long as the deadline allows.
- **The first answer to a repeat** is stored for `start_session`, `deliver` and `stop`, together with what the call did.
- **Who is the owner?** Our boundary wants a signed command that names the exact proposal. On the relay nothing is signed, so the trust rests on the relay key. For now the owner answers on their own command line, and `approval.decided` approves nothing. Its payload decides whether an answer can be tied to our proposal at all.
- **After `stop` no call starts the operator again.** Only the owner resumes: `npm run owner -- resume`. So **if "Check contract" calls `stop`, the owner has to resume before the next run.**

**Still unknown**

| Missing | Why it matters |
| --- | --- |
| The payload of each kind of event, above all `approval.decided` and `owner.changed` | Approvals, new prices and rules, opt-outs |
| The tools behind `world.mcp_url`, their fields, and whether they offer keys or lookup | Every real adapter, and whether an unclear result can be cleared up without the owner |
| How an approval is requested in the world | The way of `requests()` to the owner |

The tools and an example of each event should become visible with the first practice session. A session needs a registered endpoint, which needs Daniel's approval.

## The official check (2026-12-24)

**Passed: the relay is healthy and all 10 contract rules pass**, as Daniel reported from Sim Hours after the operator was restarted with the fix (`a219421`). Every call and answer: [official-check-2.json](../evals/contracts/operator-v1/official-check-2.json).

**The Week 3 market scenario was not in the endpoint's list on 2026-12-24** (Daniel). It is assigned since 2026-12-25. Until a practice session has been played, the payloads of its events and most of its tools stay unknown.

The first attempt, before the fix: Daniel registered the endpoint and ran both checks against commit `a77abbe`. Check health passed in 638 ms. Check contract passed 8 of 9 rules; `answers → start_session → tool_error` failed. Every call and answer: [official-check-1.json](../evals/contracts/operator-v1/official-check-1.json).

- **Cause.** The guide lists `operator_token` without the `?` that marks an optional field, so we refused a call without it as text. The check sent a `start_session` in which it was not text, and our answer was the error `world.operator_token: invalid_type`. The repeated check showed that it was missing.
- **Fix.** Such a session opens, no token is stored, and the reason is recorded, so nothing can be sent to its world. `run_id`, `virtual_now`, `mcp_url` and `expires_at` are still required. From now on the record and a refusal name the form of a wrong value, never the value.
- **The check calls `stop`**, and that switches the operator off. The owner has to run `npm run owner -- resume` before a real session. A further check also passes while it is off.

## Before the guide

**Decision of 2026-12-24: the exact schemas are deferred to Step 12**, where the Sim Hours integration needs them. Daniel looked for them too and found the same: `operator@1.0.0` ("Spec 91"), the five tools below, relay transport available as in Week 2 if the assignment allows it, and no request or response schemas in the documentation open to Daniel. Until then no field is invented, no endpoint is registered, no simulation is started, and we do not claim to meet the contract.

## Does this block Step 10?

**No.** Step 10 builds the executor inside our own process. It starts from a row in `inbound_events` and ends at the policy gate and the action ledger, and all three are ours. The operator contract only decides how an event arrives (`deliver`), how a session starts and stops, and how status is reported. Those are adapters around the executor.

| Step | Needs the schemas? |
| --- | --- |
| 10 Executor | No. It works on our own event and run records. |
| 11 Policy and kill switch | No for the switch itself. How `stop` reaches it is an adapter. |
| 12 Service adapters and early integration | **Yes, for the operator endpoint.** The local adapters can be built without them. |
| 19 External market run | **Yes** |

To keep it that way, Step 10 must keep three things out of the executor: field names of Sim Hours, the assumption that an event is always an e-mail, and direct use of session tokens. One risk remains: `start_session` might bring its own model access. The gateway can take another provider or transport, so that would change configuration and not the executor.

## Confirmed

| Subject | Fact | Source |
| --- | --- | --- |
| Purpose | "Spec 91 domain-neutral event-driven operator contract (resident, market, business or ops agents): Sim Hours opens a session with a brief, goal and world MCP door tokens, delivers virtual-time events idempotently, queries health/status, and sends a kill-switch stop signal." | `my_endpoints` |
| Tools we must serve | `describe`, `start_session`, `deliver`, `status`, `stop` | `my_endpoints`, `scenario_constraints` |
| Who starts | Sim Hours (`swan_invokes`), through `start_session`. One open run at a time. | same |
| Transport | MCP over streamable HTTP | same |
| Start answer | The run ends at once unless a start tool answers `{"accepted": true}`. It receives only the keys its input schema declares. | general endpoint documentation |
| Repeats | Each tool names the field that identifies a repeat. After a network error or timeout the same call comes again, at most 3 times. | schema `endpoint-contract.v1` |
| Limits | At most 600 seconds per call, 1 MB per answer by default, 40 runs and 100 checks a day, 3 endpoints. We have 1, the Week 2 relay. | `my_endpoints`, schema |

**Registration.** Name, contract, and one of two transports:

- **`relay`**: no public address. Our program connects out to `/api/mcp/relay` with a key that is shown once, waits up to 25 seconds for each item, and may send 64 KiB per message. An item without an answer comes again after 30 seconds with the same ID. This fits a laptop best.
- **`https`**: a public address on port 443 or 8443. Requests are signed with Standard Webhooks. The secret is shown once, timestamps may be 5 minutes old, and a repeated `webhook-id` must not act twice.

**Verification.** "Check health" calls the health tool. "Check contract" reports on health, answers, deadline, output schema, idempotency, duplicate messages, changed messages and signature. A run needs a passing health check.

**Practice.** `market-week-practice@1.0.0`, "Market Week Practice Rehearsal (operator@1.0.0)", has approvals, brand growth, calendar, CRM, a delivery engine and an owner brief in its world. Since 2026-12-25 it is assigned to us ([dates and attempts](SIM_HOURS_DISCOVERY.md#the-two-assigned-runs-2026-12-25)).

**Services in the world.** The published tools of the CRM, calendar, chat and policy components are in [SIM_HOURS_DISCOVERY.md §3](SIM_HOURS_DISCOVERY.md). Whether the practice world offers the same ones is not confirmed.

## Not accessible

`content_versions` for this contract answers `not_granted_here: that is outside your assignment's world or domain`. The documentation lists only the Factory and agent contracts, and the question search finds nothing. The refusal was accepted and not worked around.

| Missing | Why it matters |
| --- | --- |
| Input and output schema of each of the five tools | Every field name of our server |
| Time limit, retries and repeat field of each tool | How soon to answer, and how to recognise a repeat |
| The health tool and the answer it expects | The first check |
| Kinds of events in `deliver`, and their content | The mapping to `inbound_events` |
| Fields of `start_session`: brief, goal, door tokens, and perhaps a model gateway | Registry goal, service adapters, and perhaps model access |
| What `stop` expects, and how soon | The kill switch (Step 11) |

## What Daniel has to provide, before Step 12

1. Open **Sim Hours → My agents → Endpoints**, choose to add an endpoint, and pick the contract **`operator@1.0.0`**. Do not save the form.
2. Copy the whole contract page, with the schemas of all five tools, their time limits, and the health section. If the page links to a specification ("Spec 91") or a file such as `operator.yaml`, that file is the best source.
3. Say whether **Market Week Practice Rehearsal** can be started, and which transport the assignment asks for.

Leave out keys, tokens and signing secrets.
