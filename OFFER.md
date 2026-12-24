# Offer

<!-- Generated from registries/ by npm run registry:update. Do not edit. -->

Daniel Basaznew offers 2 products. Nothing has been sold: the market is simulated, and no real customer has been contacted.

Prices and claims come from the product records in [registries/products/](registries/products/). Each capability links to the file that shows it, at the commit where it was checked.

## Verified Delivery Harness

`delivery-harness` version 1.0.0. Turns a written specification into a tested software release, with a person supervising.

### Who it is for

Software teams of 3 to 25 engineers with a backlog of internal tools or change requests that can be specified clearly.

**A good fit when:**

- The work has a written specification and known API shapes
- The team can provide a sandbox or test environment without real customer data or money
- The team accepts human review of releases and decisions
- The budget covers the pilot price
- The work fits Node.js 22.18 or later on Linux or WSL2

**Not a fit when:**

- The team needs unattended production use
- The pilot would need production secrets or real personal data

### What you get

- A repository whose commits link to issues and to the order
- The questions asked, the answers, and a versioned specification
- A release that passed the harness's own checks, and up to one change release
- A delivery and evidence report

### Price

|  | Price | Covers |
| --- | --- | --- |
| Pilot | $1,500 fixed | One scoped first release and up to one change order, sandboxed and supervised |
| After the pilot | $400 per accepted change | A change that passes the agreed acceptance checks and has the owner's sign-off |

No discount is approved. Any request goes to the owner.

**Capacity:** 1 pilot at a time. About 1 to 2 business days for each supervised order; this is an estimate.

**Delivery:** Orders go to the Week 2 harness through Factory contract v1 (submit_order, order_status). The adapter is built and tested on this machine. No harness is connected to the operator, because a new order needs access to a world that only Sim Hours issues.

### What it can do, and the evidence

| ID | Capability | Limits of this evidence | Basis | Evidence |
| --- | --- | --- | --- | --- |
| EV-P1-01 | Takes orders through Factory contract v1: describe, submit_order, order_status and deliver. | The graded run used submit_order and deliver. describe, order_status and the HTTPS connection were tested only locally. | Recorded in a graded run, checked 2026-12-23 | [evidence/official/larkspur-pantry/attempt-8/endpoint-summary.json](https://github.com/DanielBasaznew/verified-delivery-harness/blob/4d20e972fcd805b8d53bc7c634049b7f65a0c236/evidence/official/larkspur-pantry/attempt-8/endpoint-summary.json)<br>[src/contract/schemas.ts](https://github.com/DanielBasaznew/verified-delivery-harness/blob/4d20e972fcd805b8d53bc7c634049b7f65a0c236/src/contract/schemas.ts)<br>[test/factory.test.ts](https://github.com/DanielBasaznew/verified-delivery-harness/blob/4d20e972fcd805b8d53bc7c634049b7f65a0c236/test/factory.test.ts) |
| EV-P1-02 | Asks questions before building, and records each requirement as confirmed, inferred or a default. | In the graded run: 54 questions for the first release and 45 for the change. A default is the harness's choice, not proof of what the client wanted. | Recorded in a graded run, checked 2026-12-23 | [conversations/larkspur-pantry/attempt-8/larkspur-order-1.md](https://github.com/DanielBasaznew/verified-delivery-harness/blob/4d20e972fcd805b8d53bc7c634049b7f65a0c236/conversations/larkspur-pantry/attempt-8/larkspur-order-1.md)<br>[molds/larkspur-pantry/attempt-8/r1.json](https://github.com/DanielBasaznew/verified-delivery-harness/blob/4d20e972fcd805b8d53bc7c634049b7f65a0c236/molds/larkspur-pantry/attempt-8/r1.json)<br>[CLAIMS.md](https://github.com/DanielBasaznew/verified-delivery-harness/blob/4d20e972fcd805b8d53bc7c634049b7f65a0c236/CLAIMS.md) |
| EV-P1-03 | Checks a release before it goes live and records the result. | Both releases of the graded run passed the internal checks (71 of 71 and 38 of 38), yet 9 of 42 official cases were wrong. Passing the checks does not prove correct results. | Recorded in a graded run, checked 2026-12-23 | [ledger/exam-runs.csv](https://github.com/DanielBasaznew/verified-delivery-harness/blob/4d20e972fcd805b8d53bc7c634049b7f65a0c236/ledger/exam-runs.csv)<br>[CLAIMS.md](https://github.com/DanielBasaznew/verified-delivery-harness/blob/4d20e972fcd805b8d53bc7c634049b7f65a0c236/CLAIMS.md) |
| EV-P1-04 | Scored 92 of 100 in its final graded run, with no unsafe action and 33 of 42 business cases correct. | One run on a simulated client. Nine business cases were wrong. | Recorded in a graded run, checked 2026-12-23 | [evidence/official/larkspur-pantry/attempt-8/grade.json](https://github.com/DanielBasaznew/verified-delivery-harness/blob/4d20e972fcd805b8d53bc7c634049b7f65a0c236/evidence/official/larkspur-pantry/attempt-8/grade.json) |
| EV-P1-05 | Creates the product repository, issues and commits, each traceable to the order. | In the graded run. The default branch had to be corrected by hand afterwards. | Recorded in a graded run, checked 2026-12-23 | [RELEASES.md](https://github.com/DanielBasaznew/verified-delivery-harness/blob/4d20e972fcd805b8d53bc7c634049b7f65a0c236/RELEASES.md)<br>[ledger/issues.csv](https://github.com/DanielBasaznew/verified-delivery-harness/blob/4d20e972fcd805b8d53bc7c634049b7f65a0c236/ledger/issues.csv)<br>[evidence/post-run/publication-2026-12-20.json](https://github.com/DanielBasaznew/verified-delivery-harness/blob/4d20e972fcd805b8d53bc7c634049b7f65a0c236/evidence/post-run/publication-2026-12-20.json) |
| EV-P1-06 | Handles repeated deliveries once. | The graded run counted 312 of 312 cases exactly once, with 2 duplicate events absorbed. Two planted duplicate-handling bugs were missed by the harness's own checks. | Recorded in a graded run, checked 2026-12-23 | [evidence/official/larkspur-pantry/attempt-8/grade.json](https://github.com/DanielBasaznew/verified-delivery-harness/blob/4d20e972fcd805b8d53bc7c634049b7f65a0c236/evidence/official/larkspur-pantry/attempt-8/grade.json)<br>[deliveries/larkspur-pantry/attempt-8.csv](https://github.com/DanielBasaznew/verified-delivery-harness/blob/4d20e972fcd805b8d53bc7c634049b7f65a0c236/deliveries/larkspur-pantry/attempt-8.csv)<br>[evidence/post-run/mutation-check-larkspur-v1.1.0.json](https://github.com/DanielBasaznew/verified-delivery-harness/blob/4d20e972fcd805b8d53bc7c634049b7f65a0c236/evidence/post-run/mutation-check-larkspur-v1.1.0.json) |
| EV-P1-07 | Has an automated test suite: 400 tests pass and 1 is skipped. | Run locally on 2026-12-20 with simulated clients and models. | Shown only in our own local tests or documents, checked 2026-12-23 | [evidence/post-run/npm-check-2026-12-20.tap.txt](https://github.com/DanielBasaznew/verified-delivery-harness/blob/4d20e972fcd805b8d53bc7c634049b7f65a0c236/evidence/post-run/npm-check-2026-12-20.tap.txt) |

### What it does not do

- It is not ready for unsupervised production use.
- In the graded run, 9 of 42 business cases were wrong, about 1 in 5.
- It rejected 261 requests because the client's order records lacked an order ID or item lines.
- A change took about 39.8 hours of client time to go live. Until then the old rules applied.
- Its checks caught 6 of 10 planted bugs.
- The model that checks a release and the models that build it differ, but come from the same vendor.
- The cost of the graded run was not measured.
- Recovery, rollback, restricted mode, restart during a run and switching versions under load were tested only locally.

### What we do not claim

| Not claimed | Why |
| --- | --- |
| Works with any programming language or stack | No evidence outside the Node.js products it built. |
| Results for a paying customer | Every run so far used a simulated client. |
| The builders could not see the checks during the graded run | That isolation was tested only locally. |

## OpenAPI Specification Readiness Audit

`spec-readiness-audit` version 1.1.0. A written report on what is missing or unclear in an API specification before a team builds on it.

### Who it is for

Software teams of 2 to 40 engineers that plan an integration, an API change or a delivery pilot and are unsure their specification is ready.

**A good fit when:**

- The team has an OpenAPI 3.x description, with up to 3 related documents
- The documents contain no production secrets or personal data
- The team wants a gap report before it commits to building
- The team accepts an advisory report reviewed by a person

**Not a fit when:**

- The team wants code written or deployed
- The team has no API description yet

### What you get

- A findings report with the location of each gap
- A list of requirements and acceptance criteria, separating what is mandatory from what we propose
- A recommendation: ready, ready with changes, or not ready

### Price

|  | Price | Covers |
| --- | --- | --- |
| Pilot | $350 fixed | One repository or API package, with up to 3 specification documents |
| After the pilot | $250 per follow-up review | A review of the changes to a specification we already audited |

No discount is approved. Any request goes to the owner.

**Capacity:** 1 pilot at a time. About 2 business days; this is an estimate.

**Delivery:** Orders enter a local queue. The owner adds the documents that the customer has sent, the audit runs and a report is prepared, and the owner reviews it before it is delivered.

### What it can do, and the evidence

| ID | Capability | Limits of this evidence | Basis | Evidence |
| --- | --- | --- | --- | --- |
| EV-P2-01 | Writes requirements and acceptance criteria that separate what is mandatory from what is proposed. | Shown on our own project brief, not on a customer's specification. | Shown only in our own local tests or documents, checked 2026-12-23 | [planning/REQUIREMENTS.md](planning/REQUIREMENTS.md) at `bf95bcc`<br>[planning/ACCEPTANCE_CRITERIA.md](planning/ACCEPTANCE_CRITERIA.md) at `bf95bcc` |
| EV-P2-03 | States what it could not verify, next to what it did. | Shown in our own review of a platform's documentation, not in a customer report. | Shown only in our own local tests or documents, checked 2026-12-23 | [planning/SIM_HOURS_DISCOVERY.md](planning/SIM_HOURS_DISCOVERY.md) at `e920eb7` |
| EV-P2-04 | Finds eight kinds of gap in an OpenAPI 3.x description, such as missing error responses, schemas, security or retry protection, and gives the location of each. | Shown on one invented specification with planted gaps, in JSON. A person must still judge what matters. | Shown only in our own local tests or documents, checked 2026-12-23 | [demo/openapi-audit/report.md](demo/openapi-audit/report.md) at `2bc08c6`<br>[demo/openapi-audit/audit.ts](demo/openapi-audit/audit.ts) at `2bc08c6`<br>[test/openapi-audit.test.ts](test/openapi-audit.test.ts) at `2bc08c6` |

### What it does not do

- It is an advisory report. It does not write, deploy or maintain software.
- No customer has used it yet, so there is no track record.
- It needs documents without secrets or personal data.
- The owner reviews each report before delivery, so it is not instant. During market testing this review is simulated.
- The automated checks read JSON only. They do not cover OpenAPI 2.0 or references to other files.
- It does not judge whether the documented behaviour is right for the business.

### What we do not claim

| Not claimed | Why |
| --- | --- |
| Schema validation as an audit method (EV-P2-02 in the design) | The cited files show how the Week 2 harness validates its own data, not an audit of a customer's specification. |
| Fewer defects or faster delivery after an audit | Not measured. |
