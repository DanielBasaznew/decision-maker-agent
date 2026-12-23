import { readFileSync, writeFileSync } from "node:fs";
import { auditOpenApi, renderReport } from "./audit.ts";

const sample = new URL("sample-openapi.json", import.meta.url);
const document = JSON.parse(readFileSync(sample, "utf8"));
const report = renderReport("sample-openapi.json", auditOpenApi(document));
writeFileSync(new URL("report.md", import.meta.url), report);
process.stdout.write(report);
