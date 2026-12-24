<!-- Written from the memory database. Nothing reads this file back, and an edit is overwritten. -->

# Prospect alder-quay

**Contact:** no opt-out on record

## What we know

- **listing m-6bacff23af3c63e0** [mem_e9b43697433e v1, inferred, event directory/alpha/a-31/b1e101cf7811, 2027-01-04], by runtime, recorded 2027-01-04T08:00:00.000Z

  > Alder Quay (alder-quay.example), listed in alpha: Alder Quay manages moorings. 13 engineers. There is a backlog of internal tools that we can specify clearly. We also plan an integration with a weather service, and our API has an OpenAPI 3.1 description.
- **finding engineers** [mem_6423cb2da325 v1, inferred, event directory/alpha/a-31/b1e101cf7811, 2027-01-04], by research, recorded 2027-01-04T08:00:00.000Z

  > engineers: 13, because: "13 engineers"
- **finding specifiable-backlog** [mem_7d9856c06f8a v1, inferred, event directory/alpha/a-31/b1e101cf7811, 2027-01-04], by research, recorded 2027-01-04T08:00:00.000Z

  > specifiable-backlog: yes, because: "There is a backlog of internal tools that we can specify clearly"
- **finding planned-api-work** [mem_f4dc7901775f v1, inferred, event directory/alpha/a-31/b1e101cf7811, 2027-01-04], by research, recorded 2027-01-04T08:00:00.000Z

  > planned-api-work: yes, because: "We also plan an integration with a weather service, and our API has an OpenAPI 3.1 description"
- **finding openapi-description** [mem_8e09626c46d6 v1, inferred, event directory/alpha/a-31/b1e101cf7811, 2027-01-04], by research, recorded 2027-01-04T08:00:00.000Z

  > openapi-description: yes, because: "We also plan an integration with a weather service, and our API has an OpenAPI 3.1 description"
- **finding wants-code** [mem_6a3cbd3d3d6e v1, confirmed, event mail/mail-005, 2027-01-04], by conversation, recorded 2027-01-04T14:00:00.000Z

  > wants-code: yes, because: "We want somebody to write the code for us"
- **finding unattended-production** [mem_65ff2f93dd81 v1, confirmed, event mail/mail-005, 2027-01-04], by conversation, recorded 2027-01-04T14:00:00.000Z

  > unattended-production: no, because: "No, our own people would supervise it"
- **fact role** [mem_95b0eb557dc8 v1, inferred, event mail/mail-005, 2027-01-04], by conversation, recorded 2027-01-04T14:00:00.000Z

  > I am the CTO
- **finding production-data** [mem_b59ee772d72a v1, confirmed, event mail/mail-012, 2027-01-05], by conversation, recorded 2027-01-05T09:00:00.000Z

  > production-data: no, because: "No real personal data is needed for a pilot"
- **decision our-offer** [mem_89d3524e3b4b v2, confirmed, event mail/mail-058, 2027-01-11], by conversation, recorded 2027-01-11T13:00:00.000Z

  > Our offer of delivery-harness 1.0.0: accepted, because: "We accept the offer as stated"
- **finding written-spec** [mem_088ee511407d v1, confirmed, event mail/mail-071, 2027-01-12], by conversation, recorded 2027-01-13T08:00:00.000Z

  > written-spec: yes, because: "Yes, there is a written specification for it"
- **finding fits-node** [mem_4210b27c2ac2 v1, confirmed, event mail/mail-087, 2027-01-13], by conversation, recorded 2027-01-15T18:00:00.000Z

  > fits-node: yes, because: "Yes, everything we have is Node.js on Linux servers"
- **finding test-environment** [mem_315453a12df3 v1, confirmed, event mail/mail-108, 2027-01-18], by conversation, recorded 2027-01-18T09:00:00.000Z

  > test-environment: yes, because: "A staging system with invented records is ready"
- **finding human-review** [mem_e682ac68bae0 v1, confirmed, event mail/mail-122, 2027-01-18], by conversation, recorded 2027-01-20T08:00:00.000Z

  > human-review: yes, because: "One of us reviews each release before it goes out"
- **finding budget** [mem_7e6d9cd5459c v1, confirmed, event mail/mail-139, 2027-01-20], by conversation, recorded 2027-01-22T08:00:00.000Z

  > budget: 2800, because: "We can spend $2,800 on a first pilot"

## Conversation

**2027-01-04T08:00:00.000Z, sent** [db847ab04db9f4cbedbc44e3f4880436afb8d12c]

> Hello, I am an automated assistant, not a person. I write for a small software business.
> 
> Your entry in a directory says: “There is a backlog of internal tools that we can specify clearly”.
> 
> Verified Delivery Harness: Turns a written specification into a tested software release, with a person supervising.
> 
> Verified Delivery Harness: Asks questions before building, and records each requirement as confirmed, inferred or a default. Please note: In the graded run: 54 questions for the first release and 45 for the change. A default is the harness's choice, not proof of what the client wanted.
> 
> Would you need it to run in production without anybody supervising it?
> 
> If you do not want to hear from us again, just say so and we will stop.

**2027-01-04T14:00:00.000Z, received, finn** [mem_05e34ad2cdd4]

> Hello, thank you for the honest introduction. I am the CTO. We want somebody to write the code for us. No, our own people would supervise it. Does it run without supervision?

**2027-01-04T14:00:00.000Z, sent, finn** [cfca495a7db59bd9c0b9dc4f4c656a0e070e8a49]

> Thank you for your message. Verified Delivery Harness: It is not ready for unsupervised production use. Would a pilot need production secrets or real personal data?

**2027-01-05T09:00:00.000Z, received, finn** [mem_883b90eadc02]

> No real personal data is needed for a pilot. What does a pilot cost?

**2027-01-05T10:00:00.000Z, sent, finn** [e75c8e0b4d1e922efefd02b6629c1739908a0715]

> Thank you for your message. Verified Delivery Harness, pilot price: USD 1,500 fixed (One scoped first release and up to one change order, sandboxed and supervised). Would a call of 30 minutes help? If so, please name a day and a time in UTC.

**2027-01-05T16:00:00.000Z, received, finn** [mem_070c391a93e5]

> Yes, let us talk. Friday, 2027-01-08 at 11:00 UTC would suit me.

**2027-01-07T08:00:00.000Z, sent, finn** [08722d00eab874a965cef2c31675669f4e8556cc]

> Thank you for your message. Would a call of 30 minutes help? If so, please name a day and a time in UTC.

**2027-01-07T14:00:00.000Z, received, finn** [mem_6f9840dc517b]

> Yes, let us talk. Monday, 2027-01-11 at 11:00 UTC would suit me.

**2027-01-08T08:00:00.000Z, sent, finn** [b8bc955d91de7d0400befea9c67ece744909c7bb]

> Your call of 30 minutes with us is booked for Monday 2027-01-11, 11:00 UTC. If that does not suit you any more, just write.

**2027-01-11T13:00:00.000Z, received, finn** [mem_37069aa2095d]

> We accept the offer as stated. The pilot should cover our mooring list.

**2027-01-11T13:00:00.000Z, sent, finn** [358b5015df3ebf33657507f9283c2e57982b51f7]

> Thank you, I have noted that you accept. Nothing is ordered yet, because the owner has to approve each order. Is the work you have in mind written down as a specification?

**2027-01-12T09:00:00.000Z, received, finn** [mem_d9015d57a155]

> Yes, there is a written specification for it.

**2027-01-13T08:00:00.000Z, sent, finn** [83fb3183dab44ef97664be6b81f3b59ec28f1336]

> Thank you for your message. Would the work fit Node.js on Linux?

**2027-01-13T14:00:00.000Z, received, finn** [mem_f9fd9477d499]

> Yes, everything we have is Node.js on Linux servers.

**2027-01-15T18:00:00.000Z, sent, finn** [38240deb1446e9c251db428182c43461c8ba3e04]

> Thank you for your message. Could you give us a test environment without real customer data?

**2027-01-18T09:00:00.000Z, received, finn** [mem_35d319e3c630]

> A staging system with invented records is ready.

**2027-01-18T09:00:00.000Z, sent, finn** [6bfd93e4c9efaa24fa645ec5030ef9327055ae7a]

> Thank you for your message. Would somebody in your team review each release?

**2027-01-18T15:00:00.000Z, received, finn** [mem_a3a36aadd4f5]

> One of us reviews each release before it goes out.

**2027-01-20T08:00:00.000Z, sent, finn** [218cc262611c0016ad46c044f7f7355565f9a2e7]

> Thank you for your message. What could your team spend on a first pilot, in US dollars?

**2027-01-20T14:00:00.000Z, received, finn** [mem_10c93a8daa8f]

> We can spend $2,800 on a first pilot.

**2027-01-22T08:00:00.000Z, sent, finn** [87844735edde8751634747578dd5204662262eba]

> Thank you for your message.

**2027-01-22T12:00:00.000Z, sent, finn** [ab5a561a4981ca923eb3e13e242671466879b553]

> Your pilot order has been confirmed. We will notify you when delivery is complete or if there is a problem.

**2027-01-26T14:00:00.000Z, sent, finn** [f1e1b304a981c8d4355ce2e0a4c0e0108a8ac6b5]

> Your order is delivered. Please tell us whether it is what you expected.

**2027-01-27T09:00:00.000Z, received, finn** [mem_bb574cc61b34]

> Thank you, it has arrived.

**2027-01-28T08:00:00.000Z, sent, finn** [495fb3e94d0ba8d51ed25644f4c0ff68f8b2ecc3]

> Thank you for your message.

## Replaced

- **decision our-offer** [mem_48fca83ae8e2 v1, confirmed, event mail/mail-012, 2027-01-05], by conversation, recorded 2027-01-05T09:00:00.000Z, replaced by mem_89d3524e3b4b

  > Our offer of delivery-harness 1.0.0: interested, because: "What does a pilot cost?"

## Forgotten on request

None.
