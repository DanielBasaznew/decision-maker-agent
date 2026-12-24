import { createHmac, timingSafeEqual } from "node:crypto";
import * as z from "zod";
import { canonicalJson, type Clock } from "../util.ts";

const id = z.string().min(1).max(200);
const note = z.string().max(500);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);

/** Everything only the owner can do. proposal and stop name what the owner has seen, so a decision never covers anything else. */
export const COMMANDS = {
  approve: z.strictObject({ approval: id, proposal: sha256, reason: note }),
  reject: z.strictObject({ approval: id, proposal: sha256, reason: note }),
  stop: z.strictObject({ reason: note }),
  resume: z.strictObject({ stop: z.int().positive(), reason: note }),
  /** Says what became of an act whose result nobody could find out. */
  settle: z.strictObject({ action: id, result: z.enum(["happened", "did_not_happen", "give_up"]), external_id: id.optional() }),
  lift_opt_out: z.strictObject({ prospect: id, person: id.nullable(), reason: note }),
  /** Answers a question of the discovery strategy. */
  answer: z.strictObject({ question: id, answer: z.string().trim().min(1).max(1_000) }),
  /** Tells an agent, or all of them, how to work from now on. The same topic again replaces what was said; no text takes it back. */
  correct: z.strictObject({ agent: id, topic: z.string().regex(/^[a-z][a-z0-9-]{0,30}$/, "must be a short lower-case name"), text: z.string().trim().min(1).max(300).nullable() }),
  /** Says whether a possible duplicate is the team we know already. If it is, nothing is done with the second record. */
  duplicate: z.strictObject({ prospect: id, same: z.boolean(), reason: note }),
  /** Frees the place of a finished or cancelled pilot. */
  close_pilot: z.strictObject({ action: id, reason: note }),
  /** For an order that the owner completes: a document that the customer has sent, as parsed JSON. The report is prepared from it. */
  add_document: z.strictObject({ order: id, name: id, document: z.unknown().refine((value) => (JSON.stringify(value) ?? "").length <= 1_000_000, "the document is too large") }),
  /** report: the fingerprint of the report that the owner has read. It is what gets delivered. */
  release_report: z.strictObject({ order: id, report: sha256, reason: note }),
  /** The order cannot be carried out. It ends as failed. */
  decline_order: z.strictObject({ order: id, reason: note }),
  /** Lets a failed run go on after its cause is repaired. Every act in it is judged again. */
  continue_run: z.strictObject({ run: id, reason: note }),
  /** Starts a task for this team again that ended without its message. Every act in it is judged, and asked for, again. */
  start_again: z.strictObject({ prospect: id, reason: note }),
} as const;
export type CommandName = keyof typeof COMMANDS;
export type CommandOf<N extends CommandName> = z.infer<(typeof COMMANDS)[N]>;

const Envelope = z.strictObject({
  /** Chosen by the owner's adapter, new for each decision. A repeat of the same ID has no second effect. */
  id,
  by: id,
  issued_at: z.iso.datetime(),
  name: z.enum(Object.keys(COMMANDS) as [CommandName, ...CommandName[]]),
  arguments: z.unknown(),
});
export type OwnerCommand = z.infer<typeof Envelope>;
export interface SignedCommand { command: OwnerCommand; signature: string }

export class NotOwnerError extends Error {}

const PROOF = Symbol("made by OwnerBoundary");
const MAX_AGE_MS = 3_600_000;
const MAX_AHEAD_MS = 300_000;

/**
 * Shows that a command came from the owner. Only OwnerBoundary can make one, so a function that asks for it cannot be called
 * with a name, a message or a model's output instead.
 */
export class OwnerProof {
  readonly #command: OwnerCommand;
  constructor(key: symbol, command: OwnerCommand) {
    if (key !== PROOF) throw new NotOwnerError("only the owner boundary can vouch for the owner");
    this.#command = command;
  }
  get owner(): string { return this.#command.by; }
  get commandId(): string { return this.#command.id; }

  /**
   * The arguments, if this is a genuine proof for that command. An object that only looks like one is refused, and a proof for
   * one decision is worth nothing for another.
   */
  static read<N extends CommandName>(proof: OwnerProof, name: N): CommandOf<N> {
    if (!(#command in proof)) throw new NotOwnerError("this is not a proof of the owner");
    if (proof.#command.name !== name) throw new NotOwnerError(`the owner's command is ${proof.#command.name}, not ${name}`);
    return COMMANDS[name].parse(proof.#command.arguments) as CommandOf<N>;
  }
}

/**
 * The only place where somebody is recognised as the owner: by a signature with a key that agents, tools, prompts and
 * messages never see. What a text says about who wrote it plays no part. The adapter that signs is the owner's
 * command line (cli.ts).
 */
export class OwnerBoundary {
  readonly #key: string;
  readonly #ownerId: () => string;
  readonly #wall: Clock;

  constructor({ key, ownerId, wall }: { key: string; ownerId: () => string; wall: Clock }) {
    if (key.length < 32) throw new Error("the owner's key needs at least 32 characters");
    this.#key = key;
    this.#ownerId = ownerId;
    this.#wall = wall;
  }

  verify(input: unknown): { proof: OwnerProof; command: OwnerCommand } {
    const parsed = z.strictObject({ command: Envelope, signature: sha256 }).safeParse(input);
    if (!parsed.success) throw new NotOwnerError("this is not a signed command");
    const { command, signature } = parsed.data;
    if (!timingSafeEqual(Buffer.from(sign(command, this.#key), "hex"), Buffer.from(signature, "hex"))) throw new NotOwnerError("the signature is wrong");
    if (command.by !== this.#ownerId()) throw new NotOwnerError(`${command.by} is not the owner`);
    const age = this.#wall().getTime() - Date.parse(command.issued_at);
    if (age > MAX_AGE_MS || age < -MAX_AHEAD_MS) throw new NotOwnerError("the command is too old, or from the future");
    if (!COMMANDS[command.name].safeParse(command.arguments).success) throw new NotOwnerError(`the arguments of ${command.name} are wrong`);
    return { proof: new OwnerProof(PROOF, command), command };
  }
}

/** For the adapter that has recognised the owner. The operator itself only verifies. */
export function sign(command: OwnerCommand, key: string): string {
  return createHmac("sha256", key).update(canonicalJson(command)).digest("hex");
}
