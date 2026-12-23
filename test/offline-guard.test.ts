import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { connect } from "node:net";
import { describe, it } from "node:test";
import { connect as tlsConnect } from "node:tls";
import { OfflineError } from "../src/safety/offline-guard.ts";

// The guard comes from test/setup/offline.ts. 192.0.2.1 is a reserved documentation address (RFC 5737).
describe("offline guard, installed for every test", () => {
  it("blocks fetch, TCP and TLS connections to other machines", async () => {
    await assert.rejects(fetch("http://192.0.2.1/"), (error: Error) => error.cause instanceof OfflineError);
    await assert.rejects(fetch("https://example.invalid/"), (error: Error) => error.cause instanceof OfflineError);
    assert.throws(() => connect({ host: "192.0.2.1", port: 9 }), OfflineError);
    assert.throws(() => connect(9, "192.0.2.1"), OfflineError);
    assert.throws(() => tlsConnect({ host: "192.0.2.1", port: 443 }), OfflineError);
  });

  it("still allows this machine, which local fake services need", async () => {
    const server = createServer((_request, response) => response.end("local"));
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
      assert.equal(await response.text(), "local");
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

  it("opens only the address it is given", () => {
    const script = `
      import { connect } from "node:net";
      import { installOfflineGuard } from "./src/safety/offline-guard.ts";
      installOfflineGuard(["192.0.2.1"]);
      for (const host of ["192.0.2.1", "192.0.2.2", "x192.0.2.1"]) {
        try { connect({ host, port: 9 }).on("error", () => {}).destroy(); console.log("open"); } catch { console.log("blocked"); }
      }`;
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
    assert.deepEqual(result.stdout.trim().split("\n"), ["open", "blocked", "blocked"], result.stderr);
  });
});
