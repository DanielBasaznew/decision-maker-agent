import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { loadConfig, type EndpointConfig } from "../../src/config.ts";
import { CALLS, evidenceDir } from "../../src/ops/evidence.ts";
import { exportEvidence } from "../../src/ops/export.ts";
import { startEndpoint } from "../../src/program.ts";
import { loadRegistry } from "../../src/registry/load.ts";
import { delay } from "../../src/util.ts";
import { describeWorldPatiently } from "../../src/world/catalogue.ts";
import { event, start, TOKEN } from "../support/endpoint-bench.ts";
import { inventedWorld, type InventedWorld } from "../support/invented-world.ts";
import { silent } from "../support/state.ts";

// The processes with a relay are in test/recovery/operator-process.test.ts. Here the program reads the tools of an MCP server on this machine.

let dir: string;
let world: InventedWorld;
before(async () => { dir = mkdtempSync(join(tmpdir(), "dma-capture-")); world = await inventedWorld(TOKEN); });
after(() => { world.close(); rmSync(dir, { recursive: true, force: true }); });

const transport: EndpointConfig = { transport: "https", port: 0, signingKey: Buffer.alloc(32, 1) };
/** The address of a session must be on Sim Hours, so the test leads its token to this machine. */
const begin = (triesAfterS: number[]) => startEndpoint(loadConfig({ DMA_STATE_DIR: dir }), transport, silent, {
  capture: true, describeWorld: (access, how) => describeWorldPatiently({ ...access, url: world.url }, { ...how, triesAfterS }),
});

describe("a session that is only recorded", () => {
  it("keeps every call and the tools of its world, also over a restart, and the export holds both", async () => {
    const [tools, calls] = ["world-tools.json", CALLS].map((name) => join(evidenceDir(dir, "run-1"), name)) as [string, string];
    // The world is not ready for the whole first process.
    world.refusals = 1;
    let program = await begin([0]);
    assert.deepEqual(await program.endpoint.call("start_session", start()), { accepted: true });
    await program.endpoint.call("deliver", event());
    for (const end = Date.now() + 5_000; world.refusals > 0 && Date.now() < end;) await delay(10);
    await program.stop();
    assert.equal(existsSync(tools), false);

    program = await begin([0]);
    for (const end = Date.now() + 5_000; !existsSync(tools) && Date.now() < end;) await delay(10);
    // One that a later version of the contract might send: it is refused and still recorded.
    await assert.rejects(program.endpoint.call("deliver", { unknown_form: true }));
    await program.stop();

    const record = JSON.parse(readFileSync(tools, "utf8"));
    assert.deepEqual([record.tools.map(({ name }: { name: string }) => name), record.instructions, record.resources.length], [["invented_send", "policy_list"], "Invented: read first.", 1]);
    assert.equal(world.used, 0);
    assert.deepEqual([...new Set(world.seen)].filter((method) => !["initialize", "notifications/initialized"].includes(method) && !method.endsWith("/list")), []);
    const lines = readFileSync(calls, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(lines.map(({ tool, refused }) => [tool, refused !== undefined]), [["start_session", false], ["deliver", false], ["deliver", true]]);
    assert.deepEqual(lines[2].arguments, { unknown_form: true });
    for (const path of [tools, calls]) {
      assert.ok(!readFileSync(path, "utf8").includes(TOKEN));
      assert.equal(statSync(path).mode & 0o077, 0);
    }
    const target = join(dir, "export");
    await exportEvidence({ stateDir: dir, target, registry: loadRegistry("registries"), gitSha: "test" });
    for (const [name, path] of [["world-tools.json", tools], [CALLS, calls]] as const) assert.equal(readFileSync(join(target, name), "utf8"), readFileSync(path, "utf8"));
  });
});
