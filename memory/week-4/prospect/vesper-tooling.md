<!-- Written from the memory database. Nothing reads this file back, and an edit is overwritten. -->

# Prospect vesper-tooling

**Contact:** no opt-out on record

## What we know

- **listing m-c371fd390a0dd47d** [mem_53a4a52d2c0f v1, inferred, event directory/alpha/a-11/bc95255c534a, 2027-01-18], by runtime, recorded 2027-01-18T08:00:00.000Z

  > Vesper Tooling (vesper-tooling.example), listed in alpha: Vesper Tooling rents machines to workshops. 10 engineers. Our backlog of change requests can be specified clearly, and we want somebody to build them.
- **finding engineers** [mem_a285e25e8a29 v1, inferred, event directory/alpha/a-11/bc95255c534a, 2027-01-18], by research, recorded 2027-01-18T08:00:00.000Z

  > engineers: 10, because: "10 engineers"
- **finding specifiable-backlog** [mem_3bba92e92e97 v1, inferred, event directory/alpha/a-11/bc95255c534a, 2027-01-18], by research, recorded 2027-01-18T08:00:00.000Z

  > specifiable-backlog: yes, because: "Our backlog of change requests can be specified clearly, and we want somebody to build them"
- **finding wants-code** [mem_271d3522c2f0 v1, inferred, event directory/alpha/a-11/bc95255c534a, 2027-01-18], by research, recorded 2027-01-18T08:00:00.000Z

  > wants-code: yes, because: "Our backlog of change requests can be specified clearly, and we want somebody to build them"
- **finding production-data** [mem_e2527689e531 v1, confirmed, event mail/mail-135, 2027-01-21], by conversation, recorded 2027-01-22T08:00:00.000Z

  > production-data: no, because: "We would keep personal data out of it"
- **fact role** [mem_03f685318d8a v1, inferred, event mail/mail-135, 2027-01-21], by conversation, recorded 2027-01-22T08:00:00.000Z

  > I am responsible for engineering
- **decision our-offer** [mem_fb013e4e7baa v1, confirmed, event mail/mail-135, 2027-01-21], by conversation, recorded 2027-01-22T08:00:00.000Z

  > Our offer of delivery-harness 1.1.0: interested, because: "What does it cost?"
- **finding written-spec** [mem_e2b3f3ac1a51 v1, confirmed, event mail/mail-154, 2027-01-25], by conversation, recorded 2027-01-26T08:00:00.000Z

  > written-spec: yes, because: "The work is written down as a specification, with the shapes of the APIs"
- **finding fits-node** [mem_b7e8d3d7422c v1, confirmed, event mail/mail-161, 2027-01-26], by conversation, recorded 2027-01-27T08:00:00.000Z

  > fits-node: yes, because: "It runs on Node.js under Linux"
- **finding test-environment** [mem_433ff7eebb74 v1, confirmed, event mail/mail-171, 2027-01-27], by conversation, recorded 2027-01-28T08:00:00.000Z

  > test-environment: yes, because: "Yes, you would get a sandbox without real customer data"
- **finding human-review** [mem_7527c8ef4add v1, confirmed, event mail/mail-177, 2027-01-28], by conversation, recorded 2027-01-29T08:00:00.000Z

  > human-review: yes, because: "Nothing goes out here before somebody has reviewed it"
- **finding budget** [mem_5ce88c4b3d52 v1, confirmed, event mail/mail-182, 2027-01-29], by conversation, recorded 2027-01-30T08:00:00.000Z

  > budget: 2200, because: "Our limit for a first pilot is $2,200"

## Conversation

**2027-01-18T08:00:00.000Z, sent** [9e709ae417ee25d190bb78644344ddfafa724318]

> Hello, I am an automated assistant, not a person. I write for a small software business.
> 
> Your entry in a directory says: “Our backlog of change requests can be specified clearly, and we want somebody to build them”.
> 
> Verified Delivery Harness: Turns a written specification into a tested software release, with a person supervising.
> 
> Verified Delivery Harness: Asks questions before building, and records each requirement as confirmed, inferred or a default. Please note: In the graded run: 54 questions for the first release and 45 for the change. A default is the harness's choice, not proof of what the client wanted.
> 
> Would you need it to run in production without anybody supervising it?
> 
> If you do not want to hear from us again, just say so and we will stop.

**2027-01-21T08:00:00.000Z, sent** [592d89cc236a00a3c5f7ab194becec51993df371]

> I wrote to you a few days ago and have not heard from you.
> 
> Your entry in a directory says: “Our backlog of change requests can be specified clearly, and we want somebody to build them”.
> 
> Would a pilot need production secrets or real personal data?
> 
> If you do not want to hear from us again, just say so and we will stop.

**2027-01-21T15:00:00.000Z, received, mika** [mem_16bb2cc4b0de]

> Hello. I am responsible for engineering. We would keep personal data out of it. What does it cost?

**2027-01-25T10:00:00.000Z, sent, mika** [68b33ee604b72c57a3f66d2ae1432ac74e10eaaa]

> Thank you for your message. Verified Delivery Harness, pilot price: USD 1,800 fixed (One scoped first release and up to one change order, sandboxed and supervised). If you want to go ahead, please write that you accept the offer as stated, and what the pilot should cover. Is the work you have in mind written down as a specification?

**2027-01-25T16:00:00.000Z, received, mika** [mem_1be86519ecdf]

> The work is written down as a specification, with the shapes of the APIs. Where does it fail?

**2027-01-26T08:00:00.000Z, sent, mika** [fc94d0e305189d198c94b1fd41087f106f4f46d3]

> Thank you for your message. Verified Delivery Harness: In the graded run, 9 of 42 business cases were wrong, about 1 in 5. Verified Delivery Harness: Its checks caught 6 of 10 planted bugs. Would the work fit Node.js on Linux?

**2027-01-26T14:00:00.000Z, received, mika** [mem_836fdcc61d9a]

> It runs on Node.js under Linux.

**2027-01-27T08:00:00.000Z, sent, mika** [b2b69718761804c54935d791ac66d1c220f7733e]

> Thank you for your message. Could you give us a test environment without real customer data?

**2027-01-27T14:00:00.000Z, received, mika** [mem_a70c2f03d24a]

> Yes, you would get a sandbox without real customer data.

**2027-01-28T08:00:00.000Z, sent, mika** [b87a6877e3b4a0d47c50aabc8deb5b2c7acc2ec3]

> Thank you for your message. Would somebody in your team review each release?

**2027-01-28T14:00:00.000Z, received, mika** [mem_fc256fbe1bd1]

> Nothing goes out here before somebody has reviewed it.

**2027-01-29T08:00:00.000Z, sent, mika** [f33c3b03573bb5757c8f1d5abdfdd1940ac0f098]

> Thank you for your message. What could your team spend on a first pilot, in US dollars?

**2027-01-29T14:00:00.000Z, received, mika** [mem_d167d061626d]

> Our limit for a first pilot is $2,200.

**2027-01-30T08:00:00.000Z, sent, mika** [65c85d9f1978884898b84cec4243e1cfae9fe136]

> Thank you for your message. If you want to go ahead, please write that you accept the offer as stated, and what the pilot should cover.

## Replaced

None.

## Forgotten on request

None.
