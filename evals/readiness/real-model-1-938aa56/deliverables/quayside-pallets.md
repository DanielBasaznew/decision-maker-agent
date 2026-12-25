# OpenAPI specification readiness audit for quayside-pallets

**Scope, in the customer's words:** our booking API

**Included:** One repository or API package, with up to 3 specification documents

**Recommendation: ready.** 0 mandatory and 0 proposed change(s) in 1 document(s).

## What to change, in this order

Nothing that our checks can see.

## Documents

| Document | API | Operations | Findings | SHA-256 |
| --- | --- | ---: | ---: | --- |
| pallet-bookings.json | Pallet Bookings API 2.4.0, OpenAPI 3.1.0 | 7 | 0 | ed82c0a70f048656b2817790abb33e0f9755c01722fa6e5c75ae5d2e889b891e |

## Mandatory: OpenAPI 3.x requires it

None.

## Proposed: our advice

None.

## Acceptance criteria that were checked

The document is ready when each of these is met.

- OA-01: Every operation has a unique operationId. Met in all 7.
- OA-02: Every operation documents at least one error response. Met in all 7.
- OA-03: Every success response with content has a schema. Met in all 6.
- OA-04: Every request body has a schema. Met in all 2.
- OA-05: Every POST documents an Idempotency-Key header, so a retry is safe. Met in all 1.
- OA-06: Every operation states its security, or inherits it. Met in all 7.
- OA-07: Every path parameter is declared, and is required. Met in all 3.
- OA-08: Every local $ref points to something that exists. Met in all 28.

## What this report does not say

- It is an advisory report. It does not write, deploy or maintain software.
- No customer has used it yet, so there is no track record.
- It needs documents without secrets or personal data.
- The owner reviews each report before delivery, so it is not instant. During market testing this review is simulated.
- The automated checks read JSON only. They do not cover OpenAPI 2.0 or references to other files.
- It does not judge whether the documented behaviour is right for the business.
