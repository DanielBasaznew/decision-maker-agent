import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createFrontDoor } from "../../src/endpoint/front-door.ts";
import { checkSignature, signedHeaders, signingKey } from "../../src/endpoint/signature.ts";
import { EndpointBench, event, start, stop, TOKEN } from "../support/endpoint-bench.ts";
import { silent } from "../support/state.ts";

const key = randomBytes(32);
let bench: EndpointBench;
let server: Server;
let url: string;
beforeEach(async () => {
  bench = new EndpointBench();
  server = createFrontDoor({ key, reception: bench.reception, identity: { name: "operator", version: "0.0.1" }, wall: () => new Date(), log: silent });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
});
afterEach(async () => { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); await bench.remove(); });

const ACCEPT = { "content-type": "application/json", accept: "application/json, text/event-stream" };
async function post(method: string, params: unknown, options: { id?: string; headers?: Record<string, string>; raw?: string } = {}) {
  const body = options.raw ?? JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
  const response = await fetch(url, { method: "POST", body, headers: { ...ACCEPT, ...signedHeaders(key, body, new Date(), options.id), ...options.headers } });
  return { status: response.status, body: (await response.json()) as any };
}
const call = (name: string, args: unknown = {}, id?: string) => post("tools/call", { name, arguments: args }, id ? { id } : {});

describe("the signed front door", () => {
  it("lists the five tools with their schemas and serves each of them", async () => {
    const { body } = await post("tools/list", {});
    assert.deepEqual(body.result.tools.map((tool: any) => tool.name), ["describe", "start_session", "deliver", "status", "stop"]);
    const schema = body.result.tools[1].inputSchema;
    assert.deepEqual(schema.required.sort(), ["brief", "client_name", "goal", "run_id", "virtual_now", "world"]);
    assert.deepEqual(Object.keys(schema.properties).sort(), ["brief", "client_name", "deadline_at", "goal", "owner_brief_id", "products", "run_id", "virtual_now", "world"], "a caller sends only the keys that are declared");
    assert.equal((await call("describe")).body.result.structuredContent.contract, "operator");
    assert.deepEqual((await call("start_session", start())).body.result.structuredContent, { accepted: true });
    assert.equal((await call("deliver", event())).body.result.structuredContent.status, "accepted");
    assert.equal((await call("status")).body.result.structuredContent.state, "working");
    assert.deepEqual((await call("stop", stop())).body.result.structuredContent, { stopped: true, open_actions: 0 });
  });

  it("refuses what is not signed, signed with another key, changed, or too old, before reading it", async () => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "stop", arguments: stop() } });
    const wrong = [
      {}, signedHeaders(randomBytes(32), body, new Date()), signedHeaders(key, `${body} `, new Date()),
      signedHeaders(key, body, new Date(Date.now() - 301_000)), signedHeaders(key, body, new Date(Date.now() + 330_000)), { ...signedHeaders(key, body, new Date()), "webhook-id": "another" },
    ];
    for (const headers of wrong) assert.equal((await fetch(url, { method: "POST", body, headers: { ...ACCEPT, ...headers } })).status, 401);
    assert.equal((await fetch(url)).status, 401);
    assert.equal((await fetch(new URL("/other", url))).status, 404);
    assert.equal((await post("", {}, { raw: "{" })).status, 400);
    assert.equal((await post("", {}, { raw: "[]" })).status, 400);
    assert.equal((await post("", {}, { raw: `"${"x".repeat(2_000_001)}"` })).status, 413);
    assert.equal(bench.store.killSwitch.current(), undefined);
  });

  it("acts once on a webhook-id, and never keeps the token readable", async () => {
    const first = await call("start_session", start(), "msg-1");
    assert.deepEqual((await call("start_session", start("run-2"), "msg-1")).body, first.body);
    assert.deepEqual(bench.store.sessions.all().map(({ run_id }) => run_id), ["run-1"]);
    assert.ok(!JSON.stringify(bench.store.db.all("SELECT * FROM endpoint_messages")).includes(TOKEN));
  });

  it("answers a wrong argument with an error and not with an answer of the contract", async () => {
    assert.equal((await call("deliver", { event_id: "x" })).body.result.isError, true);
    assert.equal((await call("other")).body.result.isError, true);
  });
});

describe("signatures", () => {
  it("follow the published example of Standard Webhooks", () => {
    const example = signingKey("whsec_" + "MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw");
    const headers: Record<string, string> = { "webhook-id": "msg_p5jXN8AQM9LWM0D4loKWxJek", "webhook-timestamp": "1614265330", "webhook-signature": "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=" };
    const check = (change = {}) => checkSignature({ header: (name) => ({ ...headers, ...change })[name], body: Buffer.from('{"test": 2432232314}'), key: example, now: new Date(1614265330_000) });
    assert.deepEqual(check(), { id: "msg_p5jXN8AQM9LWM0D4loKWxJek" });
    assert.deepEqual(check({ "webhook-signature": `v2,x v1,${Buffer.alloc(32).toString("base64")} ${headers["webhook-signature"]}` }), { id: "msg_p5jXN8AQM9LWM0D4loKWxJek" }, "one of several is enough");
    assert.deepEqual(check({ "webhook-signature": "v1,AAAA" }), { problem: "malformed_signature" });
    assert.deepEqual(check({ "webhook-timestamp": "1e9" }), { problem: "malformed_timestamp" });
  });

  it("need a proper secret, which no error repeats", () => {
    for (const secret of ["", "MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", "whsec_short", "whsec_%%%%"]) assert.throws(() => signingKey(secret), (error: Error) => /whsec_ and 24/.test(error.message) && (secret.length < 7 || !error.message.includes(secret.slice(6))));
  });
});
