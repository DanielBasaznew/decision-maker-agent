import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { optOutScope } from "../../src/policy/opt-out.ts";

describe("whom an opt-out concerns", () => {
  // From the words of the message, and what the agent said: "ada" wrote it.
  for (const [text, asked, scope] of [
    ["Please do not write to us again.", "ada", null], ["Stop writing to me.", "ada", "ada"], ["Stop writing to me.", null, null], ["Please remove us from your list.", "ada", null],
    ["Unsubscribe", "ada", null], ["We are fine. Please don’t write to me any more.", "ada", "ada"], ["Do not contact anybody in this company again.", "ada", null],
    ["My colleague Ben does not want this. Do not write to Ben again.", "ben", "ben"], ["Nobody here needs that, leave us alone!", "ada", null], ["I am not the right person. Do not mail me again, ask Lena.", "ada", "ada"],
    ["Our team has had enough of this.", "ada", null],
  ] as const) it(`${JSON.stringify(text)} with ${asked ?? "the team"} means ${scope ?? "the whole team"}`, () => assert.equal(optOutScope(text, "ada", asked), scope));
});
