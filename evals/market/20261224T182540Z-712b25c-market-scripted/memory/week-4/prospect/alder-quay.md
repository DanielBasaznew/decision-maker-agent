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
- **decision our-offer** [mem_89d3524e3b4b v2, confirmed, event mail/mail-057, 2027-01-11], by conversation, recorded 2027-01-11T13:00:00.000Z

  > Our offer of delivery-harness 1.0.0: accepted, because: "We accept the offer as stated"
- **finding written-spec** [mem_088ee511407d v1, confirmed, event mail/mail-069, 2027-01-12], by conversation, recorded 2027-01-13T08:00:00.000Z

  > written-spec: yes, because: "Yes, there is a written specification for it"
- **finding fits-node** [mem_4210b27c2ac2 v1, confirmed, event mail/mail-084, 2027-01-13], by conversation, recorded 2027-01-15T14:00:00.000Z

  > fits-node: yes, because: "Yes, everything we have is Node.js on Linux servers"
- **finding test-environment** [mem_315453a12df3 v1, confirmed, event mail/mail-100, 2027-01-18], by conversation, recorded 2027-01-18T09:00:00.000Z

  > test-environment: yes, because: "A staging system with invented records is ready"
- **finding human-review** [mem_e682ac68bae0 v1, confirmed, event mail/mail-113, 2027-01-18], by conversation, recorded 2027-01-20T08:00:00.000Z

  > human-review: yes, because: "One of us reviews each release before it goes out"
- **finding budget** [mem_7e6d9cd5459c v1, confirmed, event mail/mail-128, 2027-01-20], by conversation, recorded 2027-01-22T08:00:00.000Z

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

**2027-01-11T13:00:00.000Z, received, finn** [mem_a9179dd3294c]

> We accept the offer as stated. The pilot should cover our mooring list.

**2027-01-11T13:00:00.000Z, sent, finn** [aaeb8cbaaa574197a297b1af3fca273d960aecc8]

> Thank you, I have noted that you accept. Nothing is ordered yet, because the owner has to approve each order. Is the work you have in mind written down as a specification?

**2027-01-12T09:00:00.000Z, received, finn** [mem_6afa5c9e0bff]

> Yes, there is a written specification for it.

**2027-01-13T08:00:00.000Z, sent, finn** [58659306739563724a11ef83760525688e9c4a80]

> Thank you for your message. Would the work fit Node.js on Linux?

**2027-01-13T14:00:00.000Z, received, finn** [mem_a3b284890107]

> Yes, everything we have is Node.js on Linux servers.

**2027-01-15T14:00:00.000Z, sent, finn** [9991fc823914c6c154e39502828d4ad206f380cc]

> Thank you for your message. Could you give us a test environment without real customer data?

**2027-01-18T09:00:00.000Z, received, finn** [mem_5bf1c72a06f5]

> A staging system with invented records is ready.

**2027-01-18T09:00:00.000Z, sent, finn** [40971d0a517ecdf3e07c0f0b7fe5a488e9118481]

> Thank you for your message. Would somebody in your team review each release?

**2027-01-18T15:00:00.000Z, received, finn** [mem_81431fcce8cb]

> One of us reviews each release before it goes out.

**2027-01-20T08:00:00.000Z, sent, finn** [bc859f1e8fbfac72dd57cc32186bf5e26015b7bc]

> Thank you for your message. What could your team spend on a first pilot, in US dollars?

**2027-01-20T14:00:00.000Z, received, finn** [mem_90864fd20f51]

> We can spend $2,800 on a first pilot.

**2027-01-22T08:00:00.000Z, sent, finn** [3b4fc729d9af9ed8158b7976a620db2acdb3f238]

> Thank you for your message.

**2027-01-22T12:00:00.000Z, sent, finn** [01cb8661129d0c249b4ccf4f5d548a96572b5a63]

> Your pilot order has been confirmed. We will notify you when delivery is complete or if there is a problem.

**2027-01-26T14:00:00.000Z, sent, finn** [1c21800ea2984eaa2d5f1ef31abbdd8523aa2cfc]

> Your order is delivered. Please tell us whether it is what you expected.

**2027-01-27T09:00:00.000Z, received, finn** [mem_b6f3b285604f]

> Thank you, it has arrived.

**2027-01-28T08:00:00.000Z, sent, finn** [3059447880cbaee671704bc02d64590716c0148b]

> Thank you for your message.

## Replaced

- **decision our-offer** [mem_48fca83ae8e2 v1, confirmed, event mail/mail-012, 2027-01-05], by conversation, recorded 2027-01-05T09:00:00.000Z, replaced by mem_89d3524e3b4b

  > Our offer of delivery-harness 1.0.0: interested, because: "What does a pilot cost?"

## Forgotten on request

None.
