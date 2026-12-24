// A stand-in for the channel through which the owner answers. It has recognised the owner by other means and signs what they
// decide. The operator only gets the signed command. Step 12 replaces it with the real channel; only the tests and the
// demonstrations use it.
import { randomBytes, randomUUID } from "node:crypto";
import { sign, type CommandName, type CommandOf, type SignedCommand } from "../../src/owner/boundary.ts";
import type { Answer, OpenRequest, OwnerDesk } from "../../src/owner/desk.ts";

export class MockOwner {
  readonly key: string;
  #id: string;
  #wall: () => Date;
  constructor(id: string, wall: () => Date = () => new Date(), key = randomBytes(32).toString("hex")) { this.#id = id; this.#wall = wall; this.key = key; }

  command<N extends CommandName>(name: N, args: CommandOf<N>, commandId: string = randomUUID()): SignedCommand {
    const command = { id: commandId, by: this.#id, issued_at: this.#wall().toISOString(), name, arguments: args };
    return { command, signature: sign(command, this.key) };
  }

  send<N extends CommandName>(desk: OwnerDesk, name: N, args: CommandOf<N>): Answer { return desk.receive(this.command(name, args)); }
  approve(desk: OwnerDesk, { approval, proposal_sha256: proposal }: OpenRequest, reason = "ok"): Answer { return this.send(desk, "approve", { approval, proposal, reason }); }
  reject(desk: OwnerDesk, { approval, proposal_sha256: proposal }: OpenRequest, reason = "no"): Answer { return this.send(desk, "reject", { approval, proposal, reason }); }
}
