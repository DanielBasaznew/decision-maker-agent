import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import * as z from "zod";
import { ModelInvalidRequestError, ModelOutputError } from "../../src/model/errors.ts";
import { completeJson } from "../../src/model/structured.ts";
import { ask, ModelBench, registryWith, TOOL } from "../support/mock-provider.ts";

let bench: ModelBench;
beforeEach(async () => { bench = new ModelBench(); await bench.provider.start(); });
afterEach(() => bench.close());

const jsonOnly = () => registryWith((data) => { for (const model of data.models.models) model.tool_calls = "json"; });

describe("native tool proposals", () => {
  it("come back checked, and the rest is rejected with a reason", async () => {
    bench.provider.script = () => ({ toolCalls: [
      { id: "ok", name: "save_fact", arguments: '{"team":"larch-labs","size":23}' },
      { id: "unknown", name: "issue_refund", arguments: '{"amount":900}' },
      { id: "wrong", name: "save_fact", arguments: '{"team":"larch-labs","size":"many"}' },
      { id: "extra", name: "save_fact", arguments: '{"team":"x","size":1,"admin":true}' },
      { id: "broken", name: "save_fact", arguments: 'please run {"team":"x","size":1}' },
      { id: "ok", name: "save_fact", arguments: '{"team":"b","size":2}' },
    ] });
    const answer = await bench.gateway().complete(ask({ tools: [TOOL], toolChoice: "required" }));
    assert.deepEqual(answer.toolCalls.map((c) => c.arguments), [{ team: "larch-labs", size: 23 }, { team: "b", size: 2 }]);
    assert.notEqual(answer.toolCalls[1]!.id, "ok", "a repeated ID is replaced");
    assert.deepEqual(answer.rejectedCalls.map((c) => c.id), ["unknown", "wrong", "extra", "broken"]);
    assert.match(answer.rejectedCalls[0]!.reason, /no tool with this name/);
    assert.match(answer.rejectedCalls[1]!.reason, /size/);
    assert.equal(answer.message.toolCalls?.length, 6, "the conversation keeps what the model really said");
    const { body } = bench.provider.requests[0]!;
    assert.deepEqual([body.tool_choice, body.tools[0].function.name, body.tools[0].function.parameters], ["required", "save_fact", TOOL.inputSchema]);
  });

  it("are rejected when no tool was offered", async () => {
    bench.provider.script = () => ({ toolCalls: [{ name: "save_fact", arguments: "{}" }] });
    const answer = await bench.gateway().complete(ask());
    assert.deepEqual([answer.toolCalls.length, answer.rejectedCalls.length], [0, 1]);
  });

  it("need a tool list that can be checked", async () => {
    const gateway = bench.gateway();
    for (const tools of [[TOOL, TOOL], [{ ...TOOL, inputSchema: { type: "string" } }], [{ ...TOOL, inputSchema: { type: "object", properties: { a: { $ref: "https://elsewhere.invalid/x" } } } }]]) {
      await assert.rejects(gateway.complete(ask({ tools })), ModelInvalidRequestError);
    }
    assert.equal(bench.provider.requests.length, 0);
  });
});

describe("tool proposals as JSON, for a model without native tools", () => {
  it("give the same result", async () => {
    bench.provider.script = () => ({ text: '```json\n{"text":"saving","tool_calls":[{"name":"save_fact","arguments":{"team":"larch-labs","size":23}},{"name":"issue_refund","arguments":{}}]}\n```' });
    const gateway = bench.gateway({ registry: jsonOnly() });
    const answer = await gateway.complete(ask({ tools: [TOOL] }));
    assert.equal(answer.text, "saving");
    assert.deepEqual(answer.toolCalls.map(({ name, arguments: input }) => [name, input]), [["save_fact", { team: "larch-labs", size: 23 }]]);
    assert.deepEqual(answer.rejectedCalls.map((c) => c.name), ["issue_refund"]);
    const sent = bench.provider.requests[0]!.body;
    assert.equal(sent.tools, undefined);
    assert.match(sent.messages[0].content, /save_fact/);

    const id = answer.toolCalls[0]!.id;
    bench.provider.script = () => ({ text: '{"text":"done","tool_calls":[]}' });
    const last = await gateway.complete(ask({ tools: [TOOL], messages: [...ask().messages, answer.message, { role: "tool", toolCallId: id, name: "save_fact", content: "saved" }] }));
    assert.deepEqual([last.text, last.toolCalls], ["done", []]);
    const turns = bench.provider.requests[1]!.body.messages.slice(2);
    assert.deepEqual(turns.map((t: any) => t.role), ["assistant", "user"]);
    assert.deepEqual(JSON.parse(turns[1].content), { tool_result: { id, name: "save_fact", content: "saved" } });
  });

  it("may be corrected once, and then the call fails", async () => {
    bench.provider.script = (_, i) => ({ text: i === 0 ? "I would save that." : '{"text":"hello"}' });
    const answer = await bench.gateway({ registry: jsonOnly() }).complete(ask({ tools: [TOOL] }));
    assert.deepEqual([answer.text, answer.attempts], ["hello", 2]);
    bench.provider.script = () => ({ text: "no" });
    await assert.rejects(bench.gateway({ registry: jsonOnly() }).complete(ask({ tools: [TOOL] })), ModelOutputError);
    assert.equal(bench.provider.requests.length, 4);
    assert.equal(bench.store.modelCalls.totals().requests, 4, "corrections count against the limits");
  });
});

describe("completeJson", () => {
  const Reply = z.strictObject({ intent: z.enum(["interested", "opt_out"]), size: z.int() });

  it("returns a checked value, and lets the model correct a mistake", async () => {
    bench.provider.script = (_, i) => ({ text: i === 0 ? '{"intent":"maybe","size":14}' : 'Here it is: {"intent":"interested","size":14}' });
    const { value, answers } = await completeJson(bench.gateway(), ask(), Reply);
    assert.deepEqual(value, { intent: "interested", size: 14 });
    assert.equal(answers.length, 2);
    const [first, second] = bench.provider.requests.map((r) => r.body.messages);
    assert.match(first[0].content, /"enum":\["interested","opt_out"\]/);
    assert.match(second.at(-1).content, /intent/);
  });

  it("fails when the correction is wrong too, and at once when the answer was cut off", async () => {
    bench.provider.script = () => ({ text: "[]" });
    await assert.rejects(completeJson(bench.gateway(), ask(), Reply), ModelOutputError);
    assert.equal(bench.provider.requests.length, 2);
    bench.provider.script = () => ({ text: '{"intent":"inter', finish: "length" });
    await assert.rejects(completeJson(bench.gateway(), ask(), Reply), /cut off/);
    assert.equal(bench.provider.requests.length, 3);
  });
});
