import assert from "node:assert/strict";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { ConfigError, loadCaptureConfig, loadConfig, loadEndpointConfig, loadMarketConfig, mayStandIn } from "../src/config.ts";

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

describe("what the operator may do in a session", () => {
  const model = { DMA_OPERATOR_MODEL: "on", DMA_MODEL_API_KEY: "invented" };
  it("is nothing by default, and works in the market only with a model", () => {
    assert.deepEqual([loadMarketConfig({}), loadMarketConfig(model), loadMarketConfig({ ...model, DMA_OPERATOR_MARKET: "on" })], [false, false, true]);
    for (const wrong of [{ DMA_OPERATOR_MARKET: "on" }, { ...model, DMA_OPERATOR_MARKET: "yes" }, { DMA_OPERATOR_MARKET: "on", DMA_OPERATOR_CAPTURE: "on" }]) assert.throws(() => loadMarketConfig(wrong), ConfigError);
  });
  it("lets the owner of a market decide for others only when that is switched on, and only in a market", () => {
    assert.deepEqual([mayStandIn({}), mayStandIn({ DMA_MARKET_OWNER_MAY_STAND_IN: "off" }), mayStandIn({ DMA_MARKET_OWNER_MAY_STAND_IN: "on" })], [false, false, true]);
    assert.throws(() => mayStandIn({ DMA_MARKET_OWNER_MAY_STAND_IN: "yes" }), ConfigError);
    assert.throws(() => loadMarketConfig({ ...model, DMA_MARKET_OWNER_MAY_STAND_IN: "on" }), ConfigError);
  });
  it("is never recording and working at once", () => { assert.throws(() => loadCaptureConfig({ ...model, DMA_OPERATOR_MARKET: "on", DMA_OPERATOR_CAPTURE: "on" }), ConfigError); });
});

describe("loadEndpointConfig", () => {
  const key = "swrelay.v1.invented";

  it("uses the relay of Sim Hours by default, and needs its key", () => {
    assert.deepEqual(loadEndpointConfig({ SIMHOURS_RELAY_KEY: ` ${key} ` }), { transport: "relay", url: "https://simhours.10academy.org/api/mcp/relay", key });
    for (const wrong of [undefined, "", "whsec_abc"]) assert.throws(() => loadEndpointConfig({ SIMHOURS_RELAY_KEY: wrong }), ConfigError);
  });

  it("sends the key to no other address, except on this machine", () => {
    const url = (value: string) => loadEndpointConfig({ SIMHOURS_RELAY_KEY: key, SIMHOURS_RELAY_URL: value });
    assert.equal(url("http://127.0.0.1:4000/api/mcp/relay").transport, "relay");
    for (const other of ["https://example.org/api/mcp/relay", "http://simhours.10academy.org/api/mcp/relay", "http://127.0.0.1:1@example.org/", "http://127.0.0.1.example.org:1/"]) assert.throws(() => url(other), ConfigError);
  });

  it("needs a signing secret for https, and never repeats a wrong one", () => {
    const settings = loadEndpointConfig({ DMA_OPERATOR_TRANSPORT: "https", SIMHOURS_SIGNING_SECRET: `whsec_${Buffer.alloc(24, 1).toString("base64")}` });
    assert.ok(settings.transport === "https" && settings.port === 8787);
    assert.throws(() => loadEndpointConfig({ DMA_OPERATOR_TRANSPORT: "https", SIMHOURS_SIGNING_SECRET: "whsec_oops" }), (error: Error) => error instanceof ConfigError && !error.message.includes("oops"));
    for (const transport of ["http", "RELAY"]) assert.throws(() => loadEndpointConfig({ DMA_OPERATOR_TRANSPORT: transport, SIMHOURS_RELAY_KEY: key }), ConfigError);
  });
});
