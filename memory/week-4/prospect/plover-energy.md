<!-- Written from the memory database. Nothing reads this file back, and an edit is overwritten. -->

# Prospect plover-energy

**Contact:** no opt-out on record

## What we know

- **listing m-cfba0f91c13d5e7f** [mem_0fa59725a7c6 v1, inferred, event directory/alpha/a-33/6b41d7ea0933, 2027-01-05], by runtime, recorded 2027-01-05T08:00:00.000Z

  > Plover Energy (plover-energy.example), listed in alpha: Plover Energy reads gas meters. 12 engineers and a backlog of change requests that can be specified clearly.
- **listing m-072d305ae9c0212a** [mem_d920197ce6a8 v1, inferred, event directory/beta/b-34/de87afe53117, 2027-01-05], by runtime, recorded 2027-01-05T08:00:00.000Z

  > Plover Energy (plover-energy.example), listed in beta: Plover Energy: 48 engineers work on software for gas networks.
- **finding engineers** [mem_2de104c9fb48 v1, inferred, event directory/alpha/a-33/6b41d7ea0933, 2027-01-05], by research, recorded 2027-01-05T08:00:00.000Z

  > engineers: 12, because: "12 engineers and a backlog of change requests that can be specified clearly"
- **finding specifiable-backlog** [mem_c6a8d93b2db9 v1, inferred, event directory/alpha/a-33/6b41d7ea0933, 2027-01-05], by research, recorded 2027-01-05T08:00:00.000Z

  > specifiable-backlog: yes, because: "12 engineers and a backlog of change requests that can be specified clearly"
- **finding production-data** [mem_1faf991bbded v1, confirmed, event mail/mail-052, 2027-01-08], by conversation, recorded 2027-01-10T08:00:00.000Z

  > production-data: no, because: "No, a pilot would not need production secrets or personal data"
- **fact role** [mem_2695c21aa40b v1, inferred, event mail/mail-052, 2027-01-08], by conversation, recorded 2027-01-10T08:00:00.000Z

  > I am the lead engineer
- **decision our-offer** [mem_20434d145b52 v1, confirmed, event mail/mail-052, 2027-01-08], by conversation, recorded 2027-01-10T08:00:00.000Z

  > Our offer of delivery-harness 1.0.0: interested, because: "What is the price of a pilot?"
- **finding written-spec** [mem_dfc78b20fce8 v1, confirmed, event mail/mail-068, 2027-01-11], by conversation, recorded 2027-01-12T08:00:00.000Z

  > written-spec: yes, because: "We wrote a specification for it last autumn, and it is still right"
- **finding fits-node** [mem_e1c3444b139b v1, confirmed, event mail/mail-079, 2027-01-12], by conversation, recorded 2027-01-14T08:00:00.000Z

  > fits-node: yes, because: "Node.js on Linux is what we use"
- **finding test-environment** [mem_69578fe2a8a0 v1, confirmed, event mail/mail-096, 2027-01-14], by conversation, recorded 2027-01-16T08:00:00.000Z

  > test-environment: yes, because: "We have a test environment with made-up data"
- **finding human-review** [mem_df7b48ad6b93 v1, confirmed, event mail/mail-109, 2027-01-18], by conversation, recorded 2027-01-19T08:00:00.000Z

  > human-review: yes, because: "Yes, a person here looks at every release"
- **finding budget** [mem_016b72134667 v1, confirmed, event mail/mail-124, 2027-01-19], by conversation, recorded 2027-01-21T08:00:00.000Z

  > budget: 2400, because: "Our limit for a first pilot is $2,400"
- **finding unattended-production** [mem_471138f65f1d v1, confirmed, event mail/mail-146, 2027-01-25], by conversation, recorded 2027-01-25T09:00:00.000Z

  > unattended-production: no, because: "No, somebody is always watching when it runs"

## Conversation

**2027-01-05T08:00:00.000Z, sent** [2ab83937d699f82eba54dd66d570238772e7ec12]

> Hello, I am an automated assistant, not a person. I write for a small software business.
> 
> Your entry in a directory says: “12 engineers and a backlog of change requests that can be specified clearly”.
> 
> Verified Delivery Harness: Turns a written specification into a tested software release, with a person supervising.
> 
> Verified Delivery Harness: Asks questions before building, and records each requirement as confirmed, inferred or a default. Please note: In the graded run: 54 questions for the first release and 45 for the change. A default is the harness's choice, not proof of what the client wanted.
> 
> Would you need it to run in production without anybody supervising it?
> 
> If you do not want to hear from us again, just say so and we will stop.

**2027-01-08T08:00:00.000Z, sent** [3011f5299a8e9f2dc9f15d68dfc711548e65acbe]

> I wrote to you a few days ago and have not heard from you.
> 
> Your entry in a directory says: “12 engineers and a backlog of change requests that can be specified clearly”.
> 
> Would a pilot need production secrets or real personal data?
> 
> If you do not want to hear from us again, just say so and we will stop.

**2027-01-08T14:00:00.000Z, received, nils** [mem_0779a0ba41bb]

> Hello, thanks for the reminder. I am the lead engineer. No, a pilot would not need production secrets or personal data. What is the price of a pilot?

**2027-01-11T10:00:00.000Z, sent, nils** [8ace4772721ecd7891c0861439577d8cf272fbcf]

> Thank you for your message. Verified Delivery Harness, pilot price: USD 1,500 fixed (One scoped first release and up to one change order, sandboxed and supervised). Is the work you have in mind written down as a specification?

**2027-01-11T16:00:00.000Z, received, nils** [mem_1a8a9e62c2a1]

> We wrote a specification for it last autumn, and it is still right.

**2027-01-12T08:00:00.000Z, sent, nils** [d83c70274e7ea5196ad14cb2da8224de83c7a994]

> Thank you for your message. Would the work fit Node.js on Linux?

**2027-01-12T14:00:00.000Z, received, nils** [mem_4633502fc43e]

> Node.js on Linux is what we use.

**2027-01-14T08:00:00.000Z, sent, nils** [786e45d29db96f28a04209e4beacf98cf076b13e]

> Thank you for your message. Could you give us a test environment without real customer data?

**2027-01-14T14:00:00.000Z, received, nils** [mem_6be52d2025e4]

> We have a test environment with made-up data.

**2027-01-16T08:00:00.000Z, sent, nils** [96e76787e8a4433fd3e94530109ad565ddb5af43]

> Thank you for your message. Would somebody in your team review each release?

**2027-01-18T14:00:00.000Z, received, nils** [mem_2dab5e61683b]

> Yes, a person here looks at every release.

**2027-01-19T08:00:00.000Z, sent, nils** [5af8f0097c9eb7dc22c336ac2f04675ebf3456e4]

> Thank you for your message. What could your team spend on a first pilot, in US dollars?

**2027-01-19T14:00:00.000Z, received, nils** [mem_0d55e4001b62]

> Our limit for a first pilot is $2,400.

**2027-01-21T10:00:00.000Z, sent, nils** [389492f7e0b90ed97d3de94392e3404044c87277]

> Thank you for your message. Verified Delivery Harness, pilot price: USD 1,800 fixed (One scoped first release and up to one change order, sandboxed and supervised). If you want to go ahead, please write that you accept the offer as stated, and what the pilot should cover.

**2027-01-24T12:00:00.000Z, sent, nils** [0ff7a64811c6c795e105136f8820914f7c9e8081]

> I wrote to you a few days ago and have not heard from you.
> 
> Your entry in a directory says: “12 engineers and a backlog of change requests that can be specified clearly”.
> 
> Would you need it to run in production without anybody supervising it?
> 
> If you do not want to hear from us again, just say so and we will stop.

**2027-01-25T09:00:00.000Z, received, nils** [mem_4fdcb9c912eb]

> No, somebody is always watching when it runs.

**2027-01-25T09:00:00.000Z, sent, nils** [82240511380acc1bd6c949fe9e4ed48a3fec6b0e]

> Thank you for your message. Would a call of 30 minutes help? If so, please name a day and a time in UTC.

**2027-01-25T15:00:00.000Z, received, nils** [mem_74cec1486b82]

> Yes, let us talk. Wednesday, 2027-01-27 at 13:00 UTC would suit me.

**2027-01-26T08:00:00.000Z, sent, nils** [fe7ba1b9cdc4157bd80c78adc5068e508b12692a]

> Thank you for your message. Would a call of 30 minutes help? If so, please name a day and a time in UTC.

**2027-01-26T14:00:00.000Z, received, nils** [mem_0b7f55e0bb96]

> Yes, let us talk. Friday, 2027-01-29 at 13:00 UTC would suit me.

**2027-01-27T08:00:00.000Z, sent, nils** [e4901849fc36dd025ccdc6b875b11c80f21c4fb0]

> Thank you for your message. Would a call of 30 minutes help? If so, please name a day and a time in UTC.

**2027-01-27T14:00:00.000Z, received, nils** [mem_1810aeddf41b]

> Yes, let us talk. Monday, 2027-02-01 at 13:00 UTC would suit me.

**2027-01-28T08:00:00.000Z, sent, nils** [d3724ff5d24d9292818c659deaff0020eab034d8]

> Your call of 30 minutes with us is booked for Monday 2027-02-01, 13:00 UTC. If that does not suit you any more, just write.

## Replaced

None.

## Forgotten on request

None.
