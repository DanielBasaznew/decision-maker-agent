import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assess, recommend, type Evidence } from "../../src/discovery/assess.ts";
import { checkAnswer } from "../../src/discovery/quotes.ts";
import { loadRegistry } from "../../src/registry/load.ts";

const registry = loadRegistry("registries");
const HARNESS = "delivery-harness";
const AUDIT = "spec-readiness-audit";
const price = registry.product(HARNESS).pricing.pilot.amount;

const know = (answers: Record<string, string | string[]>): Evidence[] =>
  Object.entries(answers).flatMap(([fact, answer]) => [answer].flat().map((value, i): Evidence => ({ fact, answer: value, entry: `mem_${fact}_${i}`, confidence: "inferred" })));
const fits = (answers: Record<string, string | string[]>) => assess(registry, know(answers));
const verdicts = (answers: Record<string, string | string[]>) => Object.fromEntries(fits(answers).map(({ product, verdict }) => [product, verdict]));
const result = (answers: Record<string, string | string[]>, product: string, fact: string) => fits(answers).find((fit) => fit.product === product)!.checks.find((check) => check.fact === fact)!.result;

describe("the fit of a team", () => {
  it("is insufficient as long as something needed before the first message is unknown", () => {
    assert.deepEqual(verdicts({}), { [HARNESS]: "insufficient", [AUDIT]: "insufficient" });
    assert.deepEqual(verdicts({ engineers: "12" }), { [HARNESS]: "insufficient", [AUDIT]: "insufficient" });
    assert.deepEqual(verdicts({ "specifiable-backlog": "yes" }), { [HARNESS]: "qualified", [AUDIT]: "insufficient" });
    assert.deepEqual(verdicts({ "planned-api-work": "yes", "openapi-description": "yes" }), { [HARNESS]: "insufficient", [AUDIT]: "qualified" });
  });

  it("knows the preferred team size of each product, to the number", () => {
    for (const [engineers, harness, audit] of [["1", "failed", "failed"], ["2", "failed", "met"], ["3", "met", "met"], ["25", "met", "met"], ["26", "failed", "met"], ["40", "failed", "met"], ["41", "failed", "failed"]] as const) {
      assert.deepEqual([result({ engineers }, HARNESS, "engineers"), result({ engineers }, AUDIT, "engineers")], [harness, audit], engineers);
    }
  });

  it("a team outside the preferred size, or of an unknown size, is not turned away (DEC-14)", () => {
    for (const engineers of ["1", "400"]) assert.deepEqual(verdicts({ engineers, "specifiable-backlog": "yes", "planned-api-work": "yes", "openapi-description": "yes" }), { [HARNESS]: "qualified", [AUDIT]: "qualified" });
  });

  it("compares a budget with the price in the registry", () => {
    assert.equal(result({ budget: String(price) }, HARNESS, "budget"), "met");
    assert.equal(result({ budget: String(price - 1) }, HARNESS, "budget"), "failed");
  });

  it("one known fact that does not fit rejects the product, however much else fits", () => {
    const good = { engineers: "12", "specifiable-backlog": "yes", "written-spec": "yes" };
    assert.equal(verdicts({ ...good, "unattended-production": "yes" })[HARNESS], "rejected");
    assert.equal(verdicts({ ...good, "production-data": "yes" })[HARNESS], "rejected");
    assert.equal(verdicts({ engineers: "12", "planned-api-work": "yes", "openapi-description": "no" })[AUDIT], "rejected");
  });

  it("two answers are a conflict only when they lead to different results", () => {
    assert.equal(result({ budget: [String(price), "10"] }, HARNESS, "budget"), "conflict");
    assert.equal(verdicts({ "specifiable-backlog": ["yes", "no"] })[HARNESS], "insufficient");
    assert.equal(result({ budget: ["10", "20"] }, HARNESS, "budget"), "failed");
    assert.equal(verdicts({ engineers: ["20", "60"], "specifiable-backlog": "yes" })[HARNESS], "qualified", "a preference holds nothing up");
  });

  it("names the owner's first choice when both products fit equally, and the better fit when they do not", () => {
    const both = { "specifiable-backlog": "yes", "planned-api-work": "yes", "openapi-description": "yes" };
    const first = (more: Record<string, string>, order = [HARNESS, AUDIT]) => recommend(fits({ ...both, ...more }), order)[0];
    assert.equal(first({}), HARNESS);
    assert.equal(first({ engineers: "12" }), HARNESS);
    assert.equal(first({}, [AUDIT, HARNESS]), AUDIT, "the harness has no free place");
    assert.equal(first({ engineers: "30" }), AUDIT, "inside the preferred size of one only");
    assert.equal(first({ "wants-gap-report": "yes" }), AUDIT, "they said what they want");
    assert.equal(first({ "wants-gap-report": "yes", "human-review": "yes" }), HARNESS);
    assert.deepEqual(recommend(fits({ ...both, "wants-code": "yes" }), [AUDIT, HARNESS]), [HARNESS]);
    assert.deepEqual(recommend(fits({ engineers: "60" }), [HARNESS, AUDIT]), []);
  });
});

describe("an answer that a model read in a text", () => {
  const TEXT = "We are twelve engineers — “small but busy”.\nOur backlog  has 1,500 tickets, and we can spend $2k. No OpenAPI file yet.";
  const engineers = registry.discovery.facts.find(({ id }) => id === "engineers")!;
  const openapi = registry.discovery.facts.find(({ id }) => id === "openapi-description")!;
  const accepted = (fact: typeof engineers, answer: string, quote: string) => { const checked = checkAnswer(fact, answer, quote, TEXT); return "answer" in checked ? checked.answer : null; };

  it("counts when its quote stands in the text, whatever the spacing, quotation marks and dashes", () => {
    assert.equal(accepted(engineers, "12", "twelve engineers - \"small but busy\""), "12");
    assert.equal(accepted(engineers, "1500", "backlog has 1,500 tickets"), "1500");
    assert.equal(accepted(engineers, "$2,000", "we can spend $2k"), "2000");
    assert.equal(accepted(openapi, "No", "No OpenAPI file yet"), "no");
  });

  it("does not count when the quote is invented, joined from two places, or too short to show anything", () => {
    for (const quote of ["we are twenty engineers", "We are twelve engineers. No OpenAPI file", "We", ""]) assert.equal(accepted(engineers, "12", quote), null, quote);
  });

  it("does not count when the text gives a range", () => {
    for (const range of ["We are 10-30 engineers", "We are 10 to 30 engineers", "between ten and thirty engineers", "8 or 9 engineers"]) assert.ok("problem" in checkAnswer(engineers, /9/.test(range) ? "9" : "30", range, range), range);
  });

  it("does not count when the sentence is not sure of it, also when the quote leaves that out", () => {
    const planned = registry.discovery.facts.find(({ id }) => id === "planned-api-work")!;
    for (const text of ["We might change our API next year.", "Hello. Maybe we change our API; it is old.", "We are thinking about whether we change our API"]) assert.ok("problem" in checkAnswer(planned, "yes", "change our API", text), text);
    assert.ok("answer" in checkAnswer(planned, "yes", "change our API", "Maybe you know us. In May we change our API. Perhaps you can help."));
  });

  it("does not count when the number is not in the quote, or the form is wrong", () => {
    assert.equal(accepted(engineers, "20", "We are twelve engineers"), null);
    assert.equal(accepted(engineers, "500", "backlog has 1,500 tickets"), null);
    for (const answer of ["about 12", "10-12", "12.5", "-12", ""]) assert.equal(accepted(engineers, answer, "We are twelve engineers"), null, answer);
    assert.equal(accepted(openapi, "maybe", "No OpenAPI file yet"), null);
  });
});
