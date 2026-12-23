import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderDocuments } from "./documents.ts";
import { verifyEvidence } from "./evidence.ts";
import { currentVersions, isNewer, loadRegistry, readRegistry, readVersions, RegistryError, VERSIONS_FILE } from "./load.ts";

/**
 * check     validates the registry and confirms OFFER.md and RULES.md match it
 * update    records new versions in versions.json, then rewrites OFFER.md and RULES.md
 * evidence  compares every cited evidence file with its recorded hash (needs the cited repositories)
 */
export function runRegistryCommand(command: string | undefined, directory: string, root: string): string {
  switch (command) {
    case "check": {
      const registry = loadRegistry(directory);
      const drifted = Object.entries(renderDocuments(registry)).filter(([name, content]) => {
        const path = join(root, name);
        return !existsSync(path) || readFileSync(path, "utf8") !== content;
      });
      if (drifted.length > 0) throw new Error(`${drifted.map(([name]) => name).join(" and ")} do not match the registry; run npm run registry:update`);
      return `registry valid: ${registry.rules.length} rules, ${registry.products.length} products, ${registry.agents.length} agents. OFFER.md and RULES.md match it.`;
    }
    case "update": {
      const released = existsSync(join(directory, VERSIONS_FILE)) ? readVersions(directory) : [];
      const added = [];
      for (const entry of currentVersions(readRegistry(directory))) {
        const latest = released.findLast((other) => other.record === entry.record);
        if (latest?.version === entry.version && latest.sha256 === entry.sha256) continue;
        if (latest && !isNewer(entry.version, latest.version)) {
          throw new RegistryError([`${entry.record} changed but ${entry.version} is not newer than ${latest.version}; give it a new version`]);
        }
        added.push(entry);
      }
      writeFileSync(join(directory, VERSIONS_FILE), JSON.stringify([...released, ...added], null, 2) + "\n");
      for (const [name, content] of Object.entries(renderDocuments(loadRegistry(directory)))) writeFileSync(join(root, name), content);
      return `new versions: ${added.map((entry) => `${entry.record} ${entry.version}`).join(", ") || "none"}. OFFER.md and RULES.md written.`;
    }
    case "evidence": {
      const results = verifyEvidence(loadRegistry(directory), root);
      const failed = results.filter((entry) => entry.result !== "ok");
      if (failed.length > 0) throw new Error(`evidence not confirmed:\n${failed.map((entry) => `- ${entry.claim} ${entry.file}: ${entry.result}`).join("\n")}`);
      return `evidence confirmed: ${results.length} citations match their recorded hash.`;
    }
    default:
      throw new Error("usage: registry check | update | evidence");
  }
}
