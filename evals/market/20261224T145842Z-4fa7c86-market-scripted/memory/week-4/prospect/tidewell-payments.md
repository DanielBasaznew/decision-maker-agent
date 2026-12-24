<!-- Written from the memory database. Nothing reads this file back, and an edit is overwritten. -->

# Prospect tidewell-payments

**Contact:** no opt-out on record

## What we know

- **listing m-8bcda03a7c33c491** [mem_02dd2fd954b2 v1, inferred, event directory/alpha/a-13/3323e53ac312, 2027-01-04], by runtime, recorded 2027-01-04T08:00:00.000Z

  > Tidewell Payments (tidewell-payments.example), listed in alpha: Tidewell Payments connects shops with banks. 11 engineers. We are planning an integration with two banks. The API is described in OpenAPI 3.1, with 2 related documents. We would like to know what is missing in it before anybody builds.
- **finding engineers** [mem_7befb5fc05f3 v1, inferred, event directory/alpha/a-13/3323e53ac312, 2027-01-04], by research, recorded 2027-01-04T08:00:00.000Z

  > engineers: 11, because: "11 engineers"
- **finding planned-api-work** [mem_c32f51375347 v1, inferred, event directory/alpha/a-13/3323e53ac312, 2027-01-04], by research, recorded 2027-01-04T08:00:00.000Z

  > planned-api-work: yes, because: "We are planning an integration with two banks"
- **finding openapi-description** [mem_a058b7bb630c v1, inferred, event directory/alpha/a-13/3323e53ac312, 2027-01-04], by research, recorded 2027-01-04T08:00:00.000Z

  > openapi-description: yes, because: "The API is described in OpenAPI 3.1, with 2 related documents"
- **finding related-documents** [mem_35ba4fbc7dfe v1, inferred, event directory/alpha/a-13/3323e53ac312, 2027-01-04], by research, recorded 2027-01-04T08:00:00.000Z

  > related-documents: 2, because: "The API is described in OpenAPI 3.1, with 2 related documents"
- **finding wants-gap-report** [mem_69e03a16a4c7 v1, inferred, event directory/alpha/a-13/3323e53ac312, 2027-01-04], by research, recorded 2027-01-04T08:00:00.000Z

  > wants-gap-report: yes, because: "We would like to know what is missing in it before anybody builds"
- **finding documents-with-secrets** [mem_b9bcbdb70991 v1, confirmed, event mail/mail-002, 2027-01-04], by conversation, recorded 2027-01-04T12:00:00.000Z

  > documents-with-secrets: no, because: "There are no secrets and no personal data in the documents"
- **fact role** [mem_fc1b5c22a0ae v1, inferred, event mail/mail-002, 2027-01-04], by conversation, recorded 2027-01-04T12:00:00.000Z

  > I am the lead architect
- **finding wants-code** [mem_fb507bad54b5 v1, confirmed, event mail/mail-015, 2027-01-05], by conversation, recorded 2027-01-05T09:00:00.000Z

  > wants-code: no, because: "We write the code ourselves"
- **decision our-offer** [mem_991d4007b051 v2, confirmed, event mail/mail-065, 2027-01-11], by conversation, recorded 2027-01-12T08:00:00.000Z

  > Our offer of spec-readiness-audit 1.1.0: accepted, because: "We accept the offer as stated"
- **finding accepts-advisory** [mem_9853d2745e81 v1, confirmed, event mail/mail-098, 2027-01-14], by conversation, recorded 2027-01-16T08:00:00.000Z

  > accepts-advisory: yes, because: "Yes, an advisory report is useful to us"

## Conversation

**2027-01-04T08:00:00.000Z, sent** [df750377b6e35df459300d80be69f09f041056a6]

> Hello, I am an automated assistant, not a person. I write for a small software business.
> 
> Your entry in a directory says: “We would like to know what is missing in it before anybody builds”.
> 
> OpenAPI Specification Readiness Audit: A written report on what is missing or unclear in an API specification before a team builds on it.
> 
> OpenAPI Specification Readiness Audit: Finds eight kinds of gap in an OpenAPI 3.x description, such as missing error responses, schemas, security or retry protection, and gives the location of each. Please note: Shown on one invented specification with planted gaps, in JSON. A person must still judge what matters.
> 
> Do your API documents contain secrets or personal data?
> 
> If you do not want to hear from us again, just say so and we will stop.

**2027-01-04T12:00:00.000Z, received, lena** [mem_362198cdc921]

> Hello, that is what we are looking for. I am the lead architect. There are no secrets and no personal data in the documents. What does the audit cost?

**2027-01-04T16:00:00.000Z, sent, lena** [9b7e412288d314992fb96d3bf58c6f75bbe811f9]

> Thank you for your message. OpenAPI Specification Readiness Audit, pilot price: USD 350 fixed (One repository or API package, with up to 3 specification documents). Would you want us to write or deploy code for you?

**2027-01-05T09:00:00.000Z, received, lena** [mem_82527e27eaca]

> We write the code ourselves.

**2027-01-05T09:00:00.000Z, sent, lena** [e4d040262cdf566323081aaa9239e467d9b99d66]

> Thank you for your message. Would a call of 30 minutes help? If so, please name a day and a time in UTC.

**2027-01-05T13:00:00.000Z, received, lena** [mem_017e427e8246]

> Yes, let us talk. Monday, 2027-01-11 at 09:00 UTC would suit me.

**2027-01-06T08:00:00.000Z, sent, lena** [73d2afed274c6eb20e3ea13ca41866496a292ae1]

> Your call of 30 minutes with us is booked for Monday 2027-01-11, 09:00 UTC. If that does not suit you any more, just write.

**2027-01-11T11:00:00.000Z, received, lena** [mem_747160e38b77]

> We accept the offer as stated. The audit should cover our bank API.

**2027-01-11T11:00:00.000Z, sent, lena** [338c390c39a8dc8f8371a520aea2444ea4d9bbf7]

> Thank you for your message. If you want to go ahead, please write that you accept the offer as stated, and what the pilot should cover.

**2027-01-11T15:00:00.000Z, received, lena** [mem_95824713e9d3]

> We accept the offer as stated.

**2027-01-12T08:00:00.000Z, sent, lena** [91dca415ae8a1e0c762c75186fe091519d509147]

> Thank you, I have noted that you accept. Nothing is ordered yet, because the owner has to approve each order. What should your pilot cover?

**2027-01-12T12:00:00.000Z, received, lena** [mem_9f8b66094429]

> It is for our bank API.

**2027-01-14T08:00:00.000Z, sent, lena** [5840ec4949883582e4454e8316884c978e21d7e5]

> Thank you for your message. Would an advisory report, reviewed by a person, be useful to you?

**2027-01-14T12:00:00.000Z, received, lena** [mem_e8a864cf23d3]

> Yes, an advisory report is useful to us.

**2027-01-16T08:00:00.000Z, sent, lena** [a2a0219fd9097cae84075e21b7878362a9bb5216]

> Thank you for your message.

**2027-01-18T10:00:00.000Z, sent, lena** [cd07ee1c5c046a5797eae1179bf76b61678e844a]

> Your audit is ordered. Please send us the OpenAPI description in JSON: up to 3 documents, without secrets or personal data.

**2027-01-18T14:00:00.000Z, received, lena** [mem_b2135f146adf]

> Here is the OpenAPI description of our bank API.

**2027-01-18T16:00:00.000Z, sent, lena** [d2a4da24c5f9803ccdcd49a79bd258c04654d9f1]

> Your order is delivered. Please tell us whether it is what you expected.

**2027-01-19T09:00:00.000Z, received, lena** [mem_f9d1e997ca0c]

> Thank you, it has arrived.

**2027-01-20T08:00:00.000Z, sent, lena** [b57ccac8a20c7955eb49a1b64f8ef5fc752251c1]

> Thank you for your message.

**2027-01-21T08:00:00.000Z, sent, lena** [bdbe4dadf7f21c68001ae36a270f151e89d1d5de]

> Thank you for your message.

## Replaced

- **decision our-offer** [mem_a5ad90f8838c v1, confirmed, event mail/mail-002, 2027-01-04], by conversation, recorded 2027-01-04T12:00:00.000Z, replaced by mem_991d4007b051

  > Our offer of spec-readiness-audit 1.1.0: interested, because: "What does the audit cost?"

## Forgotten on request

None.
