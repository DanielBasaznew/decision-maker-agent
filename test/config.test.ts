import assert from "node:assert/strict";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { ConfigError, loadConfig } from "../src/config.ts";

describe("loadConfig", () => {
  it("defaults to the sandbox and the ignored state directory, also for empty values", () => {
    const expected = { mode: "sandbox", stateDir: resolve("data/runtime"), registryDir: resolve("registries") };
    assert.deepEqual(loadConfig({}), expected);
    assert.deepEqual(loadConfig({ DMA_MODE: "", DMA_STATE_DIR: " ", DMA_REGISTRY_DIR: "" }), expected);
  });

  it("uses the configured state directory", () => {
    assert.equal(loadConfig({ DMA_STATE_DIR: "/tmp/dma-state" }).stateDir, "/tmp/dma-state");
  });

  it("refuses every mode other than the sandbox", () => {
    for (const mode of ["live", "external", "SANDBOX"]) {
      assert.throws(() => loadConfig({ DMA_MODE: mode }), ConfigError);
    }
  });
});
