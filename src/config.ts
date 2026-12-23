import { resolve } from "node:path";

export interface Config {
  /** Only the offline sandbox exists. An external mode belongs to a later approved step. */
  mode: "sandbox";
  /** Absolute path of the local runtime state directory. */
  stateDir: string;
  /** Absolute path of the business configuration. */
  registryDir: string;
}

export class ConfigError extends Error {}

/** Reads settings from the environment. An empty value counts as not set, as in a copied .env.example. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const mode = env["DMA_MODE"]?.trim() || "sandbox";
  if (mode !== "sandbox") {
    throw new ConfigError(`DMA_MODE must be "sandbox"; no other mode is implemented`);
  }
  return {
    mode,
    stateDir: resolve(env["DMA_STATE_DIR"]?.trim() || "data/runtime"),
    registryDir: resolve(env["DMA_REGISTRY_DIR"]?.trim() || "registries"),
  };
}
