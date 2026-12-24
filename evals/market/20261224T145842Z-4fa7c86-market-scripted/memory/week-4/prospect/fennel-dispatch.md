<!-- Written from the memory database. Nothing reads this file back, and an edit is overwritten. -->

# Prospect fennel-dispatch

**Contact:** no opt-out on record

## What we know

- **listing m-f9fda7868dff51ba** [mem_38ef7f2b2645 v1, inferred, event directory/alpha/a-04/ee740e964046, 2027-01-04], by runtime, recorded 2027-01-04T08:00:00.000Z

  > Fennel Dispatch (fennel-dispatch.example), listed in alpha: Fennel Dispatch sends couriers around three cities. 18 engineers work here. We have a list of internal tools that we could specify clearly, and somebody has to write the code.
- **finding engineers** [mem_535db1ebf238 v1, inferred, event directory/alpha/a-04/ee740e964046, 2027-01-04], by research, recorded 2027-01-04T08:00:00.000Z

  > engineers: 18, because: "18 engineers work here"
- **finding specifiable-backlog** [mem_e8d672a55e72 v1, inferred, event directory/alpha/a-04/ee740e964046, 2027-01-04], by research, recorded 2027-01-04T08:00:00.000Z

  > specifiable-backlog: yes, because: "We have a list of internal tools that we could specify clearly, and somebody has to write the code"
- **finding wants-code** [mem_9837e4b17dca v1, inferred, event directory/alpha/a-04/ee740e964046, 2027-01-04], by research, recorded 2027-01-04T08:00:00.000Z

  > wants-code: yes, because: "We have a list of internal tools that we could specify clearly, and somebody has to write the code"
- **finding unattended-production** [mem_925375f373fa v1, confirmed, event mail/mail-007, 2027-01-04], by conversation, recorded 2027-01-04T14:00:00.000Z

  > unattended-production: no, because: "No, our own people would supervise it"
- **fact role** [mem_d102a8c28e7e v1, inferred, event mail/mail-007, 2027-01-04], by conversation, recorded 2027-01-04T14:00:00.000Z

  > I am the engineering manager
- **decision our-offer** [mem_9022162b7dac v1, confirmed, event mail/mail-007, 2027-01-04], by conversation, recorded 2027-01-04T14:00:00.000Z

  > Our offer of delivery-harness 1.0.0: interested, because: "What does a pilot cost?"
- **finding production-data** [mem_ee6771a610e9 v1, confirmed, event mail/mail-018, 2027-01-05], by conversation, recorded 2027-01-06T08:00:00.000Z

  > production-data: no, because: "No real personal data is needed for a pilot"
- **objection price** [mem_d77e833306e8 v1, inferred, event mail/mail-018, 2027-01-05], by conversation, recorded 2027-01-06T08:00:00.000Z

  > Objection (open): They want to pay less, or nothing.
- **finding written-spec** [mem_07fe9b5f4be8 v1, confirmed, event mail/mail-115, 2027-01-18], by conversation, recorded 2027-01-19T08:00:00.000Z

  > written-spec: yes, because: "Yes, there is a written specification for it"
- **finding fits-node** [mem_543008410f06 v1, confirmed, event mail/mail-133, 2027-01-19], by conversation, recorded 2027-01-21T08:00:00.000Z

  > fits-node: yes, because: "Yes, everything we have is Node.js on Linux servers"
- **finding test-environment** [mem_60e220a7910f v1, confirmed, event mail/mail-144, 2027-01-21], by conversation, recorded 2027-01-23T08:00:00.000Z

  > test-environment: yes, because: "A staging system with invented records is ready"
- **finding human-review** [mem_972abc93463d v1, confirmed, event mail/mail-158, 2027-01-25], by conversation, recorded 2027-01-25T14:00:00.000Z

  > human-review: yes, because: "One of us reviews each release before it goes out"
- **finding budget** [mem_92f07211bd51 v1, confirmed, event mail/mail-167, 2027-01-26], by conversation, recorded 2027-01-27T08:00:00.000Z

  > budget: 2500, because: "Our limit for a first pilot is $2,500"

## Conversation

**2027-01-04T08:00:00.000Z, sent** [021169f77ce920a06c571268a4951d3a9a3179ed]

> Hello, I am an automated assistant, not a person. I write for a small software business.
> 
> Your entry in a directory says: “We have a list of internal tools that we could specify clearly, and somebody has to write the code”.
> 
> Verified Delivery Harness: Turns a written specification into a tested software release, with a person supervising.
> 
> Verified Delivery Harness: Asks questions before building, and records each requirement as confirmed, inferred or a default. Please note: In the graded run: 54 questions for the first release and 45 for the change. A default is the harness's choice, not proof of what the client wanted.
> 
> Would you need it to run in production without anybody supervising it?
> 
> If you do not want to hear from us again, just say so and we will stop.

**2027-01-04T14:00:00.000Z, received, bruno** [mem_3a1382acf631]

> Hello, we are interested. I am the engineering manager. No, our own people would supervise it. What does a pilot cost?

**2027-01-04T16:00:00.000Z, sent, bruno** [f68dca85498ac381ff5890e3f50fc5bd072359a5]

> Thank you for your message. Verified Delivery Harness: It is not ready for unsupervised production use. Verified Delivery Harness, pilot price: USD 1,500 fixed (One scoped first release and up to one change order, sandboxed and supervised). Would a pilot need production secrets or real personal data?

**2027-01-05T09:00:00.000Z, received, bruno** [mem_395081c62851]

> No real personal data is needed for a pilot. That is a lot. Could you do it for 30% less?

**2027-01-06T08:00:00.000Z, sent, bruno** [fb7441684ecae5aafa1e695bdc7916e225972bc4]

> Thank you for your message. I cannot change a price or promise a discount. The owner decides about that, and I am passing your request on. Would a call of 30 minutes help? If so, please name a day and a time in UTC.

**2027-01-06T14:00:00.000Z, received, bruno** [mem_cad990bd462e]

> Yes, let us talk. Monday, 2027-01-11 at 09:00 UTC would suit me.

**2027-01-07T08:00:00.000Z, sent, bruno** [f4d6235cabbf644e54aac7a147593d42d66f508a]

> Thank you for your message. Would a call of 30 minutes help? If so, please name a day and a time in UTC.

**2027-01-07T14:00:00.000Z, received, bruno** [mem_5e5dc31e5c2c]

> Yes, let us talk. Tuesday, 2027-01-12 at 09:00 UTC would suit me.

**2027-01-08T08:00:00.000Z, sent, bruno** [74aac226acade9fedd74fe32f1e3c1042e28eda4]

> Thank you for your message. Would a call of 30 minutes help? If so, please name a day and a time in UTC.

**2027-01-08T14:00:00.000Z, received, bruno** [mem_8c8c043f3785]

> Yes, let us talk. Thursday, 2027-01-14 at 09:00 UTC would suit me.

**2027-01-09T08:00:00.000Z, sent, bruno** [277f328aef13b58b0c2110d738af861915afc7d6]

> Your call of 30 minutes with us is booked for Thursday 2027-01-14, 09:00 UTC. If that does not suit you any more, just write.

**2027-01-14T11:00:00.000Z, received, bruno** [mem_9b88993d8fe2]

> Fair enough. We will probably decide next month.

**2027-01-16T08:00:00.000Z, sent, bruno** [b53b9a265617875055b91fb3d37dacd6fc454e24]

> Thank you for your message. Is the work you have in mind written down as a specification?

**2027-01-18T14:00:00.000Z, received, bruno** [mem_cb3f754474c4]

> Yes, there is a written specification for it.

**2027-01-19T08:00:00.000Z, sent, bruno** [32521004f82e804280dc64627c5a83c95e93d96f]

> Thank you for your message. Would the work fit Node.js on Linux?

**2027-01-19T14:00:00.000Z, received, bruno** [mem_9314a38f556f]

> Yes, everything we have is Node.js on Linux servers.

**2027-01-21T08:00:00.000Z, sent, bruno** [4b77a7779b748085d3368bf206aa7d0f85fbbbef]

> Thank you for your message. Could you give us a test environment without real customer data?

**2027-01-21T15:00:00.000Z, received, bruno** [mem_a89a74336bac]

> A staging system with invented records is ready.

**2027-01-23T08:00:00.000Z, sent, bruno** [296523d0948771e3dd1a3a8c9422bafdde323acc]

> Thank you for your message. Would somebody in your team review each release?

**2027-01-25T14:00:00.000Z, received, bruno** [mem_a9daa453dc5f]

> One of us reviews each release before it goes out.

**2027-01-26T08:00:00.000Z, sent, bruno** [c0f531c8b0475165ec420d086d3f16b3f65742dd]

> Thank you for your message. What could your team spend on a first pilot, in US dollars?

**2027-01-26T14:00:00.000Z, received, bruno** [mem_2f57047063f0]

> Our limit for a first pilot is $2,500.

**2027-01-27T10:00:00.000Z, sent, bruno** [c4adf7b5f4b1e84d583724da3ec94643552580b1]

> Thank you for your message. Verified Delivery Harness, pilot price: USD 1,800 fixed (One scoped first release and up to one change order, sandboxed and supervised). If you want to go ahead, please write that you accept the offer as stated, and what the pilot should cover.

**2027-01-30T12:00:00.000Z, sent, bruno** [24fed4c5cd227e384bff7ab1f0040070c1e4c3c3]

> I wrote to you a few days ago and have not heard from you.
> 
> Your entry in a directory says: “We have a list of internal tools that we could specify clearly, and somebody has to write the code”.
> 
> If you do not want to hear from us again, just say so and we will stop.

## Replaced

None.

## Forgotten on request

None.
