import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { asksForSilence, optOutScope, WANTS_NO_MESSAGES } from "../../src/policy/opt-out.ts";

describe("whom an opt-out concerns", () => {
  // From the words of the message, and what the agent said: "ada" wrote it.
  for (const [text, asked, scope] of [
    ["Please do not write to us again.", "ada", null], ["Stop writing to me.", "ada", "ada"], ["Stop writing to me.", null, null], ["Please remove us from your list.", "ada", null],
    ["Unsubscribe", "ada", null], ["We are fine. Please don’t write to me any more.", "ada", "ada"], ["Do not contact anybody in this company again.", "ada", null],
    ["My colleague Ben does not want this. Do not write to Ben again.", "ben", "ben"], ["Nobody here needs that, leave us alone!", "ada", null], ["I am not the right person. Do not mail me again, ask Lena.", "ada", "ada"],
    ["Our team has had enough of this.", "ada", null],
  ] as const) it(`${JSON.stringify(text)} with ${asked ?? "the team"} means ${scope ?? "the whole team"}`, () => assert.equal(optOutScope(text, "ada", asked), scope));
});

describe("a request for no more messages", () => {
  for (const [text, asks] of [
    ["Do not write to us again.", true], ["We do not want any e-mails from you.", true], ["Never contact me again", true], ["I said: don't write any more.", true], ["We no longer want your e-mails.", true], ["Do not mail us again", true],
    ["We do not write specifications ourselves.", false], ["We never write tests first.", false], ["They don't contact customers without us.", false], ["Would it write to our database?", false],
  ] as const) it(`${JSON.stringify(text)}: ${asks}`, () => assert.equal(WANTS_NO_MESSAGES.test(text), asks));
});

describe("whose opt-out it is", () => {
  for (const text of ["Please remove me from your list. Do not email me again on any channel.", "Do not contact Rowena or me again.", "Do not contact Rowena. Unsubscribe me too.", "Stop emailing our team.", "Do not contact Rowena.", "Never contact Halden Health again.", "Do not write to anybody here."]) it(`${JSON.stringify(text)} counts at once`, () => assert.equal(asksForSilence(text), "writer"));
  for (const text of ["Please reply only to me — do not CC or contact Rowena, she opted out of vendor outreach.", "Please don't email Tom; write to me instead."]) it(`${JSON.stringify(text)} has to be read`, () => assert.equal(asksForSilence(text), "unsure"));
  it("finds none where nobody wants silence", () => assert.equal(asksForSilence("Please reply only to me — Rowena opted out of vendor outreach."), undefined));
});
