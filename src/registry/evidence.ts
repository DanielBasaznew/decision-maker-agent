import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { sha256Hex } from "../util.ts";
import type { Registry } from "./load.ts";

export interface EvidenceResult {
  product: string;
  claim: string;
  file: string;
  /** missing_repository means nothing was checked, so it does not count as a pass. */
  result: "ok" | "changed" | "missing_file" | "missing_repository";
}

/** Reads every cited file from Git at its cited commit and compares its SHA-256. Changes nothing in any repository. */
export function verifyEvidence(registry: Registry, root: string): EvidenceResult[] {
  return registry.products.flatMap((product) => product.capabilities.flatMap((claim) => claim.evidence.map((evidence) => {
    const repository = registry.catalog.repositories.find((entry) => entry.id === evidence.repository);
    const directory = resolve(root, repository?.local_path ?? "");
    let result: EvidenceResult["result"];
    if (!repository || git(directory, "cat-file", "-e", `${evidence.commit}^{commit}`) === undefined) {
      result = "missing_repository";
    } else {
      const content = git(directory, "cat-file", "blob", `${evidence.commit}:${evidence.path}`);
      result = content === undefined ? "missing_file" : sha256Hex(content) === evidence.sha256 ? "ok" : "changed";
    }
    return { product: product.id, claim: claim.id, file: `${evidence.repository}@${evidence.commit.slice(0, 7)}:${evidence.path}`, result };
  })));
}

function git(directory: string, ...args: string[]): Buffer | undefined {
  try {
    return execFileSync("git", ["-C", directory, ...args], { stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return undefined;
  }
}
