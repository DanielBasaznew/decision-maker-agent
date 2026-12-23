import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { auditOpenApi, CHECKS, renderReport } from "../demo/openapi-audit/audit.ts";

const read = (name: string) => readFileSync(new URL(`../demo/openapi-audit/${name}`, import.meta.url), "utf8");

describe("OpenAPI readiness demonstration", () => {
  it("finds each planted gap once, at the right place", () => {
    const findings = auditOpenApi(JSON.parse(read("sample-openapi.json")));
    assert.deepEqual(findings.map((f) => [f.check, f.location]), [
      ["OA-01", "GET /parcels/{parcelId}"],
      ["OA-02", "DELETE /parcels/{parcelId}"],
      ["OA-03", "GET /parcels/{parcelId}"],
      ["OA-04", "POST /parcels"],
      ["OA-05", "POST /parcels"],
      ["OA-06", "DELETE /parcels/{parcelId}"],
      ["OA-07", "DELETE /parcels/{parcelId}"],
      ["OA-08", "#/paths/~1parcels/get/responses/200/content/application~1json/schema".replaceAll("~1", "/")],
    ]);
    assert.deepEqual([...new Set(findings.map((f) => f.check))], Object.keys(CHECKS));
  });

  it("reports nothing once the gaps are repaired", () => {
    const api = JSON.parse(read("sample-openapi.json"));
    const schema = { $ref: "#/components/schemas/Parcel" };
    const one = api.paths["/parcels/{parcelId}"];
    one.get.operationId = "getParcel";
    one.get.responses["200"].content["application/json"].schema = schema;
    one.parameters = one.get.parameters;
    one.delete.security = [];
    one.delete.responses["404"] = { description: "Unknown parcel" };
    api.paths["/parcels"].post.requestBody.content["application/json"].schema = schema;
    api.paths["/parcels"].post.parameters = [{ $ref: "#/components/parameters/Key" }];
    api.components.parameters = { Key: { name: "Idempotency-Key", in: "header", schema: { type: "string" } } };
    api.components.schemas.ParcelList = { type: "array", items: schema };
    assert.deepEqual(auditOpenApi(api), []);
  });

  it("refuses input that is not OpenAPI 3.x, and survives a reference loop", () => {
    assert.throws(() => auditOpenApi({ swagger: "2.0", paths: {} }), /not an OpenAPI 3\.x document/);
    assert.throws(() => auditOpenApi(null), /not an OpenAPI 3\.x document/);
    const loop = { openapi: "3.0.3", paths: {}, components: { schemas: { A: { $ref: "#/components/schemas/A" } } } };
    assert.deepEqual(auditOpenApi(loop).map((f) => f.check), ["OA-08"]);
  });

  it("matches the committed report", () => {
    assert.equal(read("report.md"), renderReport("sample-openapi.json", auditOpenApi(JSON.parse(read("sample-openapi.json")))));
  });
});
