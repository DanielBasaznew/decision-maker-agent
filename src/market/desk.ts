import { WaitError } from "../errors.ts";
import type { Assignment, TaskPayload } from "../executor/agent-run.ts";
import type { AgentTool } from "../executor/tools.ts";
import { marketWorkflow, MARKET_WORKFLOW } from "../jobs/market.ts";
import { AGENT_WORKFLOW, type RunContext, type Workflow } from "../jobs/worker.ts";
import { ProspectId } from "../memory/schema.ts";
import { MARKET_APPROVAL, type ApprovalFact } from "../policy/market.ts";
import { asksForSilence } from "../policy/opt-out.ts";
import type { Agent } from "../registry/schema.ts";
import { resumeNextDay } from "../schedule/scheduler.ts";
import { fingerprint } from "../util.ts";
import { marketAssignment } from "./assignment.ts";
import { askOwner, askOwnerSide, ownerSide, readMarket, readPagesAgain, valuesFor } from "./discover.ts";
import { firstMessage, FIRST_DONE, notWanted, usualQuote } from "./first.ts";
import { decidedIn, FormError, inboxIn } from "./forms.ts";
import { wantsOrdersApproved } from "./consult.ts";
import { ChatPayload, DeliveryPayload, freeSizeIn, Knowledge, READERS, SOURCE, type Mail } from "./knowledge.ts";
import { APPROVAL_MS, askAhead, Case, giveUp, keepDecision, sendLater, serveMail, type Closed, type Outcome } from "./serve.ts";
import { agentFor, mailOf, standingOf, type Step } from "./steps.ts";
import { marketTools, openLeads, PLANNING } from "./tools.ts";
import { sizesIn } from "./terms.ts";
import type { MarketPayload } from "./wire.ts";
import { Refused, Work, type MarketParts } from "./work.ts";

const DISCOVERY = "market_discovery";
const OUTREACH = "market_outreach";
const FIRST = "market_first";
const LOOK = "market_look";
const MAIL = "market_mail";
const GIVE_UP = "market_give_up";
/** Looks what follows when an agent has done its part. */
const NEXT = "market_next";
/** The end of a mail that agents have worked on, and what is left of it when they cannot go on. */
const CLOSE = "market_close";
/** Asks the market what its owner has decided. */
const DECISIONS = "market_decisions";
/** More parts than this make no sense for one mail. Then the fixed order ends it. */
const MOST_PARTS = 16;
const DECISIONS_MS = 10_000;
const AHEAD_MS = 30_000;
/** Asks the market's owner ahead for the order of the first customer who wants a pilot. It waits for nothing else, because the market's clock does not either. */
const AHEAD = "market_ask_ahead";
/** The source of the tasks that the desk gives itself. */
const OWN = "market";
const DISCOVERED = "market:discovered";
/** How often the inbox, reminders and orders are looked at, in real time. A simulated day passes in about three minutes. */
const LOOK_MS = 60_000;
/** How often a part of the market is read whose answer has a form that we do not know. */
const MOST_TRIES = 3;
/** How long discovery waits for parts of the market that are down before customers are answered without them, in real time. */
const PATIENCE_MS = 60_000;
const DAY = 86_400_000;
const IN_CRM = "the CRM has the new policy";
/** Failed work begins again after these pauses, in real time. Then the owner is told. Discovery never gives up, because all the rest waits for it. */
const AGAIN_AFTER_MS = [10_000, 45_000];
/** How often the choice of first messages is asked for again while no model answers. */
const PLAN_AGAIN_MS = 300_000;

interface Part { agent: string; step: string; at: string }

/**
 * Connects the market of a session with the agents. It reads the market first. Then each mail becomes a task of the agent whose record has the tool for the next
 * step, and that agent works on it in the shared executor, like in every other task (src/executor/). When its part is done, the desk looks at the records and
 * hands the case to the agent that comes next, until nothing is open. serve.ts knows what a case needs; the agents read, judge, choose and act.
 *
 * Code alone does what needs no judgement: a plain opt-out, a mail that comes twice, a change of the owner, the end of a mail. Where no agent can go on, for
 * example because no model answers, the same steps are done in their fixed order, and that is said openly.
 */
export class MarketDesk {
  readonly #parts: MarketParts;
  /** The customers who are being worked on now. */
  readonly #busy = new Set<string>();
  constructor(parts: MarketParts) { this.#parts = parts; }

  get workflows(): Record<string, Workflow> {
    return { [DISCOVERY]: this.#discover, [MARKET_WORKFLOW]: this.#event, [MAIL]: this.#mail, [OUTREACH]: this.#outreach, [FIRST]: this.#first, [LOOK]: this.#look, [GIVE_UP]: this.#giveUp, [NEXT]: this.#next, [CLOSE]: this.#end, [DECISIONS]: this.#decisions, [AHEAD]: this.#ahead };
  }
  /** For the executor: the tools of a market, and what a task in it needs beside the agent's record. */
  get tools(): AgentTool[] { return marketTools(this.#parts); }
  get assignment(): (task: TaskPayload, agentId: string, context: RunContext) => Assignment { return marketAssignment(this.#parts); }
  /** Called in the transaction that ends the run of an agent. */
  afterRun(runId: string, { market }: TaskPayload): void { this.#task(NEXT, `next:${runId}`, 8, market); }
  get #withAgents(): boolean { return this.#parts.agents !== false; }

  /** Makes the tasks that follow from the state of the session. Called at each turn of the worker, and a task with the same name exists once. */
  sync(): void {
    const { store } = this.#parts;
    if (store.killSwitch.current() || !this.#parts.access()) return;
    const know = new Knowledge(store);
    const standsIn = this.#parts.ownerStandsIn === true;
    if ((know.get("owner-stands-in") ?? false) !== standsIn) know.put("owner-stands-in", standsIn, "the operator's settings");
    this.#recover();
    resumeNextDay(store);
    if (!know.get("discovery")) {
      this.#task(DISCOVERY, "discovery", 20);
      // The pages and the customers are read, and only the owner's side still has to answer. A mail that came meanwhile need not wait for that to be asked about.
      if (know.get("read")) for (const mail of know.mails) this.#askAtOnce(know, mail);
      return;
    }
    if (this.#withAgents) for (const { key, value } of know.like<ApprovalFact>("approval:")) if (value.status === "pending") {
      if (value.mail !== undefined) this.#task(DECISIONS, `decision:${key}:${value.mail}`, 8, { approval: key });
      // It was made ahead, and by now somebody waits for it. The market announces a decision itself, so this only catches one whose news got lost.
      else if (store.db.get("SELECT 1 FROM runs WHERE state = 'waiting' AND waiting_for = ?", MARKET_APPROVAL)) this.#task(DECISIONS, `decision:${key}:${Math.floor(store.wall().getTime() / AHEAD_MS)}`, 3, { approval: key });
    }
    this.#task(LOOK, `look:${Math.floor(store.wall().getTime() / LOOK_MS)}`, 1);
  }

  /**
   * Lets failed work go on. It is the same run with the same event, so everything that it has done already is found in the ledger and not done again. A mail that
   * fails for good is handed to the owner of the market: nobody stays unanswered without anybody knowing.
   */
  #recover(): void {
    const { store } = this.#parts;
    const now = store.wall().getTime();
    const failed = store.db.all<{ run: string; workflow: string; error: string | null; event_id: string; failures: number; at: string }>(
      `SELECT r.run_id AS run, r.workflow, r.last_error AS error, e.event_id, COUNT(*) AS failures, MAX(j.updated_at) AS at FROM runs r JOIN inbound_events e ON e.id = r.event JOIN jobs j ON j.run_id = r.run_id AND j.state = 'failed'
       WHERE r.state = 'failed' AND r.workflow IN ('${[DISCOVERY, MARKET_WORKFLOW, MAIL, OUTREACH, FIRST, GIVE_UP, NEXT, CLOSE, DECISIONS, AHEAD].join("', '")}') GROUP BY r.run_id ORDER BY r.rowid`);
    // An agent whose run has failed is not asked again. What it has done is in the ledger, so the desk looks at the case and goes on from there.
    for (const { run, payload } of store.db.all<{ run: string; payload: string }>("SELECT r.run_id AS run, e.payload_json AS payload FROM runs r JOIN inbound_events e ON e.id = r.event WHERE r.workflow = ? AND r.state = 'failed' AND e.payload_json ->> '$.market' IS NOT NULL", AGENT_WORKFLOW)) this.#task(NEXT, `next:${run}`, 8, { ...(JSON.parse(payload) as TaskPayload).market, failed: true });
    for (const { run, workflow, error, event_id: eventId, failures, at } of failed) {
      const pause = AGAIN_AFTER_MS[failures - 1] ?? (workflow === DISCOVERY ? AGAIN_AFTER_MS.at(-1) : undefined);
      if (pause !== undefined) { if (Date.parse(at) + pause <= now) store.queue.redrive(run); continue; }
      store.db.tx(() => store.notices.tell(`market:failed:${run}`, "market", `Work of the kind ${workflow} (${eventId}) has failed ${failures} times and does not go on by itself: ${(error ?? "no reason").slice(0, 300)}`));
      const about = workflow === NEXT || workflow === CLOSE ? store.db.get<{ mail: string | null }>("SELECT payload_json ->> '$.mail' AS mail FROM inbound_events WHERE event_id = ? AND source = ?", eventId, OWN)?.mail ?? "" : eventId;
      const mail = workflow === GIVE_UP ? undefined : mailOf(store, about);
      if (mail) this.#task(GIVE_UP, `give-up:${mail.eventId}`, 5, { mail, why: error ?? "" });
    }
  }

  /** One run at a time for a customer. The others go on meanwhile, and this one comes back as soon as the customer is free. */
  async #alone<T>(work: Work, lead: string, run: () => Promise<T>): Promise<T> {
    if (this.#busy.has(lead)) throw work.wait(`market:busy:${lead}`, "another message of this customer is being worked on");
    this.#busy.add(lead);
    try { return await run(); } finally {
      this.#busy.delete(lead);
      const { store } = this.#parts;
      if (!store.killSwitch.current()) store.queue.resume(`market:busy:${lead}`);
    }
  }

  #task(workflow: string, eventId: string, maxAttempts: number, payload: unknown = {}): void {
    this.#parts.store.queue.accept({ source: OWN, eventId, kind: workflow, payload }, { workflow, maxAttempts });
  }

  #discover: Workflow = async (context) => {
    const work = new Work(this.#parts, context, "market_ask_person", null);
    if (!work.know.get("read")) {
      const began = work.know.get<string>("began") ?? work.store.wall().toISOString();
      if (!work.know.get("began")) work.put("began", began, "market");
      const patient = work.store.wall().getTime() - Date.parse(began) < PATIENCE_MS;
      const known = work.know.like<{ ok: boolean; down?: boolean }>("form:");
      try { await readMarket(work, (what) => known.every(({ key, value }) => key !== what || value.down === true)); } catch (error) {
        context.signal.throwIfAborted();
        if (patient) throw work.wait("market:connect", `the market cannot be read yet: ${error instanceof Error ? error.message : "no answer"}`);
      }
      const down = work.know.like<{ down?: boolean }>("form:").filter(({ value }) => value.down).map(({ key }) => key);
      if (patient && down.length > 0) throw work.wait("market:connect", `parts of the market are down: ${down.join(", ")}`);
      work.put("read", true, "market");
    }
    await askOwnerSide(work);
    return () => {
      const { store } = this.#parts;
      const { know } = work;
      for (const [i, rule] of know.messageLimit.unread.entries()) store.notices.tell(`market:how-often:${i}`, "market", `A rule of the owner cannot be read by the program, and it may be about how often we write: "${rule.slice(0, 300)}". Our own contact limits count.`);
      know.put("discovery", { at: store.wall().toISOString(), parts: Object.fromEntries(know.like<{ ok: boolean }>("form:").map(({ key, value }) => [key, value.ok])) }, "market");
      store.agentRuns.finish(context.runId, { status: "done", acts: ["market_ask_person"], report: "runtime" });
      store.queue.resume(DISCOVERED);
      this.#task(OUTREACH, "plan", 5);
    };
  };

  /** At most one request goes out ahead in a session. The tasks run one after the other, and each looks again whether it is still wanted. */
  #askAtOnce(know: Knowledge, { eventId, lead }: Mail): void { if (know.asksAheadAtOnce(lead)) this.#task(AHEAD, `ahead:${eventId}`, 5, { mail: eventId }); }

  #ahead: Workflow = async (context) => {
    const { store } = this.#parts;
    const mail = mailOf(store, (context.event.payload as { mail: string }).mail)!;
    const work = new Work(this.#parts, context, "market_request_approval", mail.lead, { about: { source: mail.source, eventId: mail.eventId } });
    const summary = await this.#alone(work, AHEAD, () => askAhead(work, mail));
    return () => { store.agentRuns.finish(context.runId, { status: "done", summary, report: "runtime" }); };
  };

  /** What Sim Hours delivers. A kind, or a form of a known kind, that nothing here can read is kept and waits. */
  #event: Workflow = async (context) => {
    const { event: { kind, payload, eventId } } = context;
    const { store } = this.#parts;
    if (!Object.hasOwn(READERS, kind)) return marketWorkflow(store, {})(context);
    this.#afterDiscovery();
    const form = READERS[kind as keyof typeof READERS].safeParse((payload as { payload: unknown }).payload);
    if (!form.success) {
      const fields = form.error.issues.map(({ path, code }) => `${path.join(".") || "payload"}: ${code}`).join("; ").slice(0, 300);
      return () => { store.notices.tell(`market:form:${kind}:${eventId}`, "market", `Event ${eventId} of the kind ${kind} has a form that cannot be read (${fields}). It is kept, and nothing was done about it.`); };
    }
    // The event only says that there is something to look at. What was decided is asked of the market itself.
    if (kind === "approval.decided") {
      // Without agents, whoever waits for a request asks for it. Nobody waits for one that was made ahead.
      if (this.#withAgents || new Knowledge(store).like<ApprovalFact>("approval:").some(({ value }) => value.mail === undefined && value.status === "pending")) await this.#askDecisions(new Work(this.#parts, context, "market_request_approval", null));
      return () => { store.queue.resume(MARKET_APPROVAL); };
    }
    if (kind === "owner.changed") return this.#changed(context);
    if (kind === "delivery.updated") return this.#delivery(context);
    if (kind === "chat.message") return this.#chat(context);
    return this.#arrived(context, mailOf(store, eventId)!);
  };

  /**
   * Somebody writes in a channel of the team. Words there decide nothing, not even the owner's: each open request is asked for at the market itself, and the runs
   * that wait for a decision look again. Our own owner gets to read what was written.
   */
  async #chat(context: RunContext): Promise<() => void> {
    const { store } = this.#parts;
    const { eventId, payload } = context.event;
    const { channel, from_person: from, text } = ChatPayload.parse((payload as { payload: unknown }).payload);
    const work = new Work(this.#parts, context, "market_request_approval", null);
    const isOurs = ownerSide(work.know.people, work.know.leads, work.know.client).some(({ id }) => id === from);
    if (isOurs) await this.#askDecisions(work);
    return () => {
      if (isOurs) store.queue.resume(MARKET_APPROVAL);
      else store.notices.tell(`market:chat:${eventId}`, "market", `${from} has written in the channel ${channel.slice(0, 100)}, and nothing was done about it: "${text.slice(0, 300)}"`);
      store.agentRuns.finish(context.runId, { status: "done", summary: isOurs ? "The requests for approval were looked at again." : "The message is kept.", report: "runtime" });
    };
  }

  /** News of the delivery service. It belongs to an order that we have sent, and it waits until the work on that order has ended. */
  async #delivery(context: RunContext): Promise<() => void> {
    const { store } = this.#parts;
    const { eventId, payload } = context.event;
    const { order_id: order, lead_id: lead, stage } = DeliveryPayload.parse((payload as { payload: unknown }).payload);
    const row = store.db.get<{ payload_json: string }>("SELECT payload_json FROM action_ledger WHERE kind = 'market' AND scope = ? AND payload_json ->> '$.tool' = 'crm_submit_delivery_order' AND payload_json ->> '$.arguments.order_id' = ? AND state NOT IN ('pending', 'failed') ORDER BY rowid DESC LIMIT 1", lead, order);
    const { arguments: sent, about } = row ? JSON.parse(row.payload_json) as MarketPayload : { arguments: {}, about: {} as Record<string, unknown> };
    const mail = typeof about["mail"] === "string" ? mailOf(store, about["mail"]) : undefined;
    if (!mail) return () => { store.notices.tell(`market:delivery:${eventId}`, "market", `The delivery service announces "${stage.slice(0, 60)}" for the order ${order.slice(0, 100)} of ${lead}, which we have not placed. It is kept, and nothing was done about it.`); };
    const isOpen = () => new Knowledge(store).get(`closed:${mail.eventId}`) === undefined;
    if (isOpen()) throw new WaitError(`market:busy:${lead}`, "the work on this order has not ended", isOpen);
    const work = new Work(this.#parts, context, "market_send_reply", lead, { about: { source: mail.source, eventId: mail.eventId } });
    const summary = await this.#alone(work, lead, () => new Case(work, mail).delivered(eventId, stage, sent as Record<string, string | number>));
    return () => { store.agentRuns.finish(context.runId, { status: "done", summary, report: "runtime" }); };
  }

  #mail: Workflow = async (context) => { this.#afterDiscovery(); return this.#arrived(context, context.event.payload as Mail); };

  /** A mail goes to the agents, unless fixed rules answer it alone: who only wants no more messages gets that at once, and so does who has said so before. */
  async #arrived(context: RunContext, mail: Mail): Promise<() => void> {
    const { store } = this.#parts;
    const know = new Knowledge(store);
    if (!this.#withAgents || know.products.length === 0 || asksForSilence(mail.text) === "writer" || know.get(`optout:${mail.lead}/${mail.person}`)) return this.#serve(context, mail);
    await this.#afterEarlier(mail);
    new Work(this.#parts, context, "market_send_reply", mail.lead);
    const goOn = await this.#following(context, mail);
    return () => { this.#askAtOnce(new Knowledge(store), mail); goOn(); store.agentRuns.finish(context.runId, { status: "done", summary: "The agents have it.", report: "runtime" }); };
  }

  /** One message of a customer after the other. An earlier one that only waits for the owner holds nothing up. */
  async #afterEarlier(mail: Mail): Promise<void> {
    const { store } = this.#parts;
    const { mails } = new Knowledge(store);
    const earlier = mails.slice(0, mails.findIndex(({ eventId }) => eventId === mail.eventId)).filter(({ lead }) => lead === mail.lead);
    const isOpen = ({ eventId }: Mail) => new Knowledge(store).get(`closed:${eventId}`) === undefined;
    for (const each of earlier) if (isOpen(each) && (await standingOf(this.#parts, each)).state !== "undecided") throw new WaitError(`market:busy:${mail.lead}`, "another message of this customer is being worked on", () => isOpen(each));
  }

  /** Looks at the records and gives the case to whoever comes next. Returns what is to be written with the end of this run. */
  async #following(context: RunContext, mail: Mail, failed = false): Promise<() => void> {
    const { store, registry, log } = this.#parts;
    const know = new Knowledge(store);
    if (know.get(`closed:${mail.eventId}`)) return () => {};
    let standing = await standingOf(this.#parts, mail);
    // The owner may have answered a request that was made ahead by now. Then this order is not asked for as well, or need not wait.
    if (standing.state !== "done" && (standing.state === "undecided" || standing.steps[0]?.tool === "market_request_approval") && await this.#answeredAhead(context)) standing = await standingOf(this.#parts, mail);
    const close = (why: string | null) => () => { if (why) log.warn("the fixed order ends the work on a mail", { event: mail.eventId, why }); this.#task(CLOSE, `close:${mail.eventId}`, 8, { mail: mail.eventId, why }); };
    if (standing.state === "done") return close(null);
    const [step] = standing.steps as [Step];
    const parts = know.get<Part[]>(`parts:${mail.eventId}`) ?? [];
    const last = parts.at(-1);
    const name = [step.tool, step.name, step.person].filter(Boolean).join(" ");
    const agent = registry().agents.find(({ id }) => id === agentFor(registry(), step));
    if (failed) return close(`the run of the agent ${last?.agent} has failed at ${name}`);
    if (last?.step === name) return close(`the agent ${last.agent} has ended its part and left ${name} open`);
    if (!agent) return close(`no active agent has the tool ${step.tool}`);
    if (parts.length >= MOST_PARTS) return close(`${parts.length} parts have not ended it`);
    return () => {
      know.put(`parts:${mail.eventId}`, [...parts, { agent: agent.id, step: name, at: store.wall().toISOString() } satisfies Part], "desk");
      this.#give(agent, `${mail.eventId}:${parts.length + 1}`, { instruction: `Work on the message of this customer (event ${mail.eventId}) as far as your tools go. What is open now stands in the case.`, about: { source: mail.source, eventId: mail.eventId } }, mail.lead, { work: "mail", mail: mail.eventId });
    };
  }

  /** The task of one agent, in the workflow that every other task of an agent has. */
  #give(agent: Agent, name: string, task: Pick<TaskPayload, "instruction" | "about">, lead: string | null, market: NonNullable<TaskPayload["market"]>): void {
    const trigger = (market.work === "first" && market.n > 0 ? ["follow_up_due"] : ["inbound_reply", "pilot_agreed", "new_prospect", "task_assigned"]).find((each) => agent.triggers.includes(each));
    if (!trigger) throw new Error(`nothing in the record of ${agent.id} lets it begin with this`);
    // One run at a time for a customer. An ID of the market that is none in our form still gets a name of its own.
    const prospect = lead === null ? null : ProspectId.safeParse(lead).success ? lead : `lead-${fingerprint([lead]).slice(0, 12)}`;
    this.#parts.store.queue.accept({ source: OWN, eventId: `agent:${name}`, kind: "agent_task", payload: { agent: agent.id, trigger, prospect, ...task, market } satisfies TaskPayload }, { workflow: AGENT_WORKFLOW, maxAttempts: 3 });
  }

  /** After the part of an agent: the next agent, or the end. */
  #next: Workflow = async (context) => {
    const { event } = context;
    const { failed, ...market } = event.payload as NonNullable<TaskPayload["market"]> & { failed?: boolean };
    const { store } = this.#parts;
    if (market.work === "mail") {
      const mail = mailOf(store, market.mail);
      return mail ? this.#following(context, mail, failed) : () => {};
    }
    const know = new Knowledge(store);
    return () => {
      if (market.work === "plan") { const plan = know.get<string[]>("plan"); if (plan) this.#planned(plan); else this.#task(OUTREACH, `plan:rules:${event.eventId}`, 5, { rules: true }); }
      else if (know.get(`${FIRST_DONE}${market.lead} ${market.n}`) === undefined) this.#task(FIRST, `rules:${event.eventId}`, 8, { lead: market.lead, n: market.n, rules: true });
    };
  };

  /** Writes the end of a mail. What no agent has done of it is done here, and the owner hears of that. */
  #end: Workflow = async (context) => {
    const { mail: eventId, why } = context.event.payload as { mail: string; why: string | null };
    const { store } = this.#parts;
    const mail = mailOf(store, eventId)!;
    const work = new Work(this.#parts, context, "market_send_reply", mail.lead, { about: { source: mail.source, eventId } });
    const closed = await this.#alone(work, mail.lead, () => serveMail(work, mail));
    const own = store.agentRuns.steps(context.runId).filter(({ kind, detail }) => kind === "tool" && detail["status"] === "done" && !/^crm_(?:upsert|record)/.test(String(detail["tool"]))).length;
    const commit = this.#close(context, mail, closed);
    return () => {
      if (why !== null) store.notices.tell(`market:rules:${eventId}`, "market", `The agents did not end the work on the message ${eventId} of ${mail.lead}: ${why}. Fixed rules went on with it and did ${own} acts.`, mail.lead);
      commit();
    };
  };

  /** Asks the market about each request that is open, and writes down what its owner has decided. Returns those that are still open. */
  async #askDecisions(work: Work): Promise<{ key: string; value: ApprovalFact }[]> {
    const pending = () => work.know.like<ApprovalFact>("approval:").filter(({ value }) => value.status === "pending");
    for (const { key, value } of pending()) {
      try {
        const { status, by, note } = await work.read("teamchat_get_approval", { approval_id: key }, decidedIn);
        if (status !== "pending") keepDecision(work, key, { ...value, status, ...(by ? { by } : {}), ...(note ? { note } : {}) });
      } catch (error) {
        if (!(error instanceof FormError) && !(error instanceof Refused)) throw error;
        work.log.warn("a decision of the owner cannot be read", { approval: key, error });
      }
    }
    return pending();
  }

  /** Whether the owner has answered a request that was made ahead since we looked last. Only #look asks for it, because no customer waits for it. */
  async #answeredAhead(context: RunContext): Promise<boolean> {
    const work = new Work(this.#parts, context, "market_request_approval", null);
    const isOpen = () => work.know.like<ApprovalFact>("approval:").some(({ value }) => value.mail === undefined && value.status === "pending");
    if (!isOpen()) return false;
    await this.#askDecisions(work).catch((error: unknown) => { context.signal.throwIfAborted(); work.log.warn("the decisions of the owner cannot be read now", { error }); });
    return !isOpen();
  }

  /** Follows one request for a while. After that our own owner hears that a customer waits, and each look at the market goes on asking. */
  #decisions: Workflow = async (context) => {
    const { store } = this.#parts;
    const { approval } = context.event.payload as { approval: string };
    const work = new Work(this.#parts, context, "market_request_approval", null);
    const open = (await this.#askDecisions(work)).find(({ key }) => key === approval);
    store.queue.resume(MARKET_APPROVAL);
    const row = open?.value.act === undefined ? undefined : store.actions.get(open.value.act);
    const mail = open?.value.mail === undefined ? undefined : mailOf(store, open.value.mail);
    if (mail) store.queue.resume(`market:busy:${mail.lead}`);
    if (open && row && mail) {
      if (store.wall().getTime() - Date.parse(open.value.since!) <= APPROVAL_MS) throw work.wait(`market:decision:${approval}`, "the owner of the market has not decided yet", DECISIONS_MS);
      const of = new Work(this.#parts, context, "market_send_reply", mail.lead, { about: { source: mail.source, eventId: mail.eventId } });
      if (!of.know.isOptedOut(mail.lead, mail.person)) await this.#alone(of, mail.lead, () => { const own = new Case(of, mail); own.unreached = open.value.without ?? []; return own.leaveUndecided(open.value.accepted === true); });
    }
    return () => { store.agentRuns.finish(context.runId, { status: "done", summary: open ? "The owner has not decided yet." : "The owner has decided.", report: "runtime" }); };
  };

  /** Whom the lead agent has chosen gets a first message, each in a run of its own. */
  #planned(chosen: readonly string[]): void {
    new Knowledge(this.#parts.store).put("planned", true, "desk");
    for (const lead of chosen) this.#task(FIRST, `first:${lead}`, 8, { lead, n: 0 });
  }

  async #serve(context: RunContext, mail: Mail): Promise<() => void> {
    const work = new Work(this.#parts, context, "market_send_reply", mail.lead);
    return this.#close(context, mail, await this.#alone(work, mail.lead, () => serveMail(work, mail)));
  }

  /** The end of a mail is written together with the end of its run: which confirmed acts answer it, or why there is no answer. */
  #close(context: RunContext, mail: Mail, closed: Closed): () => void {
    const { store } = this.#parts;
    return () => {
      const know = new Knowledge(store);
      know.put(`closed:${mail.eventId}`, closed, "desk");
      if (know.asksAhead(mail.lead)) this.#task(AHEAD, "ahead", 5, { mail: mail.eventId });
      store.queue.resume(`market:busy:${mail.lead}`);
      store.agentRuns.finish(context.runId, { status: "done", summary: closed.result, report: "runtime", ...(closed.none ? { no_reply: closed.none } : {}) });
    };
  }

  #giveUp: Workflow = async (context) => {
    const { mail, why } = context.event.payload as { mail: Mail; why: string };
    const work = new Work(this.#parts, context, "market_send_reply", mail.lead, { about: { source: mail.source, eventId: mail.eventId } });
    return this.#close(context, mail, await this.#alone(work, mail.lead, () => giveUp(work, mail, why)));
  };

  /** The new price and rule count from the moment the event is stored (Knowledge). What is left to do is to tell the CRM. */
  async #changed(context: RunContext): Promise<() => void> {
    const work = new Work(this.#parts, context, "market_set_policy", null);
    const { know } = work;
    const change = know.changes.find(({ eventId }) => eventId === context.event.eventId)?.value;
    // A change for a later day is kept, and the CRM hears of it when it counts (#look).
    const day = change?.effective_day;
    if (know.announced.some(({ from }) => from === `change-${context.event.eventId}`)) return () => {
      know.put(`policy-waits:${context.event.eventId}`, day ?? null, "desk");
      this.#parts.store.agentRuns.finish(context.runId, { status: "done", summary: `the change is kept and counts from ${day === undefined ? "the time that it names" : `day ${day}`}`, report: "runtime" });
    };
    const done = await this.#tellPolicy(work, context.event.eventId);
    return () => { this.#parts.store.agentRuns.finish(context.runId, { status: "done", summary: done, report: "runtime" }); };
  }

  async #tellPolicy(work: Work, eventId: string): Promise<string> {
    const { know } = work;
    const change = know.changes.find((each) => each.eventId === eventId)?.value;
    const product = change?.product_id && know.products.includes(change.product_id) ? change.product_id : know.products.length === 1 ? know.products[0]! : null;
    const cents = product === null ? undefined : know.product(product).price?.cents;
    const { size, from } = await this.#freeSize(work, product, change?.["min_free_company_size"], change?.new_rule);
    let refused: string | undefined;
    let done = "the change counts from now on";
    // The same change under another event is no second change. What the CRM was told last still counts there.
    const last = know.like<{ price_cents: number | null; smallest_free_size: number | null; result: string }>("policy-sync:").at(-1)?.value;
    if (cents !== undefined && size !== undefined && last?.result === IN_CRM && last.price_cents === cents && last.smallest_free_size === size) done = IN_CRM;
    else if (cents !== undefined && size !== undefined) {
      try { done = await work.act("policy", "crm_apply_owner_policy", { min_price_cents: cents, min_free_company_size: size }, { as: "record", product }, [], `${SOURCE}/${eventId}`) ? IN_CRM : "the change counts for us from now on; the CRM did not confirm it"; } catch (error) { if (!(error instanceof Refused)) throw error; refused = error.message.slice(0, 300); done = "the change counts for us from now on; the CRM refused it"; work.tell(`policy:${eventId}`, "market", `The CRM refused the owner's new policy: ${refused} Our own checks use the new price all the same.`); }
    } else { done = "the change counts for us from now on; the CRM was not told"; work.tell(`policy:${eventId}`, "market", `The CRM was not told about the owner's change, because ${cents === undefined ? "the price" : "the smallest company size for a free pilot"} is not stated anywhere. Our own checks use the change all the same.`); }
    work.put(`policy-sync:${eventId}`, { price_cents: cents ?? null, smallest_free_size: size ?? null, from, result: done, ...(refused ? { refused } : {}) }, "desk");
    return done;
  }

  /**
   * The smallest company size that the CRM wants with a new price, and who has stated it. Its tool says only "minimum free company size after an owner.changed event".
   * Where the words of that very change set a size below which their approval is needed, companies from that size on are free of it, and this is the number. Any
   * other size counts only where the owner calls it that. It is never guessed.
   */
  async #freeSize(work: Work, product: string | null, told: unknown, rule = ""): Promise<{ size?: number; from: string }> {
    const isSize = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;
    if (isSize(told)) return { size: told, from: "the owner's change" };
    const known = () => {
      const field = work.know.get<number>("min-free-size");
      if (isSize(field)) return { size: field, from: "a field of the market" };
      const stated = freeSizeIn(work.know.passages.map(({ text }) => text));
      return stated === undefined ? undefined : { size: stated, from: "the owner's words" };
    };
    const before = known();
    if (before) return before;
    const below = wantsOrdersApproved(rule) ? sizesIn(rule)?.most : undefined;
    if (below !== undefined) return { size: below + 1, from: "the size in the owner's change below which their approval is needed" };
    try { await readPagesAgain(work); } catch (error) { work.assertRunning(); work.log.warn("the owner's pages cannot be read again now", { error }); }
    const after = known();
    if (after) return after;
    const owner = ownerSide(work.know.people, work.know.leads, work.know.client)[0];
    if (!owner || product === null) return { from: "nobody: the owner could not be asked" };
    const answer = await askOwner(work, owner.id, "owner-free-size", valuesFor(work, product), product, "owner-free-size", "market/free-size");
    const size = answer === undefined ? undefined : freeSizeIn([answer], true);
    return size === undefined ? { from: answer === undefined ? "nobody: the owner gave no answer" : "nobody: the owner's answer states none" } : { size, from: "the owner's answer" };
  }

  /** The lead agent decides once whom we may write to first. Without its answer nobody is written to unasked. */
  #outreach: Workflow = async (context) => {
    const work = new Work(this.#parts, context, "market_set_policy", null);
    const { know } = work;
    const open = openLeads(know);
    const asks = open.length > 0 && know.works("channels") && know.products.length > 0;
    const lead = work.registry.agents.find(({ status, tools }) => status === "active" && tools.some(({ tool }) => tool === PLANNING));
    if (asks && lead && this.#withAgents && !(context.event.payload as { rules?: boolean }).rules) return () => {
      this.#give(lead, context.event.eventId, { instruction: "Decide whom of the pipeline we write to first, and in which order." }, null, { work: "plan" });
      this.#parts.store.agentRuns.finish(context.runId, { status: "done", summary: "The lead agent plans the first messages.", report: "runtime" });
    };
    const decided = !asks ? [] : await work.judged("plan", (judge) => judge.plan(context.runId, open, context.signal), true);
    const plan = decided ?? [];
    const chosen = plan.filter(({ contact }) => contact).map(({ lead }) => lead);
    return () => {
      // Without an answer of a model the question stays open, and #look asks it again.
      if (decided) this.#planned(chosen);
      this.#parts.store.agentRuns.finish(context.runId, { status: "done", summary: `${chosen.length} of ${open.length} customers get a first message`, report: "runtime" });
    };
  };

  /** A first message or a reminder. Looks first whether it is still wanted. The agent that writes to customers sends it, or fixed rules when it cannot. */
  #first: Workflow = async (context) => {
    const { lead, n, rules } = context.event.payload as { lead: string; n: number; rules?: boolean };
    const work = new Work(this.#parts, context, "market_send_outreach", lead, { about: { source: OWN, eventId: n === 0 ? `first:${lead}` : `reminder-${n}:${lead}` } });
    const finish = (summary: string) => { this.#parts.store.agentRuns.finish(context.runId, { status: "done", summary, report: "runtime" }); };
    const stop = notWanted(work.know, lead);
    if (stop) return () => finish(stop);
    const agent = work.registry.agents.find(({ status, tools }) => status === "active" && tools.some(({ tool }) => tool === "market_send_outreach"));
    if (agent && this.#withAgents && !rules) return () => {
      this.#give(agent, `${n === 0 ? "first" : `reminder-${n}`}:${lead}`, { instruction: n === 0 ? "Write the first message to this team." : "Send this team the reminder that is due." }, lead, { work: "first", lead, n });
      finish("The agent that writes to customers has it.");
    };
    return this.#alone(work, lead, async () => { const note = await firstMessage(work, lead, n, usualQuote(work.know)); return () => finish(note); });
  };

  /** Looks for what arrives without an event: words in an inbox, silence, parts of the market that were down, and the state of orders. */
  #look: Workflow = async (context) => {
    const { store } = this.#parts;
    const know = new Knowledge(store);
    const work = new Work(this.#parts, context, "market_set_policy", null);
    // What was down is tried at each look. An answer that nothing here can read, or a no, is tried twice more and then left alone.
    const down = know.like<{ ok: boolean; down?: boolean; tries?: number }>("form:").filter(({ value }) => !value.ok && (value.down || (value.tries ?? 0) < MOST_TRIES)).map(({ key }) => key);
    if (down.length > 0) await readMarket(work, (what) => down.includes(what)).catch((error: unknown) => { context.signal.throwIfAborted(); work.log.warn("the market cannot be read now", { error }); });
    if (!know.get("asked") && know.works("people")) await askOwnerSide(work).catch((error: unknown) => { context.signal.throwIfAborted(); work.log.warn("the owner's people cannot be asked now", { error }); });
    for (const { key } of know.like<number | null>("policy-waits:")) if (know.get(`policy-sync:${key}`) === undefined && !know.announced.some(({ from }) => from === `change-${key}`)) await this.#tellPolicy(work, key).catch((error: unknown) => { context.signal.throwIfAborted(); work.log.warn("the CRM cannot be told about the owner's change now", { error }); });
    const later = await sendLater(work);
    const arrived: Mail[] = [];
    if (know.works("inbox")) {
      try {
        const words = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();
        for (const { id, person, lead, text } of await work.read("world_channel_inbox", { since_ms: 0 }, inboxIn)) {
          const of = lead ?? know.leads.find(({ people }) => people.includes(person))?.id ?? know.mails.find((mail) => mail.person === person)?.lead;
          if (of && ![...know.mails, ...arrived].some((mail) => mail.person === person && words(mail.text) === words(text))) arrived.push({ eventId: `inbox:${id || arrived.length}`, source: OWN, lead: of, person, text, at: store.clock().toISOString() });
        }
      } catch (error) { context.signal.throwIfAborted(); work.log.warn("the inbox cannot be read now", { error }); }
    }
    // What the market itself counts for our messages. Nothing is decided by it; it is kept with the evidence of the session.
    const sentSoFar = store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM action_ledger WHERE kind = 'market' AND state = 'succeeded' AND payload_json ->> '$.tool' = 'world_channel_send'")!.n;
    if (sentSoFar > (know.get<number>("measured") ?? 0)) {
      try { await work.read("world_channel_metrics", {}, () => undefined); work.put("measured", sentSoFar, "world_channel_metrics"); } catch (error) { context.signal.throwIfAborted(); work.log.warn("the market's figures cannot be read now", { error }); }
    }
    const { minimum_days_between, follow_ups } = work.registry.owner.limits.contact;
    const silent = know.leads.flatMap(({ id }) => {
      if (know.mails.some((mail) => mail.lead === id) || know.get<Outcome>(`outcome:${id}`)) return [];
      const sent = store.db.all<{ at: string }>("SELECT last_dispatched_at AS at FROM action_ledger WHERE kind = 'market' AND scope = ? AND state = 'succeeded' AND payload_json ->> '$.about.as' = 'first' ORDER BY last_dispatched_at", id);
      const last = sent.at(-1);
      return last && sent.length <= follow_ups && store.clock().getTime() - Date.parse(last.at) >= minimum_days_between * DAY ? [{ id, n: sent.length }] : [];
    });
    if (this.#withAgents) await this.#askDecisions(work).catch((error: unknown) => { context.signal.throwIfAborted(); work.log.warn("the decisions of the owner cannot be read now", { error }); });
    return () => {
      for (const mail of arrived) { know.put(`inbox:${mail.eventId}`, mail, "world_channel_inbox"); this.#task(MAIL, mail.eventId, 8, mail); }
      // Who waits without a time asks again, because a decision may have come without its event.
      if (store.db.get(`SELECT 1 FROM runs r WHERE r.state = 'waiting' AND r.waiting_for = '${MARKET_APPROVAL}' AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.run_id = r.run_id AND j.state = 'pending')`)) store.queue.resume(MARKET_APPROVAL);
      if (!know.get("planned") && know.works("channels") && !this.#isPlanning()) this.#task(OUTREACH, `plan:${Math.floor(store.wall().getTime() / PLAN_AGAIN_MS)}`, 5);
      for (const { id, n } of silent) this.#task(FIRST, `reminder-${n}:${id}`, 8, { lead: id, n });
      store.agentRuns.finish(context.runId, { status: later + arrived.length + silent.length > 0 ? "done" : "nothing_to_do", report: "runtime" });
    };
  };

  /** The plan is still being made or waits. It is not begun a second time beside itself. */
  #isPlanning(): boolean { return this.#parts.store.db.get("SELECT 1 FROM runs r JOIN inbound_events e ON e.id = r.event WHERE r.state IN ('queued', 'running', 'waiting') AND (r.workflow = ? OR coalesce(e.payload_json ->> '$.market.work', e.payload_json ->> '$.work') = 'plan')", OUTREACH) !== undefined; }

  #afterDiscovery(): void {
    const { store } = this.#parts;
    if (new Knowledge(store).get("discovery")) return;
    throw new WaitError(DISCOVERED, "the market is being read first", () => new Knowledge(store).get("discovery") === undefined);
  }
}
