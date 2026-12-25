import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { auditOpenApi, examineOpenApi, isMandatory } from "../../src/delivery/openapi-audit.ts";
import { audited, renderAudit } from "../../src/delivery/report.ts";
import { Registry, readRegistry } from "../../src/registry/load.ts";

const product = new Registry(readRegistry("registries")).product("spec-readiness-audit");
const spec = (name: string) => JSON.parse(readFileSync(new URL(`../../demo/delivery/specs/${name}.json`, import.meta.url), "utf8"));
const report = (...documents: [name: string, document: unknown][]) =>
  renderAudit({ customer: "Invented Ltd", work: "our API" }, documents.map(([name, document]) => audited(name, "0".repeat(64), document)), product);
const api = (paths: unknown, more: object = {}) => ({ openapi: "3.0.3", info: { title: "T", version: "1" }, security: [], paths, ...more });
const get = (more: object) => ({ get: { operationId: "a", responses: { 200: { description: "" }, 400: { description: "" } }, ...more } });
const found = (document: unknown) => auditOpenApi(document).map(({ check, location }) => `${check} ${location}`);

describe("what the audit finds in a specification", () => {
  it("nothing in a complete one, and it says what it has looked at", () => {
    const { findings, coverage } = examineOpenApi(spec("pallet-bookings"));
    assert.deepEqual([findings, coverage.operations, coverage.not_checked], [[], 7, []]);
    assert.ok(Object.values(coverage.looked_at).every((times) => times > 0));
  });

  it("each gap of a hurried one, and which of them OpenAPI itself forbids", () => {
    const findings = auditOpenApi(spec("dock-appointments"));
    const places = (mandatory: boolean) => findings.filter((finding) => isMandatory(finding) === mandatory).map(({ check, location }) => `${check} ${location}`);
    assert.deepEqual(places(true), [
      "OA-01 GET /appointments/{id}", "OA-06 POST /appointments/{id}/check-in", "OA-07 GET /appointments/{id}",
      "OA-08 #/components/schemas/Appointment/properties/state", "OA-08 #/paths//appointments/{id}/check-in/post/requestBody/content/application/json/schema",
    ]);
    assert.deepEqual(places(false), [
      "OA-01 DELETE /appointments/{id}", "OA-02 DELETE /appointments/{id}", "OA-02 GET /appointments", "OA-03 GET /docks", "OA-04 POST /appointments",
      "OA-05 POST /appointments", "OA-05 POST /appointments/{id}/check-in", "OA-06 DELETE /appointments/{id}",
    ]);
  });

  it("no gap where the part stands in another file: it is named as not checked", () => {
    const parameter = { $ref: "shared.json#/Id" };
    const { findings, coverage } = examineOpenApi(api({ "/a/{id}": get({ parameters: [parameter], requestBody: { $ref: "bodies.json" } }), "/b": { $ref: "b.json" } }));
    assert.deepEqual(findings, []);
    assert.deepEqual(coverage.not_checked, ["GET /a/{id}, parameter: shared.json#/Id", "GET /a/{id}, request body: bodies.json", "path /b: b.json"]);
  });

  it("references with an encoded brace, into a list, and to a whole path, and no false one in an example", () => {
    const paths = {
      "/a/{id}": get({ parameters: [{ name: "id", in: "path", required: true }] }),
      "/b/{id}": { get: { operationId: "b", parameters: [{ $ref: "#/paths/~1a~1%7Bid%7D/get/parameters/0" }], responses: { default: { description: "", content: { x: { schema: {}, example: { $ref: "#/nowhere" } } } } } } },
      "/c/{id}": { $ref: "#/components/pathItems/C" },
    };
    const gap = { get: { operationId: "c", responses: {} } };
    assert.deepEqual(found(api(paths, { components: { pathItems: { C: gap } } })), ["OA-02 GET /c/{id}", "OA-07 GET /c/{id}"]);
    // A field may be called "example". What it refers to counts.
    assert.deepEqual(found(api({}, { components: { schemas: { A: { properties: { example: { $ref: "#/nowhere" } } } } } })), ["OA-08 #/components/schemas/A/properties/example"]);
  });

  it("a kind of access that is asked for and never declared", () => {
    const paths = { "/a": get({ security: [{ key: [] }, {}] }) };
    assert.deepEqual(found(api(paths)), ["OA-06 GET /a"]);
    assert.deepEqual(found(api(paths, { components: { securitySchemes: { key: { type: "http", scheme: "basic" } } } })), []);
  });
});

describe("the report for the customer", () => {
  it("puts what is mandatory first, and gives a reason and a place for each change", () => {
    const text = report(["dock.json", spec("dock-appointments")]);
    assert.match(text, /\*\*Recommendation: not ready\.\*\* 5 mandatory and 8 proposed change\(s\) in 1 document\(s\)\. 2 parts were not checked/);
    const order = ["### 1. Before anybody builds on it", "### 2. Before the first integration test", "### 3. Before real use", "## Mandatory", "## Proposed", "carriers.json"].map((part) => text.indexOf(part));
    assert.ok(order.every((at, index) => at > (order[index - 1] ?? 0)), String(order));
    assert.match(text, /- \*\*Declare the parameter with in: path and required: true\.\*\* [^\n]*OpenAPI requires it: OA-07, 1 place, first `GET \/appointments\/\{id\}`/);
  });

  it("says ready only when there was something to look at", () => {
    assert.match(report(["pallets.json", spec("pallet-bookings")]), /\*\*Recommendation: ready\.\*\* 0 mandatory and 0 proposed/);
    const empty = report(["pallets.json", spec("pallet-bookings")], ["empty.json", api({})]);
    assert.match(empty, /\*\*Recommendation: not ready\.\*\*[^\n]*empty\.json describes no /);
    assert.match(report(["empty.json", api({})]), /OA-01: [^\n]*Nothing to check here\./);
  });

  it("is ready with changes when only our advice is missing", () => {
    assert.match(report(["a.json", api({ "/a": { get: { operationId: "a", responses: { 200: { description: "" } } } } })]), /Recommendation: ready with changes\.\*\* 0 mandatory and 1 proposed/);
  });

  it("cannot be broken by a name in the document", () => {
    const text = report(["a|b.json", api({ "/x|`y`\n# Approved": { get: { responses: {} } } })]);
    assert.ok(!/^# Approved/m.test(text));
    assert.match(text, /\| a\\\|b\.json \| OA-02 \|/);
  });
});
