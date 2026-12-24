<!-- Written from the memory database. Nothing reads this file back, and an edit is overwritten. -->

# Prospect rookery-labs

**Contact:** no opt-out on record

## What we know

- **listing m-4160555ab94297c3** [mem_c9b2d15b7a9c v1, inferred, event directory/alpha/a-22/8ec3faa37ce3, 2027-01-12], by runtime, recorded 2027-01-12T08:00:00.000Z

  > Rookery Labs (rookery-labs.example), listed in alpha: Rookery Labs builds sensors for barns. 12 engineers. We are planning an integration with a feed supplier, and the API is described in OpenAPI 3.0 with 2 related documents.
- **finding engineers** [mem_33c4345cbeb0 v1, inferred, event directory/alpha/a-22/8ec3faa37ce3, 2027-01-12], by research, recorded 2027-01-12T08:00:00.000Z

  > engineers: 12, because: "12 engineers"
- **finding planned-api-work** [mem_6356577fcc56 v1, inferred, event directory/alpha/a-22/8ec3faa37ce3, 2027-01-12], by research, recorded 2027-01-12T08:00:00.000Z

  > planned-api-work: yes, because: "We are planning an integration with a feed supplier, and the API is described in OpenAPI 3.0 with 2 related documents"
- **finding openapi-description** [mem_3ebd268ab3ab v1, inferred, event directory/alpha/a-22/8ec3faa37ce3, 2027-01-12], by research, recorded 2027-01-12T08:00:00.000Z

  > openapi-description: yes, because: "We are planning an integration with a feed supplier, and the API is described in OpenAPI 3.0 with 2 related documents"
- **finding related-documents** [mem_bfd0cd4c289b v1, inferred, event directory/alpha/a-22/8ec3faa37ce3, 2027-01-12], by research, recorded 2027-01-12T08:00:00.000Z

  > related-documents: 2, because: "We are planning an integration with a feed supplier, and the API is described in OpenAPI 3.0 with 2 related documents"
- **finding documents-with-secrets** [mem_bb464d9784b6 v1, confirmed, event mail/mail-093, 2027-01-13], by conversation, recorded 2027-01-16T08:00:00.000Z

  > documents-with-secrets: no, because: "No, we keep secrets out of our documents"
- **finding wants-code** [mem_3412006a10b9 v1, confirmed, event mail/mail-093, 2027-01-13], by conversation, recorded 2027-01-16T08:00:00.000Z

  > wants-code: no, because: "Our own people build it"
- **fact role** [mem_605e591aec7d v1, inferred, event mail/mail-093, 2027-01-13], by conversation, recorded 2027-01-16T08:00:00.000Z

  > I am the engineering lead
- **decision our-offer** [mem_aa716d474ba2 v2, confirmed, event mail/mail-156, 2027-01-25], by conversation, recorded 2027-01-25T14:00:00.000Z

  > Our offer of spec-readiness-audit 1.1.0: accepted, because: "We accept the offer as stated"
- **finding wants-gap-report** [mem_03ba19bb7898 v1, confirmed, event mail/mail-166, 2027-01-26], by conversation, recorded 2027-01-26T09:00:00.000Z

  > wants-gap-report: yes, because: "We would like to know the gaps before we build"
- **finding accepts-advisory** [mem_dd73a3ecd37f v1, confirmed, event mail/mail-175, 2027-01-27], by conversation, recorded 2027-01-28T08:00:00.000Z

  > accepts-advisory: yes, because: "Yes, an advisory report is useful to us"

## Conversation

**2027-01-13T08:00:00.000Z, sent** [b5e43194f21bad8bf48032b35c3b56ec49700ec0]

> Hello, I am an automated assistant, not a person. I write for a small software business.
> 
> Your entry in a directory says: “We are planning an integration with a feed supplier, and the API is described in OpenAPI 3.0 with 2 related documents”.
> 
> OpenAPI Specification Readiness Audit: A written report on what is missing or unclear in an API specification before a team builds on it.
> 
> OpenAPI Specification Readiness Audit: Finds eight kinds of gap in an OpenAPI 3.x description, such as missing error responses, schemas, security or retry protection, and gives the location of each. Please note: Shown on one invented specification with planted gaps, in JSON. A person must still judge what matters.
> 
> Do your API documents contain secrets or personal data?
> 
> If you do not want to hear from us again, just say so and we will stop.

**2027-01-13T14:00:00.000Z, received, abel** [mem_29ba71e612d5]

> Hello, you wrote to us about our API. I am the engineering lead. No, we keep secrets out of our documents. No, only advice. Our own people build it. How much does it cost?

**2027-01-18T10:00:00.000Z, sent, abel** [5176ab9a2ea4899af14aab0cccbc0756e412fa87]

> Thank you for your message. OpenAPI Specification Readiness Audit, pilot price: USD 350 fixed (One repository or API package, with up to 3 specification documents). If you want to go ahead, please write that you accept the offer as stated, and what the pilot should cover. Would a call of 30 minutes help? If so, please name a day and a time in UTC.

**2027-01-18T16:00:00.000Z, received, abel** [mem_f813f3460675]

> Yes, let us talk. Thursday, 2027-01-21 at 12:00 EAT would suit me.

**2027-01-21T08:00:00.000Z, sent, abel** [0e245f22db6bd86037357151396bda4ae6c04a1a]

> Thank you for your message. Would a call of 30 minutes help? If so, please name a day and a time in UTC.

**2027-01-21T15:00:00.000Z, received, abel** [mem_232735b50e22]

> Yes, let us talk. Monday, 2027-01-25 at 12:00 UTC would suit me.

**2027-01-23T08:00:00.000Z, sent, abel** [0b4b87e26ee28a4d7bf65bac02abf1791eae88f0]

> Your call of 30 minutes with us is booked for Monday 2027-01-25, 12:00 UTC. If that does not suit you any more, just write.

**2027-01-25T14:00:00.000Z, received, abel** [mem_409ccf7a8791]

> We accept the offer as stated. The audit should cover our barn API.

**2027-01-25T14:00:00.000Z, sent, abel** [5bcfc12b98ea747fc5900c91c8b10b72c5848eb2]

> Thank you, I have noted that you accept. Nothing is ordered yet, because the owner has to approve each order. Would you like a report on the gaps in your specification before you build?

**2027-01-26T09:00:00.000Z, received, abel** [mem_1d594318c6a2]

> We would like to know the gaps before we build.

**2027-01-27T08:00:00.000Z, sent, abel** [ce83ee65156856482b8ac65de90f5b5464235a12]

> Thank you for your message. Would an advisory report, reviewed by a person, be useful to you?

**2027-01-27T14:00:00.000Z, received, abel** [mem_9d8df6d09517]

> Yes, an advisory report is useful to us.

**2027-01-28T08:00:00.000Z, sent, abel** [679db0d861bc1a36e0484497b7db4c4e438b95ec]

> Thank you for your message.

**2027-01-28T10:00:00.000Z, sent, abel** [c612af94b70be476ea852da3c1d5dee2893c9314]

> Your audit is ordered. Please send us the OpenAPI description in JSON: up to 3 documents, without secrets or personal data.

**2027-01-28T16:00:00.000Z, received, abel** [mem_3d21cf91c342]

> Here is the OpenAPI description of our barn API.

**2027-01-29T08:00:00.000Z, sent, abel** [e28031035a3ef98743c305f0be216f3669e9a581]

> Thank you for your message.

**2027-01-29T10:00:00.000Z, sent, abel** [3069cc7bfd556889f7acda79972cf41f890fffb0]

> Your order is delivered. Please tell us whether it is what you expected.

**2027-01-29T16:00:00.000Z, received, abel** [mem_55fe5b08becc]

> Thank you, it has arrived.

**2027-01-30T08:00:00.000Z, sent, abel** [c33ebed4d6983620412f78a0b93f03ee60f20009]

> Thank you for your message.

## Replaced

- **decision our-offer** [mem_f1711a009906 v1, confirmed, event mail/mail-093, 2027-01-13], by conversation, recorded 2027-01-16T08:00:00.000Z, replaced by mem_aa716d474ba2

  > Our offer of spec-readiness-audit 1.1.0: interested, because: "How much does it cost?"

## Forgotten on request

None.
