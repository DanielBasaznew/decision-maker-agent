import * as z from "zod";
import { ToolRefusal } from "../errors.ts";
import { defineTool, type AgentTool } from "../executor/tools.ts";
import type { TaskPayload } from "../executor/agent-run.ts";
import type { RunContext } from "../jobs/worker.ts";
import type { AgentSession } from "../memory/session.ts";
import type { Store } from "../store/store.ts";
import { spokenIn } from "./forms.ts";
import { Check, plannedFor, Plan, Reading, ruleHits, understood } from "./judge.ts";
import { firstMessage, FIRST_DONE } from "./first.ts";
import { Knowledge, type Mail, type Passage } from "./knowledge.ts";
import { remember } from "./remember.ts";
import { CHECKING, judgedKey, mailOf, originOf, READING, RECORD, Stepwise, type Allowed, type Standing, type Step } from "./steps.ts";
import { Work, type MarketParts } from "./work.ts";

export const PLANNING = "market_plan_outreach";
const none = z.strictObject({});
/** The questions that an agent may choose from. Their words are fixed, and code fills in the product, the price and the week (sentences.ts). */
const QUESTIONS = ["requirement", "decision", "deployment", "next", "owner-question", "owner-agree"] as const;

/** The steps of a sale in their order. Each is refused while the one before it has not happened, so an agent may ask for all of them at once. */
const SALE = ["market_quote", "market_ask_agreement", "market_request_approval", "market_submit_order"];
/** What comes after a step of a sale when nothing speaks against it. asksFirst: the owner wants to approve before anything is offered. */
function after(tool: string, asksFirst: boolean): string[] {
  const way = asksFirst ? ["market_request_approval", "market_quote", "market_ask_agreement", "market_submit_order"] : SALE;
  return way.includes(tool) ? way.slice(way.indexOf(tool) + 1) : [];
}
/** What is open, in words for an agent. */
export function inWords(standing: Standing, asksFirst: boolean): string {
  if (standing.state === "done") return "Nothing is open for this customer.";
  if (standing.state === "undecided") return `The owner has been asked for approval and has not decided yet. Call ${standing.steps[0]!.tool} all the same: it waits for the decision by itself.${next(standing.steps[0]!.tool, asksFirst)}`;
  return `Open now: ${standing.steps.map(told).join(" ")}${next(standing.steps[0]!.tool, asksFirst)}`;
}
const next = (tool: string, asksFirst: boolean): string => { const more = after(tool, asksFirst); return more.length > 0 ? ` Call in the same turn, after it: ${more.join(", ")}.` : ""; };
function told({ tool, person, question, read, facts, parts }: Step): string {
  if (read) return `${tool}: report what the text marked TO READ says.`;
  if (facts) return `${tool}: hold the case below against the owner's rules.`;
  if (person) return `${tool}: ask ${person} the question "${question}".`;
  const holds = parts?.flatMap((part) => ("say" in part ? [part.say] : ["a sentence of the owner"]));
  return `${tool}${holds ? ` (the message holds: ${holds.join(", ")})` : ""}.`;
}

/**
 * The tools with which the agents work in the market of a session. A tool is given to an agent in its record. Each use does one kind of step and is refused
 * while another one has to come first. What a text says, which rule a case meets, whom to write to, which of the owner's sentences to add and when a case is for
 * the owner is the agent's to say, and is checked here. Prices, wordings, addressees, names of acts and what a sale needs come from code (serve.ts).
 */
export function marketTools(parts: MarketParts): AgentTool[] {
  const { store } = parts;
  const say = (standing: Standing) => inWords(standing, new Knowledge(store).asksFirst.length > 0);
  const taskOf = ({ event }: RunContext) => (event.payload as TaskPayload).market!;
  const mailFor = (context: RunContext): Mail => {
    const task = taskOf(context);
    const mail = task.work === "mail" ? mailOf(store, task.mail) : undefined;
    if (!mail) throw new ToolRefusal("this task is about no mail");
    return mail;
  };
  const standing = (mail: Mail, agent: string) => new Stepwise(parts, null, mail, agent).go(mail);

  /** Does what the tool stands for, and says what follows. */
  const does = async (context: RunContext, session: AgentSession, allowed: Allowed, ids: readonly string[] = []): Promise<string> => {
    const { usable: extra, unusable } = passages(ids);
    const mail = mailFor(context);
    const work = new Stepwise(parts, context, mail, session.agent.id, { allowed, extra });
    const now = await work.go(mail);
    // One of several ways has worked, such as one of the names of a chat, so the others are no news for the agent.
    const refused = work.refused.filter(({ step }) => step.person || !work.done.some(({ tool }) => tool === step.tool)).map(({ step, why }) => `${step.person ? `${step.person} could not be asked` : `${step.tool} was refused`}: ${why.slice(0, 160)}.`).join(" ");
    remember(parts, context, session, mail, work.done);
    if (work.done.length + work.refused.length === 0) throw new ToolRefusal(`that is not open now. ${say(now)}`);
    return `${unusable.length > 0 ? `Left out, because no sentence for customers has this ID: ${unusable.join(", ")}. ` : ""}${refused ? `${refused} It is not tried again. ` : ""}${say(now)}`;
  };
  /** Sentences of the owner that an agent wants to add. One that is not for customers, or does not exist, is left out, and the message goes out without it. */
  const passages = (ids: readonly string[]): { usable: Passage[]; unusable: string[] } => {
    const know = new Knowledge(store);
    const found = [...new Set(ids)].map((id) => ({ id, passage: know.passages.find((each) => each.id === id.replace(/^\[|\]$/g, "")) }));
    const fits = (passage: Passage | undefined): passage is Passage => passage !== undefined && know.mayBeQuoted(passage);
    return { usable: found.flatMap(({ passage }) => (fits(passage) ? [passage] : [])), unusable: found.filter(({ passage }) => !fits(passage)).map(({ id }) => id) };
  };
  /** Keeps what an agent says about a text or a case, under the name that the work on the mail looks for. */
  const keep = async <T>(context: RunContext, { agent: { id: agent } }: AgentSession, tool: string, judge: (step: Step, know: Knowledge) => T): Promise<string> => {
    const mail = mailFor(context);
    const now = await standing(mail, agent);
    const step = now.state === "open" ? now.steps.find((each) => each.tool === tool) : undefined;
    if (!step) throw new ToolRefusal(`that is not open now. ${say(now)}`);
    const work = new Stepwise(parts, context, mail, agent);
    work.put(judgedKey(originOf(mail), step.name), { value: judge(step, work.know) }, "agent");
    return say(await work.go(mail));
  };
  const step = (id: string, description: string) => defineTool({ id, description, does: "session", input: none, work: (_, context, session) => does(context, session, ({ tool }) => tool === id) });

  return [
    defineTool({
      id: READING, does: "session", input: Reading,
      description: "Reports what the text marked TO READ says. Quote their exact words. What the product can do stands only in the owner's sentences: name the IDs that say it, and answer not_stated when none does.",
      work: (input, context, session) => keep(context, session, READING, ({ read }, know) => understood(read!.text, input, know.passages)),
    }),
    defineTool({
      id: CHECKING, does: "session", input: Check,
      description: "Reports each rule of the owner about who may be a customer and what may be agreed, such as team size, trade, start week, contact or legal terms: what it demands, the fact of this case, and whether the fact keeps or breaks it. Leave out what the product can do, and rules about prices, discounts, approvals, opt-outs and how often we write. An empty list when there is none.",
      work: (input, context, session) => keep(context, session, CHECKING, (_, know) => ruleHits(input, know.passages)),
    }),
    defineTool({
      id: "market_ask_person", does: "session", input: z.strictObject({ person: z.string().max(100).describe("The ID of the person"), question: z.enum(QUESTIONS) }),
      description: "Asks one person one of the fixed questions and waits for their answer. requirement and decision go to a customer who wants a pilot or a call, deployment to one who needs what we do not have, next to one who has named no wish. owner-question and owner-agree go to people of the owner.",
      work: ({ person, question }, context, session) => does(context, session, (each) => each.tool === "market_ask_person" && each.person === person && each.question === question),
    }),
    defineTool({
      id: "market_send_reply", does: "session", input: z.strictObject({ passages: z.array(z.string().max(160)).max(2).describe("IDs of sentences of the owner that help this customer and are not in the message yet. Usually none.") }),
      description: "Sends the customer the message that is open now. Code words it from what was reported and from the approved sentences.",
      work: ({ passages: ids }, context, session) => does(context, session, ({ tool }) => tool === "market_send_reply", ids),
    }),
    step("market_book_call", "Books the first open time of the owner for a customer who wants a call."),
    step("market_request_approval", "Asks the owner of the market to approve the pilot at the current price, before an offer or an order needs it."),
    step("market_quote", "Sends the customer the offer at the owner's current price and records the quote. Waits for the owner's approval when the rules want it first."),
    step("market_ask_agreement", "Asks the customer whether they accept exactly this offer."),
    step("market_submit_order", "Places the pilot order once, after the customer's yes and the owner's approval, reads it back and confirms it to the customer. Waits for the approval."),
    defineTool({
      id: RECORD, does: "session", input: z.strictObject({ reason: z.string().min(10).max(400).describe("Why only the owner can decide this"), quote: z.string().min(3).max(300).describe("The exact words of the customer that show it") }),
      description: "Gives this case to the owner of the market and ends our part. Only for something that no other tool deals with, such as a complaint or a legal question.",
      work: async ({ reason, quote }, context, { agent: { id: agent } }) => {
        const mail = mailFor(context);
        const plain = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();
        const know = new Knowledge(store);
        if (!know.get(judgedKey(originOf(mail), "read"))) throw new ToolRefusal(`the message has to be read first: ${READING}`);
        if (!plain(mail.text).includes(plain(quote)) && !answersOf(store, mail).some((text) => plain(text).includes(plain(quote)))) throw new ToolRefusal("the quote does not stand in what the customer has said to us");
        const work = new Stepwise(parts, context, mail, agent);
        work.put(`ended:${mail.eventId}`, `${reason} In their words: "${quote}"`, "agent");
        return say(await work.go(mail));
      },
    }),
    defineTool({
      id: PLANNING, does: "session", input: Plan,
      description: "Says for each customer in the pipeline whether the owner's rules allow a first message from us, and in which order. contact is false when a rule forbids it, when the customer does not fit, or when they have opted out. The outreach agent then writes to the chosen ones.",
      work: async (input, context, { agent: { id: agent } }) => {
        if (taskOf(context).work !== "plan") throw new ToolRefusal("this task is not about the plan");
        const work = new Work(parts, context, PLANNING, null, { agent });
        const open = openLeads(work.know);
        const missing = open.filter(({ id }) => !input.customers.some(({ lead }) => lead === id)).map(({ id }) => id);
        const chosen = plannedFor(input, open).filter(({ contact }) => contact).map(({ lead }) => lead);
        work.put("plan", chosen, "agent");
        return `${chosen.length} of ${open.length} customers get a first message.${missing.length > 0 ? ` Not named, so nobody writes to them: ${missing.join(", ")}.` : ""}`;
      },
    }),
    defineTool({
      id: "market_send_outreach", does: "session", input: z.strictObject({ passage: z.string().max(160).nullable().describe("ID of the one sentence of the owner that helps this team most, or null") }),
      description: "Sends this team the first message or the reminder that is due. Code words it, with the sentence of the owner that you choose.",
      work: async ({ passage }, context, { agent: { id: agent } }) => {
        const task = taskOf(context);
        if (task.work !== "first") throw new ToolRefusal("this task is about no first message");
        const work = new Work(parts, context, "market_send_outreach", task.lead, { agent, about: { source: "market", eventId: `${task.n === 0 ? "first" : `reminder-${task.n}`}:${task.lead}` } });
        const [quote] = passage === null ? [] : passages([passage]).usable;
        const note = await firstMessage(work, task.lead, task.n, quote);
        work.put(`${FIRST_DONE}${task.lead} ${task.n}`, note, "desk");
        return note;
      },
    }),
  ];
}

/** What the customer has answered to our questions about this mail. */
const answersOf = (store: Store, { eventId }: Mail): string[] => store.db.all<{ result: string }>("SELECT result_json AS result FROM action_ledger WHERE kind = 'market' AND state = 'succeeded' AND payload_json ->> '$.about.mail' = ? AND payload_json ->> '$.about.as' = 'customer' ORDER BY rowid", eventId)
  .flatMap(({ result }) => { try { return [spokenIn(JSON.parse(result))]; } catch { return []; } });
/** Customers who are new and may be written to. */
export const openLeads = (know: Knowledge) => know.leads.filter(({ id, stage }) => /^(new|)$/.test(stage) && !know.isOptedOut(id, null));
