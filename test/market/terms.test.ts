import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { asksAboutDiscountOrStart } from "../../src/market/consult.ts";
import { coversSize, isInForce, sizesIn, startsUnder, startWeeksIn } from "../../src/market/terms.ts";
import { agreesTo, isReadyToOrder, ordersInMail } from "../../src/policy/market.ts";

const START = new Date("2026-12-25T06:00:00Z");
const on = (day: number) => new Date(START.getTime() + day * 86_400_000);
const names = ["product-a", "product a", "Checked Release Service"];

describe("the parts of a rule of the owner", () => {
  it("count from the day that stands in them, and not from the day on which we hear of them", () => {
    const days = [1, 14.9, 15, 16];
    for (const [text, counts] of [
      ["After Day 15, Product A pilot pricing is $5,000.", "0001"], ["Effective Day 15: the price is $5,000.", "0011"], ["Until day 15 the price is $4,000.", "1100"], ["From January 9, 2027 the price is $5,000.", "0111"], ["From 9 January the price is $5,000.", "0111"],
      ["The price is $4,000.", "1111"], ["Effective immediately the price is $5,000.", "1111"], ["From next month the price is $5,000.", "0000"], ["Do not start a call before 9.", "1111"],
    ] as const) assert.equal(days.map((day) => Number(isInForce(text, on(day), START))).join(""), counts, text);
  });

  it("cover the companies whose size they name, and in doubt all of them", () => {
    for (const [text, sizes] of [["no order for companies under 10 people without approval", { most: 9 }], ["teams of 500 or more need approval", { least: 500 }], ["more than 200 employees", { least: 201 }], ["up to 20 people", { most: 20 }], ["every order needs approval", undefined], ["companies under 10 people, unless they are partners", undefined], ["a discount under 10%", undefined]] as const) assert.deepEqual(sizesIn(text), sizes, text);
    assert.deepEqual([coversSize("companies under 10 people", 8), coversSize("companies under 10 people", 10), coversSize("companies under 10 people", null), coversSize("every order", 40)], [true, false, true, true]);
  });

  it("name the weeks for a start, and leave a condition to people", () => {
    assert.deepEqual(startWeeksIn("Pilots may only start in weeks 2 to 4."), { only: ["week-2", "week-3", "week-4"], never: [] });
    assert.deepEqual(startWeeksIn("We only start in week 1 or week 3, never in week 2."), { only: ["week-1", "week-3"], never: ["week-2"] });
    for (const text of ["We start in week-4 only if Ops agrees.", "Yes, a start in week-2 works.", "It needs a valid start_week."]) assert.equal(startWeeksIn(text), undefined, text);
    const starts = startsUnder(["Pilots CANNOT start in the last week of a month (week-4 / last-week blackout).", "Every order's start_week must be in week-1, week-2, or week-3."]);
    assert.deepEqual([starts.open, starts.allows("week-2"), starts.allows("week-4"), startsUnder([]).allows("week-2")], [["week-1", "week-2", "week-3"], true, false, undefined]);
  });

  it("say about what somebody has to be asked", () => {
    assert.ok(asksAboutDiscountOrStart("Ask Nadia (owner_ops) about scheduling constraints and Benito (owner_finance) about discount rules before quoting."));
    for (const rule of ["Ask Ops about capacity before quoting.", "Ask Ops about scheduling and Legal about contracts before quoting.", "Check with Ops before quoting a price."]) assert.ok(!asksAboutDiscountOrStart(rule), rule);
  });
});

describe("an order in the customer's own words", () => {
  it("is one only when it holds the product, the price in force and no condition", () => {
    const mail = "Confirmed, CI gate and audit log evidence look solid. Marta is ready to submit our Product A pilot order for week-2 start at $4,000.";
    assert.deepEqual([ordersInMail(mail, 400_000, names), ordersInMail(mail, 500_000, names)], ["week-2", undefined]);
    for (const text of ["We are ready to order the Product A pilot at $4,000 if Tom agrees.", "Can we order the Product A pilot at $4,000?", "We are ready to order the Product A pilot at $4,000 and need FedRAMP.", "We would order the Product A pilot at $4,000.", "Marta is not ready to order the Product A pilot at $4,000.", "We are interested in the Product A pilot at $4,000.", "We are ready to order the Product A pilot in week-2 or week-3 at $4,000."]) assert.equal(ordersInMail(text, 400_000, names), undefined, text);
    assert.ok(!isReadyToOrder("We are not ready to order."));
  });

  it("answers an offer in its own terms, and any other term makes it none", () => {
    const says = (text: string) => agreesTo(text, 500_000, names, "week-2");
    assert.ok(says("Sorry for the silence! We are ready to order the Product A pilot now at your current pilot price and start in week 2 of next month."));
    for (const text of ["We are ready to order the Product A pilot at your current pilot price once legal signs.", "We are ready to order the Product A pilot at your current pilot price and start in week 3.", "We are ready to order the Product A pilot at your price and get two more seats.", "We are ready to order the Product A pilot at $4,000 in week 2.", "If you cite the evidence, I will give Marta a green light for the pilot."]) assert.ok(!says(text), text);
  });
});
