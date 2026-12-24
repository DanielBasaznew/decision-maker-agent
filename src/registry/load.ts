import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import * as z from "zod";
import { errorMessage, fingerprint } from "../util.ts";
import { AgentSchema, CatalogSchema, DiscoverySchema, MessagesSchema, ModelsSchema, OwnerSchema, ProductSchema, RulesSchema, type Agent, type Claim, type Product, type RegistryData, type Rule } from "./schema.ts";
import { crossCheck, isSellable, ruleText } from "./validate.ts";

/** The configuration cannot be used. problems lists everything found, so one run shows all of it. */
export class RegistryError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`registry rejected:\n- ${problems.join("\n- ")}`);
    this.problems = problems;
  }
}

/** One line of registries/versions.json: the content a version was released with. */
const VersionEntry = z.strictObject({ record: z.string(), version: z.string(), sha256: z.string() });
export type VersionEntry = z.infer<typeof VersionEntry>;
export const VERSIONS_FILE = "versions.json";

/** Validated, read-only business configuration. The only way to get one is loadRegistry(). */
export class Registry {
  readonly owner: RegistryData["owner"];
  readonly rules: readonly Rule[];
  readonly catalog: RegistryData["catalog"];
  readonly models: RegistryData["models"];
  readonly discovery: RegistryData["discovery"];
  readonly messages: RegistryData["messages"];
  readonly products: readonly Product[];
  readonly agents: readonly Agent[];
  /** Record name to version, for example "product:delivery-harness" to "1.0.0". Traces will store these. */
  readonly versions: Readonly<Record<string, string>>;

  constructor(data: RegistryData) {
    freeze(data);
    this.owner = data.owner;
    this.rules = data.rules.rules;
    this.catalog = data.catalog;
    this.models = data.models;
    this.discovery = data.discovery;
    this.messages = data.messages;
    this.products = data.products;
    this.agents = data.agents;
    this.versions = Object.freeze(Object.fromEntries(namedRecords(data).map(([name, record]) => [name, record.version])));
  }

  product(id: string): Product {
    return find(this.products, "product", id);
  }

  agent(id: string): Agent {
    return find(this.agents, "agent", id);
  }

  rule(id: string): Rule {
    return find(this.rules, "rule", id);
  }

  /** The rule with the owner's current limits filled in. */
  ruleText(id: string): string {
    return ruleText(this.rule(id), this.owner);
  }

  liveProducts(): Product[] {
    return this.products.filter((product) => product.status === "live");
  }

  /** The only claims an agent may make: evidence checked, and checked for the current capabilities. */
  sellableClaims(productId: string): Claim[] {
    const product = this.product(productId);
    return product.status === "live" ? product.capabilities.filter((claim) => isSellable(product, claim)) : [];
  }
}

/**
 * Reads and validates every record, or throws RegistryError. Nothing is cached: each call returns what is on disk now,
 * so an owner's change is seen by the next step that loads.
 */
export function loadRegistry(directory: string): Registry {
  const data = readRegistry(directory);
  const problems = compareVersions(data, readVersions(directory));
  if (problems.length > 0) throw new RegistryError(problems);
  return new Registry(data);
}

/**
 * For a program that asks again and again. The files are read when one of them has changed since the last call, so a change of the
 * owner still holds from the next step on. While they are wrong, every call throws.
 */
export function registryReader(directory: string): () => Registry {
  let last: { stamp: string; registry: Registry } | undefined;
  return () => {
    // Taken before reading: a change in between makes the next call read again.
    const stamp = stampOf(directory);
    if (last?.stamp !== stamp) last = { stamp, registry: loadRegistry(directory) };
    return last.registry;
  };
}

function stampOf(directory: string): string {
  return readdirSync(directory, { recursive: true, encoding: "utf8" }).sort().map((name) => {
    const { ino, size, mtimeNs, ctimeNs } = statSync(join(directory, name), { bigint: true });
    return [name, ino, size, mtimeNs, ctimeNs].join();
  }).join("\n");
}

/** Reads and validates the records without comparing them to versions.json. */
export function readRegistry(directory: string): RegistryData {
  const problems: string[] = [];
  function read<T>(path: string, schema: z.ZodType<T>): T | undefined {
    try {
      const parsed = schema.safeParse(parseJson(readFileSync(join(directory, path), "utf8")));
      if (parsed.success) return parsed.data;
      for (const issue of parsed.error.issues) problems.push(`${path}: ${issue.path.join(".") || "record"}: ${issue.message}`);
    } catch (error) {
      problems.push(`${path}: ${errorMessage(error)}`);
    }
    return undefined;
  }
  function readAll<T extends { id: string; version: string }>(folder: string, schema: z.ZodType<T>): T[] {
    const path = join(directory, folder);
    if (!existsSync(path) || !statSync(path).isDirectory()) {
      problems.push(`${folder}/ is missing`);
      return [];
    }
    const found = new Map<string, { file: string; version: string }>();
    const records: T[] = [];
    for (const name of readdirSync(path).sort()) {
      const file = `${folder}/${name}`;
      if (!name.endsWith(".json")) {
        problems.push(`${file}: unexpected file; only .json records belong here`);
        continue;
      }
      const record = read(file, schema);
      if (!record) continue;
      const earlier = found.get(record.id);
      if (earlier) {
        problems.push(earlier.version === record.version
          ? `${file}: duplicate identity ${record.id}, already defined in ${earlier.file}`
          : `${file}: conflicting versions of ${record.id}: ${earlier.version} in ${earlier.file} and ${record.version} here`);
        continue;
      }
      if (name !== `${record.id}.json`) problems.push(`${file}: must be named ${record.id}.json`);
      found.set(record.id, { file, version: record.version });
      records.push(record);
    }
    return records;
  }

  const owner = read("owner.json", OwnerSchema);
  const rules = read("rules.json", RulesSchema);
  const catalog = read("catalog.json", CatalogSchema);
  const models = read("models.json", ModelsSchema);
  const discovery = read("discovery_strategy.json", DiscoverySchema);
  const messages = read("messages.json", MessagesSchema);
  const products = readAll("products", ProductSchema);
  const agents = readAll("agents", AgentSchema);
  if (!owner || !rules || !catalog || !models || !discovery || !messages || problems.length > 0) throw new RegistryError(problems);

  const data = { owner, rules, catalog, models, discovery, messages, products, agents };
  problems.push(...namedRecords(data).flatMap(([name, record]) => checkLineage(name, record)), ...crossCheck(data));
  if (problems.length > 0) throw new RegistryError(problems);
  return data;
}

export function readVersions(directory: string): VersionEntry[] {
  try {
    return z.array(VersionEntry).parse(parseJson(readFileSync(join(directory, VERSIONS_FILE), "utf8")));
  } catch (error) {
    throw new RegistryError([`${VERSIONS_FILE}: ${errorMessage(error)}`]);
  }
}

/** The versions.json entries that describe the records as they are now. */
export function currentVersions(data: RegistryData): VersionEntry[] {
  return namedRecords(data).map(([record, content]) => ({ record, version: content.version, sha256: fingerprint(content) }));
}

function compareVersions(data: RegistryData, released: VersionEntry[]): string[] {
  const current = currentVersions(data);
  const problems = current.flatMap((entry) => {
    const latest = released.findLast((other) => other.record === entry.record);
    if (latest?.version === entry.version && latest.sha256 === entry.sha256) return [];
    if (latest?.version === entry.version) return [`${entry.record} changed but is still version ${entry.version}; give it a new version`];
    return [`${entry.record} ${entry.version} is not in ${VERSIONS_FILE} as the latest version; run npm run registry:update`];
  });
  for (const record of new Set(released.map((entry) => entry.record))) {
    if (!current.some((entry) => entry.record === record)) problems.push(`${record} was released but its file is gone; set its status instead of deleting it`);
  }
  return problems;
}

type Versioned = Pick<Product, "version" | "lineage">;

function namedRecords(data: RegistryData): [string, Versioned][] {
  return [
    ["owner", data.owner], ["rules", data.rules], ["catalog", data.catalog], ["models", data.models], ["discovery_strategy", data.discovery], ["messages", data.messages],
    ...data.products.map((record): [string, Versioned] => [`product:${record.id}`, record]),
    ...data.agents.map((record): [string, Versioned] => [`agent:${record.id}`, record]),
  ];
}

function checkLineage(name: string, { version, lineage }: Versioned): string[] {
  const problems: string[] = [];
  if (lineage.at(-1)?.version !== version) problems.push(`${name} is version ${version} but its lineage does not end there`);
  lineage.forEach((entry, index) => {
    const previous = lineage[index - 1];
    if (previous && !isNewer(entry.version, previous.version)) problems.push(`${name}: lineage goes from ${previous.version} to ${entry.version}`);
  });
  return problems;
}

export function isNewer(version: string, than: string): boolean {
  const [a, b] = [version, than].map((value) => value.split(".").map(Number)) as [number[], number[]];
  const index = a.findIndex((part, i) => part !== b[i]);
  return index >= 0 && a[index]! > b[index]!;
}

/** JSON.parse keeps the last of two equal keys without a word, which could hide a second price. This refuses it. */
function parseJson(source: string): unknown {
  const value: unknown = JSON.parse(source);
  if (JSON.stringify(value) !== source.replace(/("(?:[^"\\]|\\.)*")|\s+/g, "$1")) {
    throw new Error("a key is repeated, or a number or text is not in its plain form");
  }
  return value;
}

function find<T extends { id: string }>(list: readonly T[], kind: string, id: string): T {
  const entry = list.find((candidate) => candidate.id === id);
  if (!entry) throw new RegistryError([`unknown ${kind} ${id}`]);
  return entry;
}

function freeze(value: unknown): void {
  if (typeof value !== "object" || value === null) return;
  Object.values(value).forEach(freeze);
  Object.freeze(value);
}
