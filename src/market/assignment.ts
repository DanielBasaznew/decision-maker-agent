import { ContextBudgetError } from "../context/assemble.ts";
import type { Item } from "../context/sources.ts";
import { neutralise } from "../context/untrusted.ts";
import { TimedWaitError } from "../errors.ts";
import { TurnLimitError, type Assignment, type TaskPayload } from "../executor/agent-run.ts";
import type { RunContext } from "../jobs/worker.ts";
import { ModelFinalError, ModelRetryableError } from "../model/errors.ts";
import { FIRST_DONE } from "./first.ts";
import { Knowledge, type Mail } from "./knowledge.ts";
import { agentFor, CHECKING, judgedKey, mailOf, originOf, READING, RECORD, standingOf, type Standing } from "./steps.ts";
import { inWords, openLeads, PLANNING } from "./tools.ts";
import type { MarketParts } from "./work.ts";
import type { MarketPayload } from "./wire.ts";

/** So long an agent waits for a model in one go. After that the fixed order goes on, which has a patience of its own. */
const LONGEST_WAIT_MS = 45_000;
const FIRST_TOOL = "market_send_outreach";

/**
 * What an agent has to do in the market of a session, read from our records before each question to it. The same look decides what is open, what the agent
 * sees, and when its part has ended. Nothing of it is kept in the state of the graph.
 */
export function marketAssignment(parts: MarketParts): (task: TaskPayload, agentId: string, context: RunContext) => Assignment {
  return ({ market: task }, agentId, { lastAttempt }) => {
    const { store } = parts;
    const know = new Knowledge(store);
    const mail = task!.work === "mail" ? mailOf(store, task!.mail) : undefined;
    let standing: Standing | undefined;
    /** The tools that somebody could use now. */
    const wanted = (): string[] => {
      if (task!.work === "plan") return know.get("plan") === undefined ? [PLANNING] : [];
      if (task!.work === "first") return know.get(`${FIRST_DONE}${task!.lead} ${task!.n}`) === undefined ? [FIRST_TOOL] : [];
      return standing === undefined || standing.state === "done" ? [] : standing.steps.map(({ tool }) => tool);
    };
    const isMine = (): boolean => task!.work !== "mail" ? wanted().length > 0 : standing !== undefined && standing.state !== "done" && standing.steps.some((step) => agentFor(parts.registry(), step, agentId) === agentId);
    return {
      async look() { if (mail) standing = await standingOf(parts, mail); },
      open: () => (isMine() ? standing ? inWords(standing, know.asksFirst.length > 0) : `Open now: ${wanted().join(", ")}.` : undefined),
      // The two long reports are of use for one step only. The others are short, and an agent may ask for several steps at once.
      offers: (tool) => (tool === READING || tool === CHECKING || tool === PLANNING || tool === FIRST_TOOL ? wanted().includes(tool) : tool !== RECORD || (mail !== undefined && know.get(judgedKey(originOf(mail), "read")) !== undefined)),
      sources: () => (mail ? sourcesOfMail(parts, know, mail, standing) : task!.work === "plan" ? sourcesOfPlan(know) : sourcesOfFirst(know, task!.work === "first" ? task!.lead : "")),
      goesOnWithout: (error) => [TurnLimitError, ContextBudgetError, ModelFinalError].some((type) => error instanceof type) || (error instanceof ModelRetryableError && lastAttempt)
        || (error instanceof TimedWaitError && error.waitingFor.startsWith("model:") && error.until.getTime() - store.wall().getTime() > LONGEST_WAIT_MS),
    };
  };
}

type Sources = Readonly<Record<string, readonly Item[]>>;
const must = (ref: string, text: string): Item => ({ ref, text, mandatory: true, priority: 0 });
/** A sentence of the owner with the ID by which an agent names it. All of them count when something is judged by them, so none may be missing then. */
const words = (know: Knowledge, mandatory: boolean): Item[] => know.passages.filter((passage) => mandatory || know.mayBeQuoted(passage)).map(({ id, text }): Item => ({ ref: id, text: `[${id}] ${neutralise(text)}`, mandatory, priority: 3 }));
const goal = (know: Knowledge): Item[] => {
  const { request } = know;
  return [must("client", `Client: ${neutralise(know.client)}`), must("goal", `Goal: ${neutralise([request.goal?.text, request.goal?.measure].filter(Boolean).join(" ")) || "none is stated"}`)];
};
const product = (know: Knowledge): Item[] => know.products.map((id) => { const { name, price } = know.product(id); return must(`product ${id}`, `Product: ${neutralise(name)} (${id}), ${price ? `USD ${price.cents / 100}` : "price not known"}`); });
const customer = (know: Knowledge, lead: string, person?: string): Item => {
  const record = know.leads.find(({ id }) => id === lead);
  const role = know.people.find(({ id }) => id === person)?.role;
  return must(`lead ${lead}`, `Customer: ${JSON.stringify({ lead, company: neutralise(record?.company ?? ""), team_size: record?.size ?? null, crm_stage: record?.stage ?? "", ...(person ? { contact: person, role: neutralise(role ?? "") } : {}) })}`);
};

function sourcesOfMail({ store }: MarketParts, know: Knowledge, mail: Mail, standing: Standing | undefined): Sources {
  const steps = standing && standing.state !== "done" ? standing.steps : [];
  const read = steps.find((step) => step.read)?.read;
  const facts = steps.find((step) => step.facts)?.facts;
  const acts = store.db.all<{ id: string; state: string; payload: string }>("SELECT action_id AS id, state, payload_json AS payload FROM action_ledger WHERE kind = 'market' AND payload_json ->> '$.about.mail' = ? AND state <> 'pending' ORDER BY rowid", mail.eventId)
    .map(({ id, state, payload }) => { const { tool, about } = JSON.parse(payload) as MarketPayload; const { question, parts = [] } = about as { question?: string; parts?: { say?: string }[] }; return { id, text: `${tool}${question ? ` ${question}` : ""}${parts.length > 0 ? ` (${parts.flatMap(({ say }) => say ?? "a sentence of the owner").join(", ")})` : ""}: ${state}` }; });
  return {
    market_case: [
      ...goal(know), ...product(know), customer(know, mail.lead, mail.person),
      ...acts.map(({ id, text }): Item => ({ ref: id, text: `- ${text}`, mandatory: false, priority: 1 })),
      must("open", standing ? inWords(standing, know.asksFirst.length > 0) : "Nothing is known yet."),
    ],
    market_talk: [
      ...(read ? [...(read.asked ? [must("asked", `We had asked: ${neutralise(read.asked)}`)] : []), must(`mail ${mail.eventId}`, `TO READ:\n${neutralise(read.text)}`)] : [must(`mail ${mail.eventId}`, `Their message: ${neutralise(mail.text)}`)]),
      ...(facts ? [must("case", `THE CASE:\n${neutralise(facts.join("\n"))}`)] : []),
    ],
    market_owner_words: read || facts ? words(know, true) : steps.some(({ tool }) => tool === "market_send_reply") ? words(know, false) : [],
  };
}

function sourcesOfPlan(know: Knowledge): Sources {
  return {
    market_case: [...goal(know), ...product(know), must("open", `Open now: ${PLANNING}.`)], market_owner_words: words(know, true),
    market_talk: [must("pipeline", neutralise(openLeads(know).map(({ id, company, size, stage }) => JSON.stringify({ lead: id, company, team_size: size, stage })).join("\n")) || "Nobody is new.")],
  };
}

function sourcesOfFirst(know: Knowledge, lead: string): Sources {
  return { market_case: [...goal(know), ...product(know), customer(know, lead), must("open", `Open now: ${FIRST_TOOL}.`)], market_talk: [], market_owner_words: words(know, false) };
}
