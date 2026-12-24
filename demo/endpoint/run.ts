// The operator program under a contract check on this machine: the real program as a process, and a stand-in for the relay of Sim
// Hours. Usage: node demo/endpoint/run.ts <new file>. It records every call with its answer and time, and fails when an answer
// is not the expected one. It is our own check and says nothing about the result of the official one.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { TOOLS, type ToolName } from "../../src/endpoint/contract.ts";
import { installOfflineGuard } from "../../src/safety/offline-guard.ts";
import { delay } from "../../src/util.ts";
import { FakeRelay, relayItem } from "../../test/support/fake-relay.ts";

const out = process.argv[2];
if (!out || existsSync(out)) throw new Error("name a new file for the results; results are never overwritten");
installOfflineGuard();
const dir = mkdtempSync(join(tmpdir(), "dma-check-"));
const relay = new FakeRelay();
await relay.start();
const env = { PATH: process.env["PATH"], DMA_STATE_DIR: dir, SIMHOURS_RELAY_KEY: relay.key, SIMHOURS_RELAY_URL: relay.url };
const flags = ["--disable-warning=ExperimentalWarning"];
const boot = () => spawn(process.execPath, [...flags, "src/serve.ts"], { env, stdio: "ignore" });
const owner = (...args: string[]) => JSON.parse(spawnSync(process.execPath, [...flags, "src/owner/cli.ts", ...args], { env, encoding: "utf8" }).stdout) as Record<string, unknown>;

const calls: Record<string, unknown>[] = [];
async function call(note: string, tool: ToolName, args: Record<string, unknown>, expected: Record<string, unknown>): Promise<void> {
  const item = relayItem(tool === "describe" ? "health" : "call", tool, args);
  const sent = performance.now();
  relay.enqueue(item);
  while (relay.repliesFor(item.message_id).length === 0) {
    assert.ok(performance.now() - sent < TOOLS[tool].deadlineMs, `${note}: no answer within the deadline`);
    await delay(5);
  }
  const { output, error } = relay.repliesFor(item.message_id)[0]!;
  assert.deepEqual({ ...output, ...expected }, output, note);
  calls.push({ note, tool, args, answer: output ?? error, ms: Math.round(performance.now() - sent), deadline_ms: TOOLS[tool].deadlineMs });
}

// The values that the check of Week 2 used: placeholders, no address, and a token that has expired.
const start = (run: string) => ({ run_id: run, client_name: "check-client_name", brief: "check-brief", goal: { text: "check-text", measure: "check-measure" }, world: { mcp_url: "check-mcp_url", operator_token: "check-operator_token", expires_at: "2020-01-01T00:00:00Z" }, virtual_now: "2027-01-04T08:00:00Z" });
const event = (id: string, kind: string, hour: string) => ({ event_id: id, kind, virtual_now: `2027-01-04T${hour}:00:00Z`, payload: { check: true } });
const stop = { stop_id: "check-stop", reason: "contract check", virtual_now: "2027-01-04T12:00:00Z" };
let program = boot();
try {
  await call("health", "describe", {}, { contract: "operator", contract_version: "1" });
  await call("first start", "start_session", start("check-run"), { accepted: true });
  await call("status", "status", {}, { state: "idle" });
  await call("a tick", "deliver", event("check-1", "tick", "09"), { event_id: "check-1", status: "handled" });
  await call("a mail", "deliver", event("check-2", "mail.received", "10"), { event_id: "check-2", status: "deferred" });
  await call("the same mail again", "deliver", event("check-2", "mail.received", "10"), { event_id: "check-2", status: "deferred" });
  await call("the same start again", "start_session", start("check-run"), { accepted: true });
  program.kill("SIGKILL");
  program = boot();
  await call("the same mail after a killed process", "deliver", event("check-2", "mail.received", "10"), { event_id: "check-2", status: "deferred" });
  await call("stop", "stop", stop, { stopped: true, open_actions: 0 });
  await call("the same stop again", "stop", stop, { stopped: true, open_actions: 0 });
  await call("status after the stop", "status", {}, { state: "stopped" });
  await call("a mail after the stop", "deliver", event("check-3", "mail.received", "13"), { event_id: "check-3", status: "deferred" });
  const status = owner("status");
  assert.equal(owner("resume", "the", "check", "is", "over")["result"], "done");
  await call("a new run after the owner has resumed", "start_session", start("check-run-2"), { accepted: true });
  await call("status of the new run", "status", {}, { state: "idle" });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify({ git_sha: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), relay: "a stand-in on this machine", model_requests: 0, calls, owner_status_after_stop: status }, null, 2)}\n`);
  console.log(`${calls.length} calls answered as expected, the slowest in ${Math.max(...calls.map(({ ms }) => ms as number))} ms. Written to ${out}.`);
} finally {
  program.kill("SIGTERM");
  await new Promise((resolve) => (program.exitCode === null && program.signalCode === null ? program.once("exit", resolve) : resolve(undefined)));
  await relay.stop();
  rmSync(dir, { recursive: true, force: true });
}
