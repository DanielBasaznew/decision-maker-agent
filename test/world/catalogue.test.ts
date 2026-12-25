import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { describeWorld, describeWorldPatiently } from "../../src/world/catalogue.ts";
import { inventedWorld, type InventedWorld } from "../support/invented-world.ts";

const TOKEN = "invented-world-token-0001";
let world: InventedWorld;
let url: string;
before(async () => { world = await inventedWorld(TOKEN); url = world.url; });
after(() => { world.close(); });

describe("the tools of a world", () => {
  it("are listed with their schemas, and none is called", async () => {
    const { tools, server: about, instructions, resources, unreadable } = await describeWorld({ url, token: TOKEN });
    assert.deepEqual(tools.map(({ name, description }) => [name, description]), [["invented_send", "Sends something"], ["policy_list", "Lists something"]]);
    assert.deepEqual(Object.keys((tools[0]!.input_schema as { properties: object }).properties), ["invented_text"]);
    assert.deepEqual([about, instructions, resources, unreadable], [{ name: "invented-world", version: "0" }, "Invented: read first.", [{ name: "invented-brief", uri: "invented://brief" }], {}]);
    assert.equal(world.used, 0);
    assert.ok(!world.seen.includes("resources/read"));
    assert.ok(!world.seen.includes("tools/call"));
  });

  it("are asked for again while the token does not work yet, and no more once the program ends", async () => {
    const failures: boolean[] = [];
    // Nobody takes the token at first.
    world.refusals = 2;
    const record = await describeWorldPatiently({ url, token: TOKEN }, { stop: new AbortController().signal, failed: (_, last) => failures.push(last), triesAfterS: [0, 0, 0] });
    assert.deepEqual([record?.tools.length, failures], [2, [false, false]]);
    const over = new AbortController();
    const waiting = describeWorldPatiently({ url, token: "another-token" }, { stop: over.signal, failed: () => over.abort(), triesAfterS: [0, 60] });
    assert.equal(await waiting, undefined);
  });

  it("are not known when the token is refused, the address leads elsewhere, or nobody answers", async () => {
    await assert.rejects(describeWorld({ url, token: "another-token" }));
    await assert.rejects(describeWorld({ url: url.replace("/api/world", "/moved"), token: TOKEN }));
    await assert.rejects(describeWorld({ url: url.replace("/api/world", "/silent"), token: TOKEN }, 300));
  });
});
