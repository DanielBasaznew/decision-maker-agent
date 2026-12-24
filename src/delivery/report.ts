import type { Order } from "../policy/order.ts";
import type { Product } from "../registry/schema.ts";
import { auditOpenApi, CHECKS, type Finding } from "./openapi-audit.ts";

/** Asked for by OpenAPI 3.x itself. The other checks are our advice, and the report says so. */
const mandatory = ({ check, message }: Finding): boolean => check === "OA-07" || check === "OA-08" || (check === "OA-01" && message !== "no operationId");

export interface Audited { name: string; sha256: string; findings: Finding[] }
export const audited = (name: string, sha256: string, document: unknown): Audited => ({ name, sha256, findings: auditOpenApi(document) });

const cell = (text: string) => text.replaceAll("|", "\\|").replace(/\s+/g, " ");
const table = (rows: { name: string; finding: Finding }[]) => rows.length === 0 ? ["None."]
  : ["| Document | Check | Location | Finding |", "| --- | --- | --- | --- |", ...rows.map(({ name, finding }) => `| ${cell(name)} | ${finding.check} | \`${cell(finding.location).replaceAll("`", "'")}\` | ${cell(finding.message)} |`)];

/**
 * The report of a specification audit: the gaps with their places, the criteria apart by what is mandatory and what we propose, and a
 * recommendation. It is prepared by code and says what was not checked. The owner reads it before anybody gets it.
 */
export function renderAudit(order: Pick<Order, "customer" | "work">, documents: readonly Audited[], { pricing, limitations }: Pick<Product, "pricing" | "limitations">): string {
  const all = documents.flatMap(({ name, findings }) => findings.map((finding) => ({ name, finding })));
  const must = all.filter(({ finding }) => mandatory(finding));
  const advice = all.filter(({ finding }) => !mandatory(finding));
  const recommendation = must.length > 0 ? "not ready" : advice.length > 0 ? "ready with changes" : "ready";
  return [
    `# OpenAPI specification readiness audit for ${order.customer}`, "", `**Scope, in the customer's words:** ${order.work}`, "", `**Included:** ${pricing.pilot.includes}`, "", `**Recommendation: ${recommendation}.** ${must.length} mandatory and ${advice.length} proposed change(s) in ${documents.length} document(s).`, "",
    "## Documents", "", ...documents.map(({ name, sha256 }) => `- ${name} (sha256 ${sha256})`), "",
    "## Mandatory: OpenAPI 3.x requires it", "", ...table(must), "", "## Proposed: our advice", "", ...table(advice), "",
    "## Acceptance criteria that were checked", "", ...Object.entries(CHECKS).map(([id, rule]) => `- ${id}: ${rule}. ${all.some(({ finding }) => finding.check === id) ? "Not met" : "Met"}.`), "",
    "## What this report does not say", "", ...limitations.map((text) => `- ${text}`), "",
  ].join("\n");
}
