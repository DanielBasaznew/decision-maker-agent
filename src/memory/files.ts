import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { canonicalJson, sha256Hex } from "../util.ts";
import { describe, trace } from "./describe.ts";
import { MemoryError, type Memory } from "./memory.ts";
import type { Entry } from "./schema.ts";

const NOTICE = "<!-- Written from the memory database. Nothing reads this file back, and an edit is overwritten. -->";
const SCOPES = ["prospect", "operational", "business"];

/** Every memory file as it should be now: path and content. The same database and registry always give the same bytes. */
export function renderMemory(memory: Memory): Map<string, string> {
  const files = new Map<string, string>();
  for (const id of memory.prospects()) {
    files.set(`prospect/${id}.md`, renderProspect(memory, id));
    files.set(`operational/${id}.md`, renderWork(memory, id));
  }
  files.set("operational/general.md", page("Work that concerns no single prospect", entries(memory.entries({ scope: "operational", prospect: null, includeReplaced: true }))));
  files.set("business/general.md", renderBusiness(memory));
  return files;
}

/**
 * Makes the files match the database: writes what differs and removes what should not exist, such as a hand-made file or that
 * of a forgotten prospect. It holds the write lock, so two processes cannot leave an older version behind.
 */
export function syncMemoryFiles(memory: Memory, directory: string): { written: string[]; removed: string[] } {
  return memory.store.db.tx(() => {
    const wanted = renderMemory(memory);
    const written = [...wanted].filter(([path, content]) => read(join(directory, path)) !== content).map(([path, content]) => {
      writeAtomic(join(directory, path), content);
      return path;
    });
    const removed = SCOPES.flatMap((scope) => existsSync(join(directory, scope)) ? readdirSync(join(directory, scope)).map((name) => `${scope}/${name}`) : []).filter((path) => !wanted.has(path));
    for (const path of removed) rmSync(join(directory, path), { recursive: true });
    return { written, removed };
  });
}

/** Refreshes the files now and after every change. */
export function keepMemoryFiles(memory: Memory, directory: string): void {
  memory.onChange = () => { syncMemoryFiles(memory, directory); };
  memory.onChange();
}

/**
 * Copies the memory of this moment to week-N, with a manifest that names the run and the hash of each file. Repeating it
 * changes nothing. An existing snapshot with other content is refused, because a snapshot is a record and not a view.
 */
export function exportSnapshot(memory: Memory, target: string, info: { week: number; runId: string }): string {
  if (!Number.isInteger(info.week) || info.week < 1 || !/^[A-Za-z0-9-]+$/.test(info.runId)) throw new MemoryError("a snapshot needs a week number and the ID of its trace run");
  const files = memory.store.db.tx(() => renderMemory(memory));
  const hashes = Object.fromEntries([...files].map(([path, content]) => [path, sha256Hex(content)]));
  files.set("manifest.json", JSON.stringify({ week: info.week, run_id: info.runId, registry_versions: memory.registry.versions, files: JSON.parse(canonicalJson(hashes)) }, null, 2) + "\n");
  const directory = join(target, `week-${info.week}`);
  if (existsSync(directory)) {
    const existing = readdirSync(directory, { recursive: true, withFileTypes: true }).filter((item) => item.isFile()).length;
    if (existing !== files.size || [...files].some(([path, content]) => read(join(directory, path)) !== content)) throw new MemoryError(`${directory} already holds a different snapshot`);
    return directory;
  }
  const partial = `${directory}.partial`;
  rmSync(partial, { recursive: true, force: true });
  for (const [path, content] of files) writeAtomic(join(partial, path), content);
  renameSync(partial, directory);
  return directory;
}

function renderProspect(memory: Memory, id: string): string {
  const optOuts = memory.optOuts(id);
  const all = memory.entries({ scope: "prospect", prospect: id, includeReplaced: true });
  const known = all.filter((entry) => entry.kind !== "message");
  const turns = memory.thread(id);
  const tombstones = memory.tombstones(id);
  return page(`Prospect ${id}`,
    `**Contact:** ${optOuts.length === 0 ? "no opt-out on record" : optOuts.map((entry) => `${entry.person ?? "the whole team"} opted out on ${entry.at.slice(0, 10)} (${entry.source})`).join("; ")}`,
    "## What we know", entries(known.filter((entry) => entry.status === "active")),
    "## Conversation", turns.length === 0 ? "None." : turns.map((turn) => `**${turn.at}, ${turn.direction}${turn.person ? `, ${turn.person}` : ""}** [${turn.id}]\n\n${quote(turn.text)}`).join("\n\n"),
    "## Replaced", entries(known.filter((entry) => entry.status === "superseded")),
    "## Forgotten on request", tombstones.length === 0 ? "None." : tombstones.map((row) => `- ${row.entry_id ?? `Everything about ${row.person_id ?? "this team"} up to then`}, ${row.forgotten_at}, by ${row.requested_by}, request ${row.request_ref}`).join("\n"));
}

function renderWork(memory: Memory, id: string): string {
  const all = memory.entries({ scope: "operational", prospect: id, includeReplaced: true });
  const actions = (["message", "approval_request", "pilot_order"] as const).flatMap((kind) => memory.actions(kind, id));
  return page(`Our work for ${id}`,
    "## Promises, specifications and risks", entries(all.filter((entry) => entry.status === "active")),
    "## Messages, approvals and orders", "From the action ledger, which is the only record of what was sent.",
    actions.length === 0 ? "None." : actions.map((action) => `- ${action.kind} "${action.business_key}": ${action.state}, ${action.attempts} sent, ${action.updated_at} [${action.action_id}]`).join("\n"),
    "## Replaced", entries(all.filter((entry) => entry.status === "superseded")));
}

function renderBusiness(memory: Memory): string {
  const all = memory.entries({ scope: "business", includeReplaced: true });
  return page("Business",
    "## Offer, prices, rules and goals in force",
    "These facts live only in the registries. This list names the versions that were in force; OFFER.md and RULES.md show the current text.",
    Object.entries(memory.registry.versions).map(([record, version]) => `- ${record} ${version}`).join("\n"),
    "## Owner's answers, style notes and lessons", entries(all.filter((entry) => entry.status === "active")),
    "## Replaced", entries(all.filter((entry) => entry.status === "superseded")));
}

function entries(list: Entry[]): string {
  if (list.length === 0) return "None.";
  return list.map((entry) => [
    `- **${entry.kind} ${entry.key}**${entry.person ? ` (${entry.person})` : ""} ${trace(entry)}, by ${entry.writtenBy}, recorded ${entry.recordedAt}${entry.supersededBy ? `, replaced by ${entry.supersededBy}` : ""}`,
    quote(describe(entry), "  "),
  ].join("\n\n")).join("\n");
}

/** Remembered text stays inside a quotation, whatever it contains, so it cannot pass for a heading or a note of ours. */
function quote(text: string, indent = ""): string {
  return text.split(/\r\n|[\n\r\u2028\u2029]/).map((line) => `${indent}> ${line.replace(/[<&]/g, (c) => (c === "<" ? "&lt;" : "&amp;"))}`).join("\n");
}

function page(title: string, ...blocks: string[]): string {
  return [NOTICE, `# ${title}`, ...blocks].join("\n\n") + "\n";
}

function read(path: string): string | undefined {
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

function writeAtomic(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.tmp`;
  const file = openSync(temporary, "w", 0o600);
  try {
    writeFileSync(file, content);
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
  renameSync(temporary, path);
}
