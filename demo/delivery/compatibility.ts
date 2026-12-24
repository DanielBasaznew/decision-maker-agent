// Does our adapter speak to the real front door of the Week 2 harness as it speaks to the stand-in? It loads that repository's own code from a
// folder and reads nothing else there: its front door, tools and order service on a temporary database. No worker, no model configuration and no
// product folder exists, so an order is stored and nothing is built. The access to the world is invented. Not part of npm run check, because
// it needs the other repository. Usage: node demo/delivery/compatibility.ts <path of verified-delivery-harness>
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { NotAppliedError, type ServiceRequest } from "../../src/actions/service.ts";
import { FactoryChannel, type FactoryAccess } from "../../src/delivery/factory.ts";
import { signingKey } from "../../src/endpoint/signature.ts";
import { installOfflineGuard } from "../../src/safety/offline-guard.ts";
import { errorMessage } from "../../src/util.ts";
import { SECRET, StandInHarness } from "./stand-in-harness.ts";

const [folder] = process.argv.slice(2);
if (!folder) throw new Error("name the folder of the Week 2 repository");
installOfflineGuard();
const week2 = resolve(folder);
const git = (...args: string[]) => execFileSync("git", ["-C", week2, ...args], { encoding: "utf8" }).trim();
const before = git("status", "--porcelain");
// Their code has its own types; here only the behaviour counts.
const load = (file: string): Promise<any> => import(join(week2, "src", file));

async function realFrontDoor(dir: string, signatureToleranceSeconds = 300): Promise<{ url: string; count: (table: string) => number; close: () => void }> {
  const [{ Db }, { migrate }, stores, { JobRepo }, { ReleaseRepo }, { MessageRepo }, { SecretBox }, { Logger }, { OrderService }, { buildMcpServer }, { ToolDispatcher }, { WebhookReplayGate }, { createFrontDoor }] = await Promise.all(
    ["store/db.ts", "store/migrations.ts", "store/orders.ts", "store/jobs.ts", "store/releases.ts", "store/messages.ts", "secrets.ts", "log.ts", "services/orders.ts", "mcp/server.ts", "mcp/dispatcher.ts", "http/replay.ts", "http/server.ts"].map(load));
  const db = new Db(join(dir, `harness-${signatureToleranceSeconds}.db`));
  migrate(db);
  const clock = () => new Date();
  const log = new Logger(() => {});
  const box = new SecretBox("invented key of a temporary database");
  const orders = new OrderService({
    db, log, orders: new stores.OrderRepo(db, clock), products: new stores.ProductRepo(db, clock), secrets: new stores.OrderSecretRepo(db, box, log), jobs: new JobRepo(db, clock), releases: new ReleaseRepo(db, clock),
    jobMaxAttempts: 1, onQueued: () => {}, worldPolicy: { allowedHosts: [] },
  });
  const config = { name: "week-2-front-door", version: "0", repoUrl: "", codingHarnesses: [], models: [], signingKey: signingKey(SECRET), maxBodyBytes: 1_000_000, signatureToleranceSeconds };
  const createMcpServer = () => buildMcpServer({ config, orders, deliveries: {}, log });
  const dispatcher = new ToolDispatcher(createMcpServer);
  const server = createFrontDoor({ config, log, createMcpServer, replay: new WebhookReplayGate(new MessageRepo(db, box, clock), dispatcher, log) }) as Server;
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, count: (table) => db.get(`SELECT COUNT(*) AS n FROM ${table}`).n as number, close: () => { server.closeAllConnections(); server.close(); void dispatcher.close(); db.close(); } };
}

/** What our adapter does with a harness, in the same steps for both. */
async function steps(url: string): Promise<Record<string, unknown>> {
  const access = (change: Partial<FactoryAccess> = {}): FactoryAccess => ({ ...new StandInHarness().access, url, ...change });
  const channel = (change: Partial<FactoryAccess> = {}, wall = () => new Date()) => new FactoryChannel({ access: () => access(change), clock: () => new Date("2027-01-05T10:00:00Z"), wall });
  const payload = { customer: "invented-team", product: "delivery-harness", version: "1.0.0", price: { currency: "USD", amount: 1 }, work: "an invented tool", agreed_on: "2027-01-04", requirements: [{ fact: "written-spec", question: "Is it written down?", answer: "yes" }] };
  const request = (idempotencyKey: string): ServiceRequest => ({ idempotencyKey, kind: "pilot_order", payload, signal: AbortSignal.timeout(10_000) });
  const refusal = (act: Promise<unknown>) => act.then(() => "accepted", (error: unknown) => (error instanceof NotAppliedError ? "certainly not placed" : `unclear: ${errorMessage(error)}`));
  const harness = channel();
  return {
    unknown_before: await harness.lookup.find(request("act_1")),
    placed: await harness.send(request("act_1")),
    found: (await harness.lookup.find(request("act_1"))).status,
    the_same_again: await harness.send(request("act_1")),
    status: await harness.progress("act_1", AbortSignal.timeout(10_000)),
    status_again: (await harness.progress("act_1", AbortSignal.timeout(10_000))).state,
    wrong_secret: await refusal(channel({ signingSecret: `whsec_${Buffer.alloc(32, 9).toString("base64")}` }).send(request("act_2"))),
    signature_older_than_its_default: await refusal(channel({}, () => new Date(Date.now() - 360_000)).send(request("act_2"))),
    nothing_came_of_these: (await harness.lookup.find(request("act_2"))).status,
  };
}

/** Why "unknown" is no proof after any fixed time: a harness with another setting takes an order whose signature is 50 minutes old. And why a repeat of ours is one order. */
async function repeats(url: string): Promise<Record<string, unknown>> {
  const access = () => ({ ...new StandInHarness().access, url });
  const request: ServiceRequest = { idempotencyKey: "act_3", kind: "pilot_order", payload: { customer: "invented-team", product: "delivery-harness", version: "1.0.0", price: { currency: "USD", amount: 1 }, work: "an invented tool", agreed_on: "2027-01-04", requirements: [{ fact: "written-spec", question: "Is it written down?", answer: "yes" }] }, signal: AbortSignal.timeout(10_000) };
  const at = (minutesAgo: number) => new FactoryChannel({ access, clock: () => new Date("2027-01-05T10:00:00Z"), wall: () => new Date(Date.now() - minutesAgo * 60_000) });
  const first = await at(50).send(request);
  const again = await at(0).send(request);
  return { order_with_a_signature_of_50_minutes_ago: "accepted", sent_again: JSON.stringify(first) === JSON.stringify(again) ? "the first answer, no second order" : "another answer" };
}

const dir = mkdtempSync(join(tmpdir(), "dma-compatibility-"));
const standIn = await new StandInHarness().start();
const real = await realFrontDoor(dir);
const patient = await realFrontDoor(dir, 3_600);
try {
  const [theirs, ours] = [await steps(real.url), await steps(standIn.url)];
  assert.deepEqual(theirs, ours, "the stand-in behaves differently from the real front door");
  const stored = { orders: real.count("orders"), jobs_waiting_for_a_worker_that_does_not_exist: real.count("jobs") };
  assert.deepEqual(stored, { orders: 1, jobs_waiting_for_a_worker_that_does_not_exist: 1 });
  const longer = { ...await repeats(patient.url), orders: patient.count("orders"), jobs: patient.count("jobs") };
  assert.deepEqual([longer.orders, longer.jobs], [1, 1]);
  assert.equal(git("status", "--porcelain"), before, "the Week 2 repository changed");
  console.log(JSON.stringify({ our_git_sha: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), week2_git_sha: git("rev-parse", "HEAD"), same_as_the_stand_in: true, stored_in_the_temporary_database: stored, week2_repository_unchanged: true, results: theirs, with_a_longer_signature_tolerance: longer }, null, 2));
} finally {
  real.close();
  patient.close();
  await standIn.stop();
  rmSync(dir, { recursive: true, force: true });
}
