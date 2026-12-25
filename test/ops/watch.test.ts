import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { verifyBackup } from "../../src/ops/backup.ts";
import { writePulse, type Pulse } from "../../src/ops/health.ts";
import { look } from "../../src/ops/watch.ts";
import { Store } from "../../src/store/store.ts";
import { delay } from "../../src/util.ts";

const pulse = (change: Partial<Pulse> = {}): Pulse => ({ pid: 1, git_sha: null, started_at: "2026-12-25T10:00:00.000Z", at: new Date().toISOString(), model: "on", capture: false, market: true, transport: "relay", relay: { connected: true, sessions_opened: 1, last_error: null, last_error_at: null, in_flight: 0 }, ...change });
const open = (store: Store, runId: string) => store.sessions.open({ runId, request: {}, worldUrl: "http://127.0.0.1", worldToken: null, worldProblem: null, virtualNow: new Date("2026-12-22T09:00:00Z") }, () => undefined);

test("a look tells what needs somebody, writes nothing, and is quiet while all is well", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "dma-watch-"));
  const store = Store.forMarket(join(dir, "operator.db"));
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });
  const critical = () => look(dir, new Date()).alerts.filter(({ level }) => level === "critical").map(({ text }) => text);
  assert.match(critical().join(), /no sign of life/);
  writePulse(dir, pulse());
  assert.deepEqual([look(dir, new Date()).session, critical()], [null, []]);
  open(store, "run-1");
  const well = look(dir, new Date());
  assert.deepEqual([well.session, well.alerts], [{ run: "run-1", state: "open" }, []]);
  assert.match(well.line, /session open, 2026-12-22T09:00 .* 0 events/);

  store.db.run("INSERT INTO kill_switch (stopped, reason, set_by, at) VALUES (1, 'a test', 'the owner', ?)", new Date().toISOString());
  store.notices.tell("market:form:leads", "market", "\"leads\" of the market cannot be used");
  store.notices.tell("market:handed:p1", "market", "p1 is handed to the owner of the market");
  store.queue.accept({ source: "simhours", eventId: "e-1", kind: "mail.received", payload: { payload: {} } }, { workflow: "market", maxAttempts: 1 });
  store.db.run("UPDATE runs SET state = 'failed', last_error = 'broken'");
  for (const [id, seconds] of [["late", 125], ["in-time", 102]] as const) store.db.run("INSERT INTO endpoint_messages (transport, message_id, sha256, tool, sealed_item, received_at) VALUES ('relay', ?, 'x', 'deliver', 'sealed', ?)", id, new Date(Date.now() - seconds * 1_000).toISOString());
  store.db.run("INSERT INTO endpoint_messages (transport, message_id, sha256, tool, sealed_item, received_at) VALUES ('relay', 'late-status', 'x', 'status', 'sealed', ?)", new Date(Date.now() - 70_000).toISOString());
  writePulse(dir, pulse({ relay: { connected: false, sessions_opened: 1, last_error: "gone", last_error_at: "x", in_flight: 0 }, model: "off" }));
  const found = critical();
  for (const expected of [/kill switch is on/, /"leads" of the market/, /work failed \(market\): broken/, /deliver of .* no answer that arrived/, /status of .* no answer that arrived/, /no connection to the relay: gone/, /without DMA_OPERATOR_MODEL/]) assert.equal(found.filter((text) => expected.test(text)).length, 1, `${expected}\n${found.join("\n")}`);
  assert.deepEqual(look(dir, new Date()).alerts.filter(({ level }) => level === "warn").map(({ text }) => text), ["p1 is handed to the owner of the market"]);
});

test("the watch keeps the evidence by itself when the session is over, and never overwrites any", { timeout: 60_000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "dma-watch-"));
  const [project, state] = [join(root, "project"), join(root, "project", "state")];
  mkdirSync(state, { recursive: true });
  const store = Store.forMarket(join(state, "operator.db"));
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  writePulse(state, pulse());
  open(store, "run-1");
  const run = () => {
    const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", resolve("src/ops/watch-cli.ts"), "practice-x"], { cwd: project, env: { PATH: process.env["PATH"], DMA_STATE_DIR: state, DMA_REGISTRY_DIR: resolve("registries") } });
    let said = "";
    for (const out of [child.stdout, child.stderr]) out.on("data", (chunk: Buffer) => { said += chunk.toString(); });
    return { ended: new Promise<number | null>((done) => { child.once("exit", done); }), said: () => said };
  };
  const watch = run();
  for (let i = 0; i < 100 && !/session open/.test(watch.said()); i++) await delay(100);
  store.sessions.stop("over");
  assert.equal(await watch.ended, 0, watch.said());
  assert.match(watch.said(), /the session is over/);
  assert.equal(JSON.parse(readFileSync(join(root, "dma-exports", "practice-x", "summary.json"), "utf8")).session.run_id, "run-1");
  assert.deepEqual(verifyBackup(join(root, "dma-backups", "after-practice-x")), []);
  assert.ok(existsSync(join(root, "dma-backups", "after-practice-x", "watch.log")));
  const again = run();
  assert.equal(await again.ended, 1);
  assert.match(again.said(), /exists already; evidence is never overwritten/);
});
