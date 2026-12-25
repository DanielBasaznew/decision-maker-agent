import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { loadConfig } from "../config.ts";
import { Logger } from "../log.ts";
import { health } from "../ops/health.ts";
import { marketReport } from "../market/report.ts";
import { activity, events, jobs, usage } from "../ops/observe.ts";
import { openOperator } from "../program.ts";
import { installOfflineGuard } from "../safety/offline-guard.ts";
import { reportText } from "../schedule/report.ts";
import { localKey } from "../secrets.ts";
import { errorMessage } from "../util.ts";
import { sign, type CommandName, type CommandOf } from "./boundary.ts";

/**
 * The owner's channel: npm run owner -- <command>. Whoever can read the owner's key file on this machine is the owner; the file is
 * made on first use for this user only. It works while the operator runs, and while it is stopped.
 */
const HELP = `npm run owner -- <command>

  health                               whether the program runs, reaches Sim Hours and may work, and what keeps it from working
  status                               what is going on: session, stop, runs, acts, failed and unclear work
  requests                             what waits for your decision
  notices                              what was done without asking you, and has to be reported
  weekly [week]                        the report about a week: goal, forecasts, customers, risks, costs
  jobs                                 work that is not finished, and what it waits for
  activity [count]                     the newest steps of the agents
  usage [day]                          tokens and requests against each limit, and failures of the model
  events                               what Sim Hours has sent, the form of what cannot be read yet, and the tools of its world
  market                               the market of the session: prices, each customer, approvals, orders, unclear acts
  schedule                             what starts by itself and when, and what waits for a limit
  corrections                          what you want the agents to do differently
  correct <agent>|all <topic> <text>   tells an agent how to work from now on; the same topic again replaces it
  take-back <agent>|all <topic>        ends a correction
  pipeline                             teams found, the plan, who may be written to, and questions for you
  answer <question> <answer>           answers one of those questions
  duplicate <prospect> same|different [reason]   says whether it is the team we know already
  approve <approval> [reason]          carry out exactly the proposal shown under "requests"
  reject <approval> [reason]
  stop [reason]                        nothing is worked on or sent any more
  resume [reason]                      ends the stop now in force
  look-up <action>                     asks the service what became of an unclear act; sends nothing
  settle <action> happened|did_not_happen|give_up [external id]
  deliveries                           how each order stands, the reports, and what cannot be ordered now
  report <order>                       the report that was prepared for an order you complete yourself
  document <order> <file>              adds an OpenAPI description in JSON that the customer has sent, and prepares the report again
  release <order> [reason]             delivers the report as it stands now
  decline <order> [reason]             ends an order that cannot be carried out
  continue <run> [reason]              lets a failed run go on after its cause is repaired
  again <prospect> [reason]            starts a task again that ended without its message, for example when a request expired
  close-pilot <action> [reason]        gives back the place of a finished pilot
  lift-opt-out <prospect> <person|all> [reason]`;

function readDocument(file: string): unknown {
  const text = readFileSync(file, "utf8");
  try { return JSON.parse(text) as unknown; } catch { throw new Error(`${basename(file)} is not JSON. The audit reads JSON only, so ask the customer for it, or convert a YAML file first`); }
}

const show = (value: unknown) => console.log(JSON.stringify(value, null, 2));

async function run([command, ...rest]: string[]): Promise<void> {
  if (!command || command === "help") return console.log(HELP);
  const config = loadConfig(process.env);
  const opened = openOperator(config, new Logger());
  const { store, registry, services, channels, operator: { desk } } = opened;
  const [first = "", ...others] = rest;
  const words = (parts: string[]) => parts.join(" ") || "no reason given";
  const send = <N extends CommandName>(name: N, args: CommandOf<N>) => {
    const signed = { id: randomUUID(), by: registry().owner.id, issued_at: store.wall().toISOString(), name, arguments: args };
    const answer = desk.receive({ command: signed, signature: sign(signed, localKey(config.stateDir, "owner")) });
    show(answer);
    if (answer.result === "refused") process.exitCode = 1;
  };
  /** The decision names the proposal that is on record under this approval, so it covers nothing else. */
  const decide = (name: "approve" | "reject") => {
    const request = desk.requests().find(({ approval }) => approval === first);
    if (!request) throw new Error(`no request ${first} waits for a decision; see "requests"`);
    send(name, { approval: request.approval, proposal: request.proposal_sha256, reason: words(others) });
  };
  try {
    if (command === "health") {
      const found = health(store, config.stateDir, store.wall());
      show(found);
      if (!found.ready_to_work && !found.only_records?.ready) process.exitCode = 1;
    } else if (command === "jobs") show(jobs(store));
    else if (command === "activity") console.log(activity(store, first === "" ? 20 : Math.min(1_000, Math.max(1, Math.floor(Number(first)) || 20))).join("\n") || "no agent has worked yet");
    else if (command === "usage") show(usage(store, registry(), first || undefined));
    else if (command === "events") show(events(store, config.stateDir));
    else if (command === "market") show(marketReport(store));
    else if (command === "status") show(desk.status());
    else if (command === "requests") show(desk.requests());
    else if (command === "notices") show({ reported: desk.reported(), acts: desk.notices() });
    else if (command === "pipeline") show(desk.pipeline());
    else if (command === "weekly") {
      const report = desk.weekly(first === "" ? undefined : Number(first));
      if (!report) throw new Error("there is no such report yet; one is written at the end of each week of the cycle");
      console.log(reportText(report));
    } else if (command === "schedule") show(desk.schedule());
    else if (command === "corrections") show(desk.corrections());
    else if (command === "correct" || command === "take-back") {
      const [topic = "", ...text] = others;
      if (command === "correct" && text.length === 0) throw new Error("say the agent, a short name for the topic, and what to do");
      send("correct", { agent: first, topic, text: command === "correct" ? text.join(" ") : null });
    }
    else if (command === "answer") {
      if (others.length === 0) throw new Error("say the question and your answer");
      send("answer", { question: first, answer: others.join(" ") });
    } else if (command === "duplicate") {
      if (others[0] !== "same" && others[0] !== "different") throw new Error("say same or different");
      send("duplicate", { prospect: first, same: others[0] === "same", reason: words(others.slice(1)) });
    } else if (command === "approve" || command === "reject") decide(command);
    else if (command === "stop") send("stop", { reason: words(rest) });
    else if (command === "resume") {
      const stop = store.killSwitch.ownerStop();
      if (!stop) throw new Error("no stop is in force that you could end");
      send("resume", { stop: stop.id, reason: words(rest) });
    } else if (command === "look-up") {
      const service = [...Object.values(services), ...Object.values(channels)].find(({ name }) => name === store.actions.get(first)?.service);
      if (!service) throw new Error(`no service here knows act ${first}`);
      const { state, external_id } = await desk.lookUp(first, service);
      show({ action: first, state, external_id });
    } else if (command === "settle") send("settle", { action: first, result: others[0] as CommandOf<"settle">["result"], ...(others[1] ? { external_id: others[1] } : {}) });
    else if (command === "deliveries") show({ ...desk.deliveries(), reviews: desk.deliveries().reviews.map(({ report, ...review }) => ({ ...review, report: report === null ? null : `see: report ${review.order}` })) });
    else if (command === "report" || command === "release") {
      const review = desk.deliveries().reviews.find(({ order }) => order === first);
      if (!review?.report || !review.report_sha256) throw new Error(`there is no report for order ${first}`);
      if (command === "report") console.log(review.report);
      else send("release_report", { order: first, report: review.report_sha256, reason: words(others) });
    } else if (command === "document") {
      if (!others[0]) throw new Error("name the file");
      send("add_document", { order: first, name: basename(others[0]), document: readDocument(others[0]) });
    } else if (command === "decline") send("decline_order", { order: first, reason: words(others) });
    else if (command === "again") send("start_again", { prospect: first, reason: words(others) });
    else if (command === "continue") send("continue_run", { run: first, reason: words(others) });
    else if (command === "close-pilot") send("close_pilot", { action: first, reason: words(others) });
    else if (command === "lift-opt-out") {
      // Said in full, because it lets somebody be written to again.
      if (!others[0]) throw new Error("name the person, or all for the whole team");
      send("lift_opt_out", { prospect: first, person: others[0] === "all" ? null : others[0], reason: words(others.slice(1)) });
    } else throw new Error(`unknown command ${command}\n\n${HELP}`);
  } finally {
    opened.close();
  }
}

installOfflineGuard();
try {
  await run(process.argv.slice(2));
} catch (error) {
  console.error(errorMessage(error));
  process.exitCode = 1;
}
