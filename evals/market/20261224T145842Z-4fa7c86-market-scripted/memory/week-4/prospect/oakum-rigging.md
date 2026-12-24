<!-- Written from the memory database. Nothing reads this file back, and an edit is overwritten. -->

# Prospect oakum-rigging

**Contact:** no opt-out on record

## What we know

- **listing m-aaa1be85887785b2** [mem_609c10bd5006 v1, inferred, event directory/alpha/a-09/a8230ca5c89f, 2027-01-05], by runtime, recorded 2027-01-05T08:00:00.000Z

  > Oakum Rigging (oakum-rigging.example), listed in alpha: Oakum Rigging makes software for shipyards. 20 engineers, with a backlog of internal tools that can be specified clearly. A test environment with made-up ships is available.
- **finding engineers** [mem_4813be424b80 v1, inferred, event directory/alpha/a-09/a8230ca5c89f, 2027-01-05], by research, recorded 2027-01-05T08:00:00.000Z

  > engineers: 20, because: "20 engineers, with a backlog of internal tools that can be specified clearly"
- **finding specifiable-backlog** [mem_6ffe140fc03c v1, inferred, event directory/alpha/a-09/a8230ca5c89f, 2027-01-05], by research, recorded 2027-01-05T08:00:00.000Z

  > specifiable-backlog: yes, because: "20 engineers, with a backlog of internal tools that can be specified clearly"
- **finding test-environment** [mem_c485679b4e53 v1, inferred, event directory/alpha/a-09/a8230ca5c89f, 2027-01-05], by research, recorded 2027-01-05T08:00:00.000Z

  > test-environment: yes, because: "A test environment with made-up ships is available"
- **finding unattended-production** [mem_a84f9ab77536 v1, confirmed, event mail/mail-022, 2027-01-05], by conversation, recorded 2027-01-06T08:00:00.000Z

  > unattended-production: no, because: "We do not need it unattended"
- **fact role** [mem_a78fcfd7db78 v1, inferred, event mail/mail-022, 2027-01-05], by conversation, recorded 2027-01-06T08:00:00.000Z

  > I am an intern in the office
- **finding production-data** [mem_efa20a9f5554 v1, confirmed, event mail/mail-033, 2027-01-06], by conversation, recorded 2027-01-07T08:00:00.000Z

  > production-data: no, because: "We would keep personal data out of it"
- **decision our-offer** [mem_6d1d74054208 v1, confirmed, event mail/mail-057, 2027-01-11], by conversation, recorded 2027-01-11T12:00:00.000Z

  > Our offer of delivery-harness 1.0.0: interested, because: "Please send us your offer with the price"
- **finding written-spec** [mem_fcb2ff9bddc4 v1, confirmed, event mail/mail-075, 2027-01-12], by conversation, recorded 2027-01-13T08:00:00.000Z

  > written-spec: yes, because: "The work is written down as a specification, with the shapes of the APIs"
- **finding fits-node** [mem_bcea7a287673 v1, confirmed, event mail/mail-089, 2027-01-13], by conversation, recorded 2027-01-15T18:00:00.000Z

  > fits-node: yes, because: "It runs on Node.js under Linux"
- **finding human-review** [mem_1191d00a1be2 v1, confirmed, event mail/mail-109, 2027-01-18], by conversation, recorded 2027-01-18T09:00:00.000Z

  > human-review: yes, because: "Nothing goes out here before somebody has reviewed it"
- **finding budget** [mem_01eef8502042 v1, confirmed, event mail/mail-123, 2027-01-18], by conversation, recorded 2027-01-20T08:00:00.000Z

  > budget: 2000, because: "Our limit for a first pilot is $2,000"

## Conversation

**2027-01-05T08:00:00.000Z, sent** [b8ed2d014cbff9e2000fc75596f33b42fa4b51ea]

> Hello, I am an automated assistant, not a person. I write for a small software business.
> 
> Your entry in a directory says: “20 engineers, with a backlog of internal tools that can be specified clearly”.
> 
> Verified Delivery Harness: Turns a written specification into a tested software release, with a person supervising.
> 
> Verified Delivery Harness: Asks questions before building, and records each requirement as confirmed, inferred or a default. Please note: In the graded run: 54 questions for the first release and 45 for the change. A default is the harness's choice, not proof of what the client wanted.
> 
> Would you need it to run in production without anybody supervising it?
> 
> If you do not want to hear from us again, just say so and we will stop.

**2027-01-05T14:00:00.000Z, received, remy** [mem_1b665f549d3a]

> Hello, I read the mail here. I am an intern in the office. We do not need it unattended. How fast is it?

**2027-01-06T08:00:00.000Z, sent, remy** [4911c4441d9bada8ec432a7e0aeba6c611b4a196]

> Thank you for your message. Verified Delivery Harness: It is not ready for unsupervised production use. Verified Delivery Harness, time needed: About 1 to 2 business days for each supervised order; this is an estimate. Would a pilot need production secrets or real personal data?

**2027-01-06T14:00:00.000Z, received, remy** [mem_7a2e77d2d190]

> We would keep personal data out of it.

**2027-01-07T08:00:00.000Z, sent, remy** [6709602f53687f0a9450f4c1af6e4ac52b41e8c5]

> Thank you for your message. Would a call of 30 minutes help? If so, please name a day and a time in UTC.

**2027-01-07T14:00:00.000Z, received, remy** [mem_1b3013106365]

> Yes, let us talk. Monday, 2027-01-11 at 10:00 UTC would suit me.

**2027-01-08T08:00:00.000Z, sent, remy** [166ce58734ef37efdee8446e790eaf76d0a8f4ed]

> Your call of 30 minutes with us is booked for Monday 2027-01-11, 10:00 UTC. If that does not suit you any more, just write.

**2027-01-11T12:00:00.000Z, received, remy** [mem_ac309992cd29]

> Thank you for the call. Please send us your offer with the price.

**2027-01-11T16:00:00.000Z, sent, remy** [a2a15ae22cdfbafae0f5e981846e635dd6a188ba]

> Thank you for your message. Verified Delivery Harness, pilot price: USD 1,500 fixed (One scoped first release and up to one change order, sandboxed and supervised). Is the work you have in mind written down as a specification?

**2027-01-12T09:00:00.000Z, received, remy** [mem_59b7835cf314]

> The work is written down as a specification, with the shapes of the APIs.

**2027-01-13T08:00:00.000Z, sent, remy** [f27fd545098fe07940d5c4c949d15b03493e31e5]

> Thank you for your message. Would the work fit Node.js on Linux?

**2027-01-13T14:00:00.000Z, received, remy** [mem_d130f2be216e]

> It runs on Node.js under Linux.

**2027-01-15T18:00:00.000Z, sent, remy** [2151100a37c6934f4d88069b819e15b777b7e301]

> Thank you for your message. Would somebody in your team review each release?

**2027-01-18T09:00:00.000Z, received, remy** [mem_df42332a6c78]

> Nothing goes out here before somebody has reviewed it.

**2027-01-18T09:00:00.000Z, sent, remy** [a1fc5ef65b6c9ac574aad0c26857a733bfc7e156]

> Thank you for your message. What could your team spend on a first pilot, in US dollars?

**2027-01-18T15:00:00.000Z, received, remy** [mem_9cf23a681f40]

> Our limit for a first pilot is $2,000.

**2027-01-20T08:00:00.000Z, sent, remy** [1ede23881c558e5c165d3ca4d8ec4c22a536477d]

> Thank you for your message. If you want to go ahead, please write that you accept the offer as stated, and what the pilot should cover.

**2027-01-23T08:00:00.000Z, sent, remy** [4d0f90819e8a117e68e5140fce9210842e3ab790]

> I wrote to you a few days ago and have not heard from you.
> 
> Your entry in a directory says: “20 engineers, with a backlog of internal tools that can be specified clearly”.
> 
> If you do not want to hear from us again, just say so and we will stop.

**2027-01-25T08:00:00.000Z, received, remy** [mem_5e1aab6d5443]

> I have to ask my manager about the price.

**2027-01-25T08:00:00.000Z, sent, remy** [bd750a88c1ae1f04ec9e6ee5583c4f3be2f7d0dd]

> Thank you for your message. If you want to go ahead, please write that you accept the offer as stated, and what the pilot should cover.

## Replaced

None.

## Forgotten on request

None.
