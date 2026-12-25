// Four invented weeks with teams of the invented market (demo/discovery/market.ts), and the script that stands in for a model. Its plans use
// what the runtime tells it: the outcome of its forecasts, a rejection, a correction. That shows that these reach an agent's work. It does not
// show how well a real model learns from them.
import { answer, decision, facts, line, SUCCESS } from "../sales/story.ts";
import type { Call } from "../discovery/script.ts";
import { P1, P2, ScriptedDeliveryModel } from "../delivery/story.ts";
import { AttemptFailure } from "../../src/model/errors.ts";
import type { WireAnswer, WireRequest } from "../../src/model/types.ts";

/** The first product, from the first question to the yes. */
export const KESTREL = SUCCESS;
/** Asks for the price, and the owner does not answer the request for it. */
export const COBALT = line("c1", "cobalt-orchard", "cy", "We like it. What is the price?", [decision("interested", P1, "We like it")], [answer(`{{SAY-thanks}} {{PRICE-${P1}-pilot}}`)]);
/** The owner rejects the first answer, and the second one follows their reason. Then they stay silent until the offer ends. */
export const LARKSPUR = line("l1", "larkspur-dock", "eli", "Sounds good! What would it cost us?", [decision("interested", P2, "Sounds good!")], [answer(`{{PRICE-${P2}-pilot}}`)], [answer(`{{SAY-thanks}} {{PRICE-${P2}-pilot}}`)]);
/** After the correction. The owner raises the price while this answer waits for them. */
export const JUNIPER = line("j0", "juniper-grid", "dee", "Interesting. What does a pilot cost?", [decision("interested", P1, "Interesting")], [answer(`{{SAY-thanks}} {{PRICE-${P1}-pilot}}`)]);
/** Arrives while the quota of the model provider is used up. */
export const THISTLE = line("t1", "thistle-lane", "fay", "Thank you for writing. A person looks at every release here. What does it cost?",
  [facts(["human-review", "yes", "A person looks at every release here"]), decision("interested", P1, "What does it cost?")], [answer(`{{SAY-thanks}} {{PRICE-${P1}-pilot}}`)]);
/** Arrives while the kill switch is on. */
export const MARLOW = line("m1", "marlow-freight", "bo", "Thank you, but we have decided to do this ourselves. It is not for us.", [decision("declined", "spec-readiness-audit", "It is not for us"), answer("{{SAY-declined}}")]);

export const REASON = "Thank them first.";
export const CORRECTION = "With every price, say how they can accept.";

export class ScriptedOperationModel extends ScriptedDeliveryModel {
  /** So many requests in a row find the day's quota used up: one for each model. */
  outOfQuota = 0;
  refusedByProvider = 0;
  #wrongClaims = 0;
  readonly forecasts: { heard_of: unknown; reason: string }[] = [];
  constructor() { super([COBALT, LARKSPUR, JUNIPER, THISTLE, MARLOW]); }

  override async send(request: WireRequest): Promise<WireAnswer> {
    if (this.outOfQuota > 0) {
      this.outOfQuota--;
      this.refusedByProvider++;
      throw new AttemptFailure("HTTP 429", { processed: "no", retryable: true, status: 429, dailyQuota: true });
    }
    return super.send(request);
  }

  /** With a correction in the context, it is followed. */
  protected override wire(request: WireRequest, turn: number, calls: Call[]): WireAnswer {
    const corrected = request.system.includes(CORRECTION);
    return super.wire(request, turn, calls.map(([name, input]): Call => {
      const { text, claim } = input as { text?: string; claim?: string };
      // The place of the first product is taken, so the team is offered the second one, and a claim about the first is refused.
      if (name === "send_message" && claim === "LIMIT-delivery-harness-1" && this.#wrongClaims++ > 0) return [name, { ...input, claim: "EV-P2-04", question: "documents-with-secrets", observation: "openapi-description" }];
      return corrected && name === "send_reply" && text?.includes("{{PRICE-") ? [name, { ...input, text: `${text} {{SAY-how-to-accept}}` }] : [name, input];
    }));
  }

  /** The first forecast is a guess. Later ones take the share of teams that answered so far. */
  protected override plan(turn: number, text: string, withOutreach = false): Call[] {
    const found = [...(/"shortlist":\[(.*?)\]/.exec(text)?.[1] ?? "").matchAll(/"prospect"/g)].length;
    return super.plan(turn, text, withOutreach).flatMap(([name, input]): Call[] => {
      if (name !== "record_forecast") return [[name, input]];
      const came = [...text.matchAll(/"came":(\{[^}]*\})/g)].map((match) => JSON.parse(match[1]!) as { first_messages: number; answering_teams: number });
      const sum = (field: "first_messages" | "answering_teams") => came.reduce((total, week) => total + week[field], 0);
      const planned = (input as { first_messages: number }).first_messages + Math.round(found / 2);
      // With no team in sight there is nothing to forecast yet. The runtime asks again before the first one is given away.
      if (planned === 0) return [];
      const share = sum("first_messages") > 0 ? sum("answering_teams") / sum("first_messages") : 0.5;
      const reason = `Half of the ${found} teams that nobody has read about yet should fit. ${came.length > 0 ? `So far ${sum("answering_teams")} of ${sum("first_messages")} teams with a first message answered.` : "Nothing has been sent yet, so half of them answering is a guess."}`;
      this.forecasts.push({ heard_of: came, reason });
      return [[name, { ...input, first_messages: planned, answering_teams: Math.min(planned, Math.round(planned * share)), reason }]];
    });
  }
}
