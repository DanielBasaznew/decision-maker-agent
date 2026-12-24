import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

describe("entry point", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "dma-main-")); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function start(env: Record<string, string>) {
    const result = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "src/main.ts"],
      { env: { PATH: process.env["PATH"], DMA_STATE_DIR: dir, ...env }, encoding: "utf8" });
    return { status: result.status, record: JSON.parse(result.stderr) };
  }

  it("passes its checks and leaves nothing behind", () => {
    const { status, record } = start({});
    assert.equal(status, 0);
    assert.deepEqual([record.level, record.mode, record.checks], ["info", "sandbox", ["storage", "offline", "registry", "policy"]]);
    assert.equal(record.versions.owner, JSON.parse(readFileSync("registries/owner.json", "utf8")).version);
    assert.deepEqual(readdirSync(dir), []);
  });

  it("does not start without a valid registry", () => {
    const { status, record } = start({ DMA_REGISTRY_DIR: dir });
    assert.equal(status, 1);
    assert.match(record.error.message, /registry rejected[^]*owner\.json/);
  });

  it("exits with an error for an unsupported mode", () => {
    const { status, record } = start({ DMA_MODE: "live" });
    assert.equal(status, 1);
    assert.match(record.error.message, /DMA_MODE/);
  });
});
