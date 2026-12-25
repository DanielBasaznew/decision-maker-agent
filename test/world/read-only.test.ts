import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { describeWorld, type WorldTool } from "../../src/world/catalogue.ts";
import { READ_ONLY_TOOLS, readProblem, readWorld, type WorldAnswer } from "../../src/world/read-only.ts";
import { inventedWorld, type InventedWorld } from "../support/invented-world.ts";

const TOKEN = "invented-world-token-0001";
const tool = (name: string, ...inputs: string[]): WorldTool => ({ name, description: null, input_schema: { properties: Object.fromEntries(inputs.map((input) => [input, {}])) }, output_schema: null, annotations: null });
let world: InventedWorld;
let published: WorldTool[];
before(async () => { world = await inventedWorld(TOKEN); published = (await describeWorld({ url: world.url, token: TOKEN })).tools; });
after(() => { world.close(); });
const access = () => ({ url: world.url, token: TOKEN, expiresAt: "2099-01-01T00:00:00Z" });
const read = (tools: string[], problem: () => string | null = () => null, change = {}) => {
  const answers: WorldAnswer[] = [];
  return { answers, done: readWorld({ ...access(), ...change }, tools.map((name) => ({ tool: name, arguments: {} })), { published, problem, answered: (answer) => answers.push(answer) }) };
};

describe("reading the world", () => {
  it("is allowed only for a tool on the list whose schema takes no idempotency key", () => {
    for (const name of ["world_channel_send", "ask_person", "teamchat_post", "teamchat_request_approval", "calendar_book_call", "crm_create_quote", "crm_submit_delivery_order", "crm_request_discount", "crm_upsert_lead", "crm_record_opt_out", "crm_record_inbound_contact", "crm_apply_owner_policy"]) {
      assert.equal(READ_ONLY_TOOLS.has(name), false, name);
      assert.match(readProblem(name, [tool(name)])!, /not on the list/);
    }
    assert.equal(readProblem("crm_get_lead", [tool("crm_get_lead", "lead_id")]), null);
    assert.match(readProblem("crm_get_lead", [tool("crm_get_lead", "lead_id", "idempotency_key")])!, /changes something/);
    assert.match(readProblem("crm_get_lead", [])!, /has no tool/);
  });

  it("makes no call at all when one of them is not allowed", async () => {
    const { answers, done } = read(["policy_list", "invented_send"]);
    await assert.rejects(done, /not on the list/);
    assert.deepEqual([answers.length, world.used], [0, 0]);
  });

  it("gives each answer once, and ends at a stop or when the token has expired", async () => {
    const all = read(["policy_list", "policy_list"]);
    await all.done;
    assert.deepEqual(all.answers.map(({ tool: name, is_error, text }) => [name, is_error, text]), Array(2).fill(["policy_list", false, '{"invented":true}']));
    let asked = 0;
    // The first two questions are before the connection and before the first call.
    const stopped = read(["policy_list", "policy_list"], () => (++asked > 2 ? "the kill switch is on" : null));
    await assert.rejects(stopped.done, /reading has ended: the kill switch is on/);
    assert.equal(stopped.answers.length, 1);
    world.ended = true;
    const over = read(["policy_list", "policy_list"]);
    await assert.rejects(over.done, /the run is over/);
    assert.equal(over.answers.length, 1, "the answer is kept, and nothing more is asked");
    world.ended = false;
    const late = read(["policy_list"], undefined, { expiresAt: "2020-01-01T00:00:00Z" });
    await assert.rejects(late.done, /expired/);
    assert.equal(world.used, 4);
  });
});
