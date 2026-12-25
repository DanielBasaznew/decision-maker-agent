import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { RelayConnectionStatus } from "../relay/connection.ts";
import type { Store } from "../store/store.ts";
import { MIGRATIONS } from "../store/migrations.ts";
import { writeJson } from "./evidence.ts";

/** What the running program writes down about itself, so that another process can see it. No secret and no business fact stands in it. */
export interface Pulse { pid: number; git_sha: string | null; started_at: string; at: string; model: "on" | "off"; /** Only records what comes. */ capture: boolean; /** Works in the market of a session. */ market?: boolean; transport: "relay" | "https"; relay: (RelayConnectionStatus & { in_flight: number }) | null }

const FILE = "operator-health.json";
export const PULSE_MS = 10_000;

export const writePulse = (stateDir: string, pulse: Pulse): void => { writeJson(join(stateDir, FILE), pulse); };

/** The commit this program was started from, marked when files differ from it. null: this is no Git repository. */
export function gitSha(): string | null {
  try {
    const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return `${git("rev-parse", "HEAD")}${git("status", "--porcelain", "--untracked-files=no") === "" ? "" : "+changes"}`;
  } catch {
    return null;
  }
}

/** The endpoint holds this lock as long as its process lives, however that ends. */
export function isRunning(stateDir: string): boolean {
  const path = join(stateDir, "endpoint-lock.db");
  if (!existsSync(path)) return false;
  const db = new DatabaseSync(path);
  try {
    db.exec("BEGIN EXCLUSIVE; ROLLBACK");
    return false;
  } catch {
    return true;
  } finally {
    db.close();
  }
}

/** Is the program alive, does it reach Sim Hours, is its database sound, and may it work. */
export function health(store: Store, stateDir: string, now: Date) {
  const path = join(stateDir, FILE);
  const pulse = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Pulse) : null;
  const running = isRunning(stateDir);
  const age = pulse ? Math.round((now.getTime() - Date.parse(pulse.at)) / 1000) : null;
  const { db, killSwitch, sessions } = store;
  const session = sessions.current();
  const stop = killSwitch.current();
  // The stop that ended a simulation, such as the check of the contract, ends with the next one. Nothing is left for the owner to do.
  const endsByItself = stop !== undefined && !killSwitch.ownerStop();
  const last = db.get<{ tool: string | null; received_at: string; reply_status: string | null }>("SELECT tool, received_at, reply_status FROM endpoint_messages ORDER BY id DESC LIMIT 1");
  const answering = running && age !== null && age <= (3 * PULSE_MS) / 1000;
  const capture = running && pulse?.capture === true;
  const problems = [
    ...(running ? [] : ["the operator program does not run: npm run operator"]),
    ...(running && !answering ? ["the program runs, but has written no sign of life lately"] : []),
    ...(answering && pulse!.relay && !pulse!.relay.connected ? [`no connection to the relay: ${pulse!.relay.last_error ?? "it has not been opened yet"}`] : []),
    ...(stop && !endsByItself && !capture ? [`the kill switch is on (${stop.set_by}: ${stop.reason}): npm run owner -- resume`] : []),
    ...(answering && pulse!.model === "off" && !capture ? ["the program may not ask the model (DMA_OPERATOR_MODEL=off), so no agent can work"] : []),
    ...(answering && !capture && !pulse!.market ? ["the program does not work in the market of a session (DMA_OPERATOR_MARKET=off), so mails of its customers are only kept"] : []),
    ...(session?.state === "open" && session.world_problem ? [`the world of this session cannot be reached: ${session.world_problem}`] : []),
  ];
  return {
    ready_to_work: problems.length === 0 && !capture, problems,
    // Then the kill switch changes nothing here, but Sim Hours is told that the operator is stopped.
    ...(capture ? { only_records: { ready: problems.length === 0, tells_sim_hours: stop ? "stopped, because the kill switch is on" : "idle" } } : {}),
    program: { running, pid: running ? pulse?.pid ?? null : null, started_at: running ? pulse?.started_at ?? null : null, seconds_since_sign_of_life: running ? age : null, git_sha: pulse?.git_sha ?? null, model: pulse?.model ?? null, market: pulse?.market ?? null },
    relay: running ? pulse?.relay ?? null : null,
    last_call_of_sim_hours: last ?? null,
    kill_switch: stop ? { on: true, by: stop.set_by, reason: stop.reason, since: stop.at, ...(endsByItself ? { ends: "with the start of the next session" } : {}) } : { on: false },
    session: session ? { run: session.run_id, state: session.state, virtual_now: session.virtual_now } : null,
    database: { integrity: db.all<{ quick_check: string }>("PRAGMA quick_check").map(({ quick_check }) => quick_check).join("; "), schema: db.get<{ n: number }>("SELECT MAX(version) AS n FROM schema_migrations")!.n, newest_schema: MIGRATIONS.at(-1)!.version },
  };
}
