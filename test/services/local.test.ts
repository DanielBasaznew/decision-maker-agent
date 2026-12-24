import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { openLocalServices, SERVICE_NAMES, type LocalService } from "../../src/services/local.ts";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "dma-services-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the local services", () => {
  it("each keep their own records, and recognise a repeated key within one session only", async () => {
    let session = "run-1";
    const { services, close } = openLocalServices(dir, () => session);
    const request = { idempotencyKey: "k", kind: "message" as const, payload: { text: "hi" }, signal: new AbortController().signal };
    assert.deepEqual(Object.values(services).map(({ name }) => name), SERVICE_NAMES);
    const first = await services.mail.send(request);
    assert.deepEqual(await services.mail.send(request), first);
    assert.deepEqual(await services.mail.lookup!.find(request), { status: "found", receipt: first });
    assert.deepEqual(await services.calendar.lookup!.find(request), { status: "not_found" });
    session = "run-2";
    assert.deepEqual(await services.mail.lookup!.find(request), { status: "not_found" });
    assert.notDeepEqual(await services.mail.send(request), first);
    assert.deepEqual([(services.mail as LocalService).effects, (services.mail as LocalService).calls], [2, 3]);
    close();
  });
});
