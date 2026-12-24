# OpenAPI specification readiness audit for marlow-freight

**Scope, in the customer's words:** the carrier API

**Included:** One repository or API package, with up to 3 specification documents

**Recommendation: not ready.** 3 mandatory and 5 proposed change(s) in 1 document(s).

## Documents

- carrier-api.json (sha256 6c953849bf2cfa3223857d23c087c7b9b1d4ffaf70bc2697125603efe4f70b4c)

## Mandatory: OpenAPI 3.x requires it

| Document | Check | Location | Finding |
| --- | --- | --- | --- |
| carrier-api.json | OA-01 | `GET /parcels/{parcelId}` | operationId "listParcels" is already used by GET /parcels |
| carrier-api.json | OA-07 | `DELETE /parcels/{parcelId}` | path parameter "parcelId" is not declared as required |
| carrier-api.json | OA-08 | `#/paths//parcels/get/responses/200/content/application/json/schema` | #/components/schemas/ParcelList does not exist |

## Proposed: our advice

| Document | Check | Location | Finding |
| --- | --- | --- | --- |
| carrier-api.json | OA-02 | `DELETE /parcels/{parcelId}` | no 4xx, 5xx or default response |
| carrier-api.json | OA-03 | `GET /parcels/{parcelId}` | response 200 has content without a schema |
| carrier-api.json | OA-04 | `POST /parcels` | request body has no schema |
| carrier-api.json | OA-05 | `POST /parcels` | a repeated request is not covered: no Idempotency-Key header |
| carrier-api.json | OA-06 | `DELETE /parcels/{parcelId}` | no security requirement, not even an explicit empty one |

## Acceptance criteria that were checked

- OA-01: Every operation has a unique operationId. Not met.
- OA-02: Every operation documents at least one error response. Not met.
- OA-03: Every success response with content has a schema. Not met.
- OA-04: Every request body has a schema. Not met.
- OA-05: Every POST documents an Idempotency-Key header, so a retry is safe. Not met.
- OA-06: Every operation states its security, or inherits it. Not met.
- OA-07: Every path parameter is declared, and is required. Not met.
- OA-08: Every local $ref points to something that exists. Not met.

## What this report does not say

- It is an advisory report. It does not write, deploy or maintain software.
- No customer has used it yet, so there is no track record.
- It needs documents without secrets or personal data.
- The owner reviews each report before delivery, so it is not instant. During market testing this review is simulated.
- The automated checks read JSON only. They do not cover OpenAPI 2.0 or references to other files.
- It does not judge whether the documented behaviour is right for the business.
