import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { allPassages, internalReference, renderMessage, WordingError } from "../src/messages/wording.ts";
import { loadRegistry } from "../src/registry/load.ts";
import { registryWith } from "./support/mock-provider.ts";

const registry = loadRegistry("registries");

describe("what a prospect reads", () => {
  it("every passage is the registry's own wording, and a claim always has its qualifier", () => {
    const passages = allPassages(registry);
    for (const product of registry.liveProducts()) {
      for (const { id, claim, qualifier } of registry.sellableClaims(product.id)) {
        const { text } = renderMessage(`{{${id}}}`, registry);
        assert.ok(text.includes(claim) && text.includes(qualifier));
      }
    }
    assert.equal(new Set(passages.map((passage) => passage.ref)).size, passages.length);
    assert.ok(passages.every(({ text }) => internalReference(text) === undefined));
  });

  it("refuses unknown and withdrawn references, open braces and every internal name in the text", () => {
    const withdrawn = registryWith((data) => { data.products[0]!.capabilities[0]!.status = "needs_reverification"; });
    assert.throws(() => renderMessage("{{EV-P1-01}}", withdrawn), WordingError);
    for (const text of ["{{EV-P9-99}}", "{{ }}", "{{EV-P1-01", "as shown in EV-P1-05", "see ev-p1-05", "RULE-03 forbids it", "per DEC-07", "PRICE-delivery-harness-pilot", "mem_0123456789ab"]) {
      assert.throws(() => renderMessage(text, registry), WordingError, text);
    }
    assert.deepEqual(renderMessage("We are price-sensitive too. Every rule-based check has limits.", registry).evidence, []);
  });
});
