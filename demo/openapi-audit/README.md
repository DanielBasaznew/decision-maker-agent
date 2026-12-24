# OpenAPI readiness audit: demonstration

This is the evidence behind the `spec-readiness-audit` product. It is a demonstration. The checks themselves are in [src/delivery/](../../src/delivery/README.md), which delivers the product.

- `npm run demo:audit` reads [sample-openapi.json](sample-openapi.json), an invented API with one planted gap per check, and writes [report.md](report.md). It runs offline.
- `test/openapi-audit.test.ts` confirms that every planted gap is found, that a repaired copy has no findings, and that the committed report is current.

**Shown:** eight mechanical checks find missing or broken parts of an OpenAPI 3.x description and give the location of each.

**Not shown:** results on a customer's specification, YAML input, OpenAPI 2.0, references to other files, or whether the documented behaviour is right. A person must judge what matters for the customer.
