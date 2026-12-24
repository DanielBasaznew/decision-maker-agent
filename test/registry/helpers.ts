import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RegistryError } from "../../src/registry/load.ts";

// Records are edited as loose JSON, because many tests make them invalid on purpose.
export type Loose = any;

/** A throwaway copy of the approved registry, so experiments never touch registries/. */
export class Fixture {
  readonly root = mkdtempSync(join(tmpdir(), "dma-registry-"));
  readonly directory = join(this.root, "registries");

  constructor() {
    cpSync("registries", this.directory, { recursive: true });
  }

  read(file: string): Loose {
    return JSON.parse(readFileSync(join(this.directory, file), "utf8"));
  }

  write(file: string, record: Loose): void {
    writeFileSync(join(this.directory, file), JSON.stringify(record, null, 2));
  }

  edit(file: string, change: (record: Loose) => void): void {
    const record = this.read(file);
    change(record);
    this.write(file, record);
  }

  /** Edits a record the way the owner would: with the next version and a reason. Returns that version. */
  release(file: string, reason: string, change: (record: Loose) => void): string {
    const [major, minor] = this.read(file).version.split(".").map(Number);
    const version = `${major}.${minor + 1}.0`;
    this.edit(file, (record) => {
      change(record);
      record.version = version;
      record.lineage.push({ version, date: "2026-12-24", by: "daniel-basaznew", reason });
    });
    return version;
  }

  /** The discovery strategy of a new product, copied from one with the same criteria. */
  discover(product: string, like: string): void {
    this.release("discovery_strategy.json", `Add ${product}`, (record) => {
      record.products.push({ ...record.products.find((entry: Loose) => entry.product === like), product });
      record.first_choice.push(product);
    });
  }

  document(name: string): string {
    return readFileSync(join(this.root, name), "utf8");
  }

  remove(): void {
    rmSync(this.root, { recursive: true, force: true });
  }
}

/** The problems reported when load() is refused. Fails when it is not refused. */
export function problemsOf(load: () => unknown): string {
  try {
    load();
  } catch (error) {
    if (error instanceof RegistryError) return error.problems.join("\n");
    throw error;
  }
  throw new Error("the registry was accepted");
}
