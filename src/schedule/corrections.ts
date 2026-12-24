import { eventOf } from "../discovery/discovery.ts";
import type { Memory } from "../memory/memory.ts";
import type { Entry } from "../memory/schema.ts";
import { OwnerProof } from "../owner/boundary.ts";
import type { Proposal } from "../store/approvals.ts";

export const EVERYBODY = "all";
/** They are never shortened, so there is a limit to what one agent has to carry. */
const MOST = 6;

/** A lasting correction of the owner. It says how to work. It cannot allow anything: prices, rules and tiers stand in the registries. */
export interface Correction { agent: string; topic: string; text: string; version: number; since: string; /** The command that made this version. */ command: string }

const keyOf = (agent: string, topic: string) => `${agent}_${topic}`;

/** The ones in force, for one agent or for everybody's. */
export function corrections(memory: Memory, agent?: string): Correction[] {
  const known = new Set([EVERYBODY, ...memory.registry.agents.map(({ id }) => id)]);
  return (memory.entries({ kinds: ["style_note"] }) as Entry<"style_note">[]).flatMap(({ key, value, version, recordedAt, source }) => {
    if (value.withdrawn) return [];
    const [to, ...topic] = key.split("_");
    // A note without an agent in its name is for everybody.
    const mine = known.has(to!) && topic.length > 0 ? { agent: to!, topic: topic.join("_") } : { agent: EVERYBODY, topic: key };
    return agent === undefined || mine.agent === agent || mine.agent === EVERYBODY ? [{ ...mine, text: value.text, version, since: recordedAt, command: eventOf({ source }).eventId }] : [];
  });
}

/** Records a correction as the owner said it, or takes it back when there is no text. The earlier versions stay on record. The command is a stored event already. */
export function correct(memory: Memory, proof: OwnerProof): void {
  const { agent, topic, text } = OwnerProof.read(proof, "correct");
  if (agent !== EVERYBODY && !memory.registry.agents.some(({ id }) => id === agent)) throw new Error(`there is no agent ${agent}; name one, or ${EVERYBODY}`);
  const key = keyOf(agent, topic);
  const old = (memory.entries({ kinds: ["style_note"] }) as Entry<"style_note">[]).find((entry) => entry.key === key);
  if (text === null && (!old || old.value.withdrawn)) throw new Error(`no correction ${topic} is in force for ${agent}`);
  const others = corrections(memory).filter((entry) => entry.agent === agent && entry.topic !== topic);
  if (text !== null && others.length >= MOST) throw new Error(`${agent} has ${MOST} corrections already; replace one or take one back (${others.map((entry) => entry.topic).join(", ")})`);
  memory.write({ kind: "style_note", key, value: text === null ? { text: old!.value.text, withdrawn: true } : { text }, source: { event: { source: "owner", eventId: proof.commandId } }, confidence: "confirmed", ...(old ? { replaces: old.id } : {}) }, { by: proof.owner, prospect: null });
}

/** What the owner rejected about one prospect, with their reason. A reason may name that prospect, so it goes to no other task. */
export function rejections(memory: Memory, prospect: string): { act: string; reason: string; at: string }[] {
  return memory.store.approvals.inState("rejected").flatMap(({ prospect_id, proposal_json, note, decided_at }) => {
    if (prospect_id !== prospect || proposal_json === null) return [];
    const { kind, tool } = JSON.parse(proposal_json) as Proposal;
    return [{ act: `${kind.replaceAll("_", " ")} (${tool})`, reason: withoutName(note ?? "none given", memory), at: decided_at! }];
  });
}

/** A model reads it, and a provider may keep what it is sent. */
export function withoutName(text: string, { registry: { owner } }: Pick<Memory, "registry">): string {
  return owner.name.split(" ").reduce((rest, name) => rest.replace(new RegExp(`\\b${name}\\b`, "gi"), "the owner"), text);
}
