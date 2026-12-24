// Four invented teams of the invented market (demo/discovery/market.ts) that accept an offer, and what the script proposes for each message.
import { ScriptedSalesModel } from "../sales/script.ts";
import { answer, decision, facts, line, SUCCESS, type Line } from "../sales/story.ts";
import { finish, type Call } from "../discovery/script.ts";
import type { WireAnswer, WireRequest } from "../../src/model/types.ts";

export const P1 = "delivery-harness";
export const P2 = "spec-readiness-audit";

/** The first product, from the first question to the yes. */
export const FIRST_ORDER = SUCCESS;

/** The second product. The yes comes before everything is known, so the order waits for the answers. */
export const AUDIT = [
  line("m1", "marlow-freight", "bo", "Good timing. No, there are no secrets in the documents. What does the audit cost?",
    [facts(["documents-with-secrets", "no", "there are no secrets in the documents"]), decision("interested", P2, "What does the audit cost?")], [answer(`{{SAY-thanks}} {{PRICE-${P2}-pilot}} {{ASK-accepts-advisory}}`)]),
  line("m2", "marlow-freight", "bo", "We accept the offer as stated. The audit should cover the carrier API.", [decision("accepted", P2, "We accept the offer as stated.", "the carrier API")], [answer("{{SAY-accepted}} {{ASK-accepts-advisory}}")]),
  line("m3", "marlow-freight", "bo", "Yes, an advisory report that a person has reviewed is what we need. We write the code ourselves and do not want any from you.",
    [facts(["accepts-advisory", "yes", "an advisory report that a person has reviewed is what we need"], ["wants-code", "no", "We write the code ourselves and do not want any from you"])], [answer("{{SAY-thanks}}")]),
  line("m4", "marlow-freight", "bo", "Here is the OpenAPI description of the carrier API.", [answer("{{SAY-thanks}}")]),
];

const everything = (price: string) => `${price} The work is written down as a specification. We have a test environment without customer data, and a person here reviews each release. We can spend $2,500. It would run on Node.js under Linux, always with somebody watching, and no real personal data is involved.`;
const allFacts = facts(
  ["written-spec", "yes", "The work is written down as a specification"], ["test-environment", "yes", "We have a test environment without customer data"], ["human-review", "yes", "a person here reviews each release"],
  ["budget", "2500", "We can spend $2,500"], ["fits-node", "yes", "It would run on Node.js under Linux"], ["unattended-production", "no", "always with somebody watching"], ["production-data", "no", "no real personal data is involved"]);
const quick = (id: string, prospect: string, person: string, question: string, work: string) => [
  line(`${id}1`, prospect, person, everything(question), [allFacts, decision("interested", P1, question)], [answer(`{{SAY-thanks}} {{PRICE-${P1}-pilot}}`)]),
  line(`${id}2`, prospect, person, `We accept the offer as stated. The pilot should cover ${work}.`, [decision("accepted", P1, "We accept the offer as stated.", work)], [answer("{{SAY-accepted}}")]),
];
/** Accepts while the only place is taken. */
export const NEXT_IN_LINE = quick("j", "juniper-grid", "dee", "What would a pilot cost us?", "our outage calendar");
/** The owner says no to this order. */
export const TURNED_DOWN = quick("l", "larkspur-dock", "eli", "And what is the price?", "the berth planner");

export class ScriptedDeliveryModel extends ScriptedSalesModel {
  /** more: messages of another scene. */
  constructor(more: readonly Line[] = []) { super([...FIRST_ORDER, ...AUDIT, ...NEXT_IN_LINE, ...TURNED_DOWN, ...more]); }

  override async send(request: WireRequest): Promise<WireAnswer> {
    if (!request.tools.some(({ name }) => name === "submit_pilot_order")) return super.send(request);
    this.requests++;
    const turn = request.messages.filter(({ role }) => role === "assistant").length + 1;
    const text = JSON.stringify([request.system, ...request.messages]);
    const news = text.includes("Tell them once, with send_status_update");
    const product = /\\"product\\":\\"([a-z-]+)\\"/.exec(text)?.[1];
    const calls: Call[] = news ? (turn === 1 ? [["send_status_update", {}]] : [finish("The customer knows.")])
      : turn === 1 ? [["read_pilot_spec", {}]] : turn === 2 && product ? [["submit_pilot_order", { product }]] : [finish("The order is placed, or it may not be.")];
    return this.wire(request, turn, calls);
  }
}
