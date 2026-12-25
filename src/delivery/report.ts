import type { Order } from "../policy/order.ts";
import type { Product } from "../registry/schema.ts";
import { CHECKS, examineOpenApi, isMandatory, type Coverage, type Finding } from "./openapi-audit.ts";

export interface Audited { name: string; sha256: string; findings: Finding[]; coverage: Coverage }
export const audited = (name: string, sha256: string, document: unknown): Audited => ({ name, sha256, ...examineOpenApi(document) });

type Priority = 1 | 2 | 3;
const PRIORITIES: Record<Priority, string> = { 1: "Before anybody builds on it", 2: "Before the first integration test", 3: "Before real use" };
/** For each check: how urgent it is, what happens if nothing is done, and what to change. The first priority is for what OpenAPI requires, whatever stands here. */
const ADVICE: Record<string, { priority: Priority; why: string; change: string; mandatory?: { why: string; change: string } }> = {
  "OA-01": { priority: 3, why: "Generated clients then invent a name for the operation, and it may change with the generator.", change: "Give each operation a short, unique operationId.", mandatory: { why: "Two operations with one name overwrite each other in a generated client.", change: "Rename one of the two operations." } },
  "OA-02": { priority: 2, why: "A client cannot tell a wrong request from an outage, so each team guesses how to react.", change: "Describe at least the errors that a caller can cause, with their schema, or a default response." },
  "OA-03": { priority: 2, why: "Nobody can write or check code that reads the answer.", change: "Give the response a schema." },
  "OA-04": { priority: 2, why: "Nobody knows which fields to send, or which are required.", change: "Give the request body a schema, with its required fields." },
  "OA-05": { priority: 3, why: "After a lost answer a caller must repeat the request or give up, and a repeat may create a second record.", change: "Accept an Idempotency-Key header and describe what a repeat returns. If a repeat is harmless, say so in the description instead." },
  "OA-06": { priority: 2, why: "A reader cannot tell whether the operation is meant to be public.", change: "State the security of the operation, or an empty list if it is public.", mandatory: { why: "The operation asks for a kind of access that the document never describes, so nobody can call it.", change: "Declare the scheme under components/securitySchemes, or correct its name." } },
  "OA-07": { priority: 1, why: "The address of the operation cannot be built from the document.", change: "Declare the parameter with in: path and required: true." },
  "OA-08": { priority: 1, why: "Tools refuse the document or leave the part out, so what is meant stays unknown.", change: "Add the missing part, or correct the reference." },
};

const cell = (text: string) => text.replaceAll("|", "\\|").replace(/\s+/g, " ");
const code = (text: string) => `\`${cell(text).replaceAll("`", "'")}\``;
const many = (count: number, one: string, more = `${one}s`) => `${count} ${count === 1 ? one : more}`;
interface Row { name: string; finding: Finding }
const table = (rows: Row[]) => rows.length === 0 ? ["None."]
  : ["| Document | Check | Location | Finding |", "| --- | --- | --- | --- |", ...rows.map(({ name, finding }) => `| ${cell(name)} | ${finding.check} | ${code(finding.location)} | ${cell(finding.message)} |`)];

/** One change to make, for all the places where it is needed, with the most urgent first. */
function changes(all: Row[]) {
  const groups = new Map<string, { check: string; must: boolean; rows: Row[] }>();
  for (const row of all) {
    const must = isMandatory(row.finding);
    const key = `${row.finding.check}:${must}`;
    groups.set(key, { check: row.finding.check, must, rows: [...(groups.get(key)?.rows ?? []), row] });
  }
  return [...groups.values()].map(({ check, must, rows }) => {
    const advice = ADVICE[check]!;
    return { check, must, rows, priority: must ? 1 as Priority : advice.priority, ...(must && advice.mandatory ? advice.mandatory : { why: advice.why, change: advice.change }) };
  }).sort((a, b) => a.priority - b.priority || b.rows.length - a.rows.length || a.check.localeCompare(b.check));
}

/**
 * The report of a specification audit: a recommendation, the changes in the order in which they matter, every gap with its place, the criteria apart
 * by what is mandatory and what we propose, and what was not checked. It is prepared by code. The owner reads it before anybody gets it.
 */
export function renderAudit(order: Pick<Order, "customer" | "work">, documents: readonly Audited[], { pricing, limitations }: Pick<Product, "pricing" | "limitations">): string {
  const all = documents.flatMap(({ name, findings }) => findings.map((finding) => ({ name, finding })));
  const must = all.filter(({ finding }) => isMandatory(finding));
  const advice = all.filter(({ finding }) => !isMandatory(finding));
  const empty = documents.filter(({ coverage }) => coverage.operations === 0);
  const unchecked = documents.flatMap(({ name, coverage }) => coverage.not_checked.map((place) => `${cell(name)}, ${code(place)}`));
  const recommendation = must.length > 0 || empty.length > 0 ? "not ready" : advice.length > 0 ? "ready with changes" : "ready";
  const todo = changes(all);
  const looked = (id: string) => documents.reduce((sum, { coverage }) => sum + coverage.looked_at[id]!, 0);
  const verdict = (id: string) => { const found = all.filter(({ finding }) => finding.check === id).length; return found > 0 ? `**Not met**, ${many(found, "gap")}` : looked(id) === 0 ? "Nothing to check here" : `Met in all ${looked(id)}`; };
  return [
    `# OpenAPI specification readiness audit for ${order.customer}`, "", `**Scope, in the customer's words:** ${order.work}`, "", `**Included:** ${pricing.pilot.includes}`, "",
    `**Recommendation: ${recommendation}.** ${must.length} mandatory and ${advice.length} proposed change(s) in ${documents.length} document(s).${empty.length > 0 ? ` ${empty.map(({ name }) => cell(name)).join(", ")} describes no operation that could be checked, so there is nothing yet to build on.` : ""}${unchecked.length > 0 ? ` ${many(unchecked.length, "part was", "parts were")} not checked, see below.` : ""}`, "",
    "## What to change, in this order", "",
    ...(todo.length === 0 ? ["Nothing that our checks can see."] : ([1, 2, 3] as const).flatMap((priority) => {
      const now = todo.filter((change) => change.priority === priority);
      return now.length === 0 ? [] : [`### ${priority}. ${PRIORITIES[priority]}`, "", ...now.map(({ check, must: required, rows, why, change }) => `- **${change}** ${why} ${required ? "OpenAPI requires it" : "Our advice"}: ${check}, ${many(rows.length, "place")}, first ${code(rows[0]!.finding.location)}.`), ""];
    })), ...(todo.length === 0 ? [""] : []),
    "## Documents", "", "| Document | API | Operations | Findings | SHA-256 |", "| --- | --- | ---: | ---: | --- |",
    ...documents.map(({ name, sha256, coverage, findings }) => `| ${cell(name)} | ${cell(coverage.title)} ${cell(coverage.version)}, OpenAPI ${cell(coverage.openapi)} | ${coverage.operations} | ${findings.length} | ${sha256} |`), "",
    "## Mandatory: OpenAPI 3.x requires it", "", ...table(must), "", "## Proposed: our advice", "", ...table(advice), "",
    "## Acceptance criteria that were checked", "", "The document is ready when each of these is met.", "", ...Object.entries(CHECKS).map(([id, rule]) => `- ${id}: ${rule}. ${verdict(id)}.`), "",
    "## What this report does not say", "", ...(unchecked.length > 0 ? ["These parts stand in other files or are of a kind that our checks do not read:", "", ...unchecked.map((place) => `- ${place}`), ""] : []), ...limitations.map((text) => `- ${text}`), "",
  ].join("\n");
}
