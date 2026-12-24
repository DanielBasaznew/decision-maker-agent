import { MockOwner } from "../../demo/agents/mock-owner.ts";
import { OwnerBoundary, type CommandName, type CommandOf, type OwnerProof } from "../../src/owner/boundary.ts";

/** A genuine proof, made the only way there is: by a boundary from a signed command. */
export function proofOf<N extends CommandName>(name: N, args: CommandOf<N>): OwnerProof {
  const wall = () => new Date();
  const owner = new MockOwner("the-owner", wall);
  return new OwnerBoundary({ key: owner.key, ownerId: () => "the-owner", wall }).verify(owner.command(name, args)).proof;
}
