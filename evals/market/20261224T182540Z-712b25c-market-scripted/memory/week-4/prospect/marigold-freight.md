<!-- Written from the memory database. Nothing reads this file back, and an edit is overwritten. -->

# Prospect marigold-freight

**Contact:** no opt-out on record

## What we know

- **listing m-26478c6a3e60b3b8** [mem_6055e290827c v1, inferred, event directory/alpha/a-40/175a2c8937ea, 2027-01-13], by runtime, recorded 2027-01-13T08:00:00.000Z

  > Marigold Freight (marigold-freight.example), listed in alpha: Marigold Freight sends flowers by air. 16 engineers. Our backlog of internal tools can be specified clearly.
- **finding engineers** [mem_0681518ad12a v1, inferred, event directory/alpha/a-40/175a2c8937ea, 2027-01-13], by research, recorded 2027-01-13T08:00:00.000Z

  > engineers: 16, because: "16 engineers"
- **finding specifiable-backlog** [mem_264b613b8cbf v1, inferred, event directory/alpha/a-40/175a2c8937ea, 2027-01-13], by research, recorded 2027-01-13T08:00:00.000Z

  > specifiable-backlog: yes, because: "Our backlog of internal tools can be specified clearly"
- **finding production-data** [mem_06b08730ff6c v1, confirmed, event mail/mail-130, 2027-01-20], by conversation, recorded 2027-01-22T08:00:00.000Z

  > production-data: no, because: "We would keep personal data out of it"
- **fact role** [mem_86afc54ac924 v1, inferred, event mail/mail-130, 2027-01-20], by conversation, recorded 2027-01-22T08:00:00.000Z

  > I am the operations director
- **finding written-spec** [mem_d0541eb87206 v1, confirmed, event mail/mail-141, 2027-01-22], by conversation, recorded 2027-01-23T08:00:00.000Z

  > written-spec: yes, because: "The work is written down as a specification, with the shapes of the APIs"
- **finding fits-node** [mem_5779049f31f5 v1, confirmed, event mail/mail-155, 2027-01-25], by conversation, recorded 2027-01-26T08:00:00.000Z

  > fits-node: yes, because: "It runs on Node.js under Linux"
- **finding test-environment** [mem_3af8a578a4b1 v1, confirmed, event mail/mail-162, 2027-01-26], by conversation, recorded 2027-01-27T08:00:00.000Z

  > test-environment: yes, because: "Yes, you would get a sandbox without real customer data"
- **finding human-review** [mem_889b4b43b620 v1, confirmed, event mail/mail-172, 2027-01-27], by conversation, recorded 2027-01-28T08:00:00.000Z

  > human-review: yes, because: "Nothing goes out here before somebody has reviewed it"
- **decision our-offer** [mem_b10df52a7f77 v2, confirmed, event mail/mail-178, 2027-01-28], by conversation, recorded 2027-01-29T08:00:00.000Z

  > Our offer of delivery-harness 1.1.0: accepted, because: "We accept the offer as stated"

## Conversation

**2027-01-17T08:00:00.000Z, sent** [d2232e6f849ee0116ddd3c67bb849fdade654022]

> Hello, I am an automated assistant, not a person. I write for a small software business.
> 
> Your entry in a directory says: “Our backlog of internal tools can be specified clearly”.
> 
> Verified Delivery Harness: Turns a written specification into a tested software release, with a person supervising.
> 
> Verified Delivery Harness: Asks questions before building, and records each requirement as confirmed, inferred or a default. Please note: In the graded run: 54 questions for the first release and 45 for the change. A default is the harness's choice, not proof of what the client wanted.
> 
> Would you need it to run in production without anybody supervising it?
> 
> If you do not want to hear from us again, just say so and we will stop.

**2027-01-20T08:00:00.000Z, sent** [352b2bde470e958b8f6d2bcfcf25e4cef209e319]

> I wrote to you a few days ago and have not heard from you.
> 
> Your entry in a directory says: “Our backlog of internal tools can be specified clearly”.
> 
> Would a pilot need production secrets or real personal data?
> 
> If you do not want to hear from us again, just say so and we will stop.

**2027-01-20T14:00:00.000Z, received, theo** [mem_f11fca327c9f]

> Hello, we need several things. I am the operations director. We would keep personal data out of it. Could it also build a phone app in Swift for us?

**2027-01-22T08:00:00.000Z, sent, theo** [6bdc94a3db1986cf1e980659a4cca384b621444c]

> Thank you for your message. We do not offer that. Is the work you have in mind written down as a specification?

**2027-01-22T09:00:00.000Z, received, lou** [mem_b056db18f71e]

> Hello, I work with Theo. Which other customers use this?

**2027-01-22T14:00:00.000Z, received, theo** [mem_6b95b5222504]

> The work is written down as a specification, with the shapes of the APIs. And what does a pilot cost?

**2027-01-25T10:00:00.000Z, sent, lou** [21d45b5fedfd4e8787ac8a2cfba37d58a660c0a2]

> Thank you for your message. Verified Delivery Harness, pilot price: USD 1,800 fixed (One scoped first release and up to one change order, sandboxed and supervised). If you want to go ahead, please write that you accept the offer as stated, and what the pilot should cover. Would the work fit Node.js on Linux?

**2027-01-25T10:00:00.000Z, sent, theo** [3d0894bfe28cc35d6b203042564d1d5ccb2d2a74]

> Thank you for your message. Verified Delivery Harness, pilot price: USD 1,800 fixed (One scoped first release and up to one change order, sandboxed and supervised). If you want to go ahead, please write that you accept the offer as stated, and what the pilot should cover. Would the work fit Node.js on Linux?

**2027-01-25T16:00:00.000Z, received, theo** [mem_9f2e878ca203]

> It runs on Node.js under Linux.

**2027-01-26T08:00:00.000Z, sent, theo** [73ecc2db4b094b7093e4bdc0996153c588ca0e20]

> Thank you for your message. Could you give us a test environment without real customer data?

**2027-01-26T14:00:00.000Z, received, theo** [mem_149cfe90f0ae]

> Yes, you would get a sandbox without real customer data.

**2027-01-27T08:00:00.000Z, sent, theo** [f8d2f557658bc8ea7b730e2ab0d9f3402eab4b34]

> Thank you for your message. Would somebody in your team review each release?

**2027-01-27T10:00:00.000Z, received, theo** [mem_e03aacc4bb30]

> We accept the offer as stated. The pilot should cover our cooling report.

**2027-01-27T14:00:00.000Z, received, theo** [mem_217a79c62d93]

> Nothing goes out here before somebody has reviewed it.

**2027-01-28T08:00:00.000Z, sent, theo** [f1b9ae080fa330db35a1cfcdeb6da1dd452a2dfc]

> Thank you for your message. If you want to go ahead, please write that you accept the offer as stated, and what the pilot should cover.

**2027-01-28T14:00:00.000Z, received, theo** [mem_91372fba392b]

> We accept the offer as stated.

**2027-01-29T08:00:00.000Z, sent, theo** [db1168c84b0a84aa477618b3fdf2d41a5095d325]

> Thank you, I have noted that you accept. Nothing is ordered yet, because the owner has to approve each order. What should your pilot cover?

**2027-01-29T14:00:00.000Z, received, theo** [mem_02adc3c536f2]

> It is for our cooling report.

**2027-01-30T08:00:00.000Z, sent, theo** [2c30f8fe2447afe6443629d570ed24ecd6485bcf]

> Thank you for your message. Do you have an OpenAPI 3 description of your API?

## Replaced

- **decision our-offer** [mem_6a5ac6000faa v1, confirmed, event mail/mail-141, 2027-01-22], by conversation, recorded 2027-01-23T08:00:00.000Z, replaced by mem_b10df52a7f77

  > Our offer of delivery-harness 1.1.0: interested, because: "And what does a pilot cost?"

## Forgotten on request

None.
