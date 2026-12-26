import assert from "node:assert/strict";
import { it } from "node:test";
import { decides, namesOrderer, saysTheyDecide } from "../../src/market/authority.ts";

it("places a role that decides, one that does not, and says so when it cannot tell", () => {
  for (const role of ["prospect-cto, CTO", "prospect-founder, Co-founder & CEO", "prospect-vp-eng, VP Engineering", "Head of Security", "prospect-procurement, Procurement Lead", "Managing Director"]) assert.equal(decides(role), true, role);
  for (const role of ["prospect-staff-engineer, Staff Engineer", "prospect-lead-dev, Lead Developer", "prospect-contractor, External QA Contractor", "prospect-security-lead, Security Lead", "Solutions Architect"]) assert.equal(decides(role), false, role);
  for (const role of ["prospect-eng-manager, Engineering Manager", "prospect-platform-lead, Platform Lead", "", "Operations"]) assert.equal(decides(role), undefined, role);
});

it("takes only plain words for a decision of one's own or of a colleague", () => {
  for (const text of ["I decide this alone.", "I have the budget for it.", "It is my decision."]) assert.ok(saysTheyDecide(text), text);
  for (const text of ["I do not decide this.", "If you confirm it, I sign off on security.", "We want a pilot.", "Our CTO decides."]) assert.ok(!saysTheyDecide(text), text);
  for (const text of ["Elena is ready to submit our Product A pilot order at $4,000.", "Elena has approved it. We order now."]) assert.ok(namesOrderer(text, "Elena Vance"), text);
  for (const text of ["I will give Elena a green light.", "Elena is not ready to order.", "Once Elena has approved it, we order.", "Selena is ready to submit it."]) assert.ok(!namesOrderer(text, "Elena Vance"), text);
});
