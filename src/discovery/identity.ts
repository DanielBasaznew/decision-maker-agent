import { sha256Hex } from "../util.ts";

// How two records are recognised as one team. The keys are hashes, so a forgotten team leaves no name behind.

/** Equal for "Larch Labs", "larch-labs" and "Larch Labs Ltd." */
export function nameKey(name: string): string {
  const words = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  while (words.length > 1 && /^(ltd|limited|inc|incorporated|llc|gmbh|plc|corp|corporation|co|company|bv|ab|oy|sa|srl)$/.test(words.at(-1)!)) words.pop();
  return sha256Hex(words.join(""));
}

export function domainKey(domain: string): string {
  return sha256Hex(domain.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").replace(/[/:?#].*$/, "").replace(/\.$/, ""));
}

/** Readable, because people and agents have to name the team. A second team with that name gets a suffix. */
export function newId(company: string, record: string, taken: ReadonlySet<string>): string {
  const slug = company.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
  const suffix = sha256Hex(record).slice(0, 6);
  if (slug === "") return `team-${suffix}`;
  return taken.has(slug) ? `${slug}-${suffix}` : slug;
}
