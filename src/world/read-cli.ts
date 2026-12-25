import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../config.ts";
import { isSecretName, Logger, redact } from "../log.ts";
import { appendLine, evidenceDir, READS } from "../ops/evidence.ts";
import { installOfflineGuard } from "../safety/offline-guard.ts";
import { localKey, SecretBox } from "../secrets.ts";
import { Store } from "../store/store.ts";
import { delay } from "../util.ts";
import type { WorldTool } from "./catalogue.ts";
import { SIM_HOURS_HOST, worldProblem } from "./destination.ts";
import { READ_ONLY_TOOLS, readWorld, type WorldRead } from "./read-only.ts";

// npm run world:read -- [--wait] <tool> ['{"argument":"value"}'] [<tool> ...]
// Reads the world of the open session with tools that change nothing, and keeps the answers beside the other evidence of the session.
// --wait: begins when the next session has opened and its tools are recorded. A session may be over after a few minutes.
const log = new Logger();
const wait = process.argv[2] === "--wait";
const reads: WorldRead[] = [];
for (const part of process.argv.slice(wait ? 3 : 2)) {
  if (part.startsWith("{") && reads.length > 0) reads.at(-1)!.arguments = JSON.parse(part) as Record<string, unknown>;
  else reads.push({ tool: part, arguments: {} });
}
const { stateDir } = loadConfig(process.env);
const store = Store.forMarket(join(stateDir, "operator.db"));
try {
  if (reads.length === 0) throw new Error("name at least one tool");
  const unknown = reads.map(({ tool }) => tool).find((tool) => !READ_ONLY_TOOLS.has(tool));
  if (unknown) throw new Error(`${unknown} is not on the list of tools that only read`);
  if (wait) {
    const before = store.sessions.current()?.run_id;
    log.info("waiting for the next session; Ctrl-C ends this");
    const ready = () => { const next = store.sessions.current(); return next && next.run_id !== before && next.world_token && existsSync(join(evidenceDir(stateDir, next.run_id), "world-tools.json")); };
    while (!ready()) await delay(500);
  }
  const session = store.sessions.current();
  if (!session?.world_token) throw new Error("no session with access to its world is open");
  const world = (JSON.parse(session.request_json) as { world: Record<string, unknown> }).world;
  const expiresAt = String(world["expires_at"] ?? "");
  const unusable = session.world_problem ?? worldProblem(session.world_url, expiresAt, store.wall());
  if (unusable) throw new Error(`the world cannot be used: ${unusable}`);
  const token = new SecretBox(localKey(stateDir, "state")).open(session.world_token);
  log.registerSecret(token);
  for (const [name, value] of Object.entries(world)) if (isSecretName(name) && typeof value === "string") log.registerSecret(value);
  const folder = evidenceDir(stateDir, session.run_id);
  const list = join(folder, "world-tools.json");
  if (!existsSync(list)) throw new Error("the tools of this world have not been recorded yet");
  installOfflineGuard([SIM_HOURS_HOST]);
  await readWorld({ url: session.world_url, token, expiresAt }, reads, {
    published: (JSON.parse(readFileSync(list, "utf8")) as { tools: WorldTool[] }).tools,
    problem: () => {
      const now = store.sessions.current();
      if (now?.run_id !== session.run_id || now.state !== "open") return "the session is over";
      return store.killSwitch.current() ? "the kill switch is on" : null;
    },
    answered: (answer) => {
      const kept = redact({ ...answer, text: undefined, answer: parsed(answer.text) }, log.secrets);
      appendLine(join(folder, READS), kept);
      console.log(JSON.stringify(kept, null, 1));
    },
  });
} catch (error) {
  log.error("nothing more was read", { error });
  process.exitCode = 1;
} finally { store.close(); }

function parsed(text: string): unknown {
  try { return JSON.parse(text) as unknown; } catch { return text; }
}
