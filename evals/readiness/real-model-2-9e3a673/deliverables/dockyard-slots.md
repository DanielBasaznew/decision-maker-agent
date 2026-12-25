# OpenAPI specification readiness audit for dockyard-slots

**Scope, in the customer's words:** our dock appointment API

**Included:** One repository or API package, with up to 3 specification documents

**Recommendation: not ready.** 5 mandatory and 8 proposed change(s) in 1 document(s). 2 parts were not checked, see below.

## What to change, in this order

### 1. Before anybody builds on it

- **Add the missing part, or correct the reference.** Tools refuse the document or leave the part out, so what is meant stays unknown. OpenAPI requires it: OA-08, 2 places, first `#/components/schemas/Appointment/properties/state`.
- **Rename one of the two operations.** Two operations with one name overwrite each other in a generated client. OpenAPI requires it: OA-01, 1 place, first `GET /appointments/{id}`.
- **Declare the scheme under components/securitySchemes, or correct its name.** The operation asks for a kind of access that the document never describes, so nobody can call it. OpenAPI requires it: OA-06, 1 place, first `POST /appointments/{id}/check-in`.
- **Declare the parameter with in: path and required: true.** The address of the operation cannot be built from the document. OpenAPI requires it: OA-07, 1 place, first `GET /appointments/{id}`.

### 2. Before the first integration test

- **Describe at least the errors that a caller can cause, with their schema, or a default response.** A client cannot tell a wrong request from an outage, so each team guesses how to react. Our advice: OA-02, 2 places, first `DELETE /appointments/{id}`.
- **Give the response a schema.** Nobody can write or check code that reads the answer. Our advice: OA-03, 1 place, first `GET /docks`.
- **Give the request body a schema, with its required fields.** Nobody knows which fields to send, or which are required. Our advice: OA-04, 1 place, first `POST /appointments`.
- **State the security of the operation, or an empty list if it is public.** A reader cannot tell whether the operation is meant to be public. Our advice: OA-06, 1 place, first `DELETE /appointments/{id}`.

### 3. Before real use

- **Accept an Idempotency-Key header and describe what a repeat returns. If a repeat is harmless, say so in the description instead.** After a lost answer a caller must repeat the request or give up, and a repeat may create a second record. Our advice: OA-05, 2 places, first `POST /appointments`.
- **Give each operation a short, unique operationId.** Generated clients then invent a name for the operation, and it may change with the generator. Our advice: OA-01, 1 place, first `DELETE /appointments/{id}`.

## Documents

| Document | API | Operations | Findings | SHA-256 |
| --- | --- | ---: | ---: | --- |
| dock-appointments.json | Dock Appointments API 0.9.0, OpenAPI 3.0.3 | 6 | 13 | 1e6b5a8c22a2c298277cdf10f496802a246b0d570ca50db20150e54508d325bf |

## Mandatory: OpenAPI 3.x requires it

| Document | Check | Location | Finding |
| --- | --- | --- | --- |
| dock-appointments.json | OA-01 | `GET /appointments/{id}` | operationId "getAppointment" is already used by GET /appointments |
| dock-appointments.json | OA-06 | `POST /appointments/{id}/check-in` | security scheme "driverApp" is not declared under components/securitySchemes |
| dock-appointments.json | OA-07 | `GET /appointments/{id}` | path parameter "id" is not declared as required |
| dock-appointments.json | OA-08 | `#/components/schemas/Appointment/properties/state` | #/components/schemas/AppointmentState does not exist |
| dock-appointments.json | OA-08 | `#/paths//appointments/{id}/check-in/post/requestBody/content/application/json/schema` | #/components/schemas/CheckIn does not exist |

## Proposed: our advice

| Document | Check | Location | Finding |
| --- | --- | --- | --- |
| dock-appointments.json | OA-01 | `DELETE /appointments/{id}` | no operationId |
| dock-appointments.json | OA-02 | `DELETE /appointments/{id}` | no 4xx, 5xx or default response |
| dock-appointments.json | OA-02 | `GET /appointments` | no 4xx, 5xx or default response |
| dock-appointments.json | OA-03 | `GET /docks` | response 200 has content without a schema |
| dock-appointments.json | OA-04 | `POST /appointments` | request body has no schema |
| dock-appointments.json | OA-05 | `POST /appointments` | a repeated request is not covered: no Idempotency-Key header |
| dock-appointments.json | OA-05 | `POST /appointments/{id}/check-in` | a repeated request is not covered: no Idempotency-Key header |
| dock-appointments.json | OA-06 | `DELETE /appointments/{id}` | no security requirement, not even an explicit empty one |

## Acceptance criteria that were checked

The document is ready when each of these is met.

- OA-01: Every operation has a unique operationId. **Not met**, 2 gaps.
- OA-02: Every operation documents at least one error response. **Not met**, 2 gaps.
- OA-03: Every success response with content has a schema. **Not met**, 1 gap.
- OA-04: Every request body has a schema. **Not met**, 1 gap.
- OA-05: Every POST documents an Idempotency-Key header, so a retry is safe. **Not met**, 2 gaps.
- OA-06: Every operation states its security, or inherits it. **Not met**, 2 gaps.
- OA-07: Every path parameter is declared, and is required. **Not met**, 1 gap.
- OA-08: Every local $ref points to something that exists. **Not met**, 2 gaps.

## What this report does not say

These parts stand in other files or are of a kind that our checks do not read:

- dock-appointments.json, `POST /appointments/{id}/check-in: callbacks`
- dock-appointments.json, `path /carriers: carriers.json#/paths/~1carriers`

- It is an advisory report. It does not write, deploy or maintain software.
- No customer has used it yet, so there is no track record.
- It needs documents without secrets or personal data.
- The owner reviews each report before delivery, so it is not instant. During market testing this review is simulated.
- The automated checks read JSON only. They do not cover OpenAPI 2.0 or references to other files.
- It does not judge whether the documented behaviour is right for the business.
