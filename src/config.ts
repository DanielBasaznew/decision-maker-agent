import { resolve } from "node:path";
import { signingKey } from "./endpoint/signature.ts";
import { SIM_HOURS_HOST } from "./world/destination.ts";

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

/** How Sim Hours reaches the operator endpoint. relay: this program connects out. https: it listens, behind something that ends TLS. */
export type EndpointConfig = { transport: "relay"; url: string; key: string } | { transport: "https"; port: number; signingKey: Buffer };

/**
 * Whether the operator program may ask the model. Off unless the owner says so in the settings, because every request uses the provider's quota.
 * There is no default for the key, and no message repeats it.
 */
export function loadModelConfig(env: Record<string, string | undefined>): { key: string } | null {
  const mode = env["DMA_OPERATOR_MODEL"]?.trim() || "off";
  if (mode === "off") return null;
  if (mode !== "on") throw new ConfigError(`DMA_OPERATOR_MODEL must be "on" or "off"`);
  const key = env["DMA_MODEL_API_KEY"]?.trim();
  if (!key) throw new ConfigError("DMA_OPERATOR_MODEL is on, so DMA_MODEL_API_KEY must hold the key of the model provider");
  return { key };
}

/**
 * Whether the operator program only listens: it answers Sim Hours and records what comes, and no work of any kind is begun. For the first session of
 * an unknown market. It does not go together with a model.
 */
export function loadCaptureConfig(env: Record<string, string | undefined>): boolean {
  const mode = env["DMA_OPERATOR_CAPTURE"]?.trim() || "off";
  if (mode !== "on" && mode !== "off") throw new ConfigError(`DMA_OPERATOR_CAPTURE must be "on" or "off"`);
  if (mode === "on" && loadModelConfig(env)) throw new ConfigError("DMA_OPERATOR_CAPTURE and DMA_OPERATOR_MODEL are both on; a session that is only recorded asks no model");
  return mode === "on";
}

/**
 * Whether the operator works in the market of a Sim Hours session: it asks its people, writes to its customers, books, and orders under the rules of the owner
 * (DEC-22). Off unless the owner says so in the settings. It needs a model, and a session that is only recorded has none of it.
 */
export function loadMarketConfig(env: Record<string, string | undefined>): boolean {
  if (mayStandIn(env) && (env["DMA_OPERATOR_MARKET"]?.trim() || "off") === "off") throw new ConfigError("DMA_MARKET_OWNER_MAY_STAND_IN is on, and DMA_OPERATOR_MARKET is off");
  const mode = env["DMA_OPERATOR_MARKET"]?.trim() || "off";
  if (mode !== "on" && mode !== "off") throw new ConfigError(`DMA_OPERATOR_MARKET must be "on" or "off"`);
  if (mode === "on" && !loadModelConfig(env)) throw new ConfigError("DMA_OPERATOR_MARKET is on, so DMA_OPERATOR_MODEL has to be on too");
  return mode === "on";
}

/**
 * Whether the approval of the owner of a market also counts for people whom their brief wants to be asked and who cannot be reached. Their request names those
 * people. Off: such a pilot stays with the owner, because no rule of theirs says that they decide in the place of others.
 */
export function mayStandIn(env: Record<string, string | undefined>): boolean {
  const mode = env["DMA_MARKET_OWNER_MAY_STAND_IN"]?.trim() || "off";
  if (mode !== "on" && mode !== "off") throw new ConfigError(`DMA_MARKET_OWNER_MAY_STAND_IN must be "on" or "off"`);
  return mode === "on";
}

const RELAY_URL = `https://${SIM_HOURS_HOST}/api/mcp/relay`;

/** Settings of the operator program only. There is no default for a secret, and no message repeats one. */
export function loadEndpointConfig(env: Record<string, string | undefined>): EndpointConfig {
  const read = (name: string) => env[name]?.trim() || undefined;
  const transport = read("DMA_OPERATOR_TRANSPORT") ?? "relay";
  if (transport === "relay") {
    const key = read("SIMHOURS_RELAY_KEY");
    if (!key?.startsWith("swrelay.v1.")) throw new ConfigError("SIMHOURS_RELAY_KEY must hold the relay key of this endpoint (it starts with swrelay.v1. and is shown once, when the endpoint is registered)");
    const url = read("SIMHOURS_RELAY_URL") ?? RELAY_URL;
    if (url !== RELAY_URL && !/^http:\/\/127\.0\.0\.1:\d+\//.test(url)) throw new ConfigError(`SIMHOURS_RELAY_URL may only be ${RELAY_URL} or an address on this machine, for tests`);
    return { transport, url, key };
  }
  if (transport === "https") {
    const port = Number(read("DMA_HTTP_PORT") ?? 8787);
    if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new ConfigError("DMA_HTTP_PORT must be a port number");
    try {
      return { transport, port, signingKey: signingKey(read("SIMHOURS_SIGNING_SECRET") ?? "") };
    } catch (error) {
      throw new ConfigError(`SIMHOURS_SIGNING_SECRET: ${(error as Error).message}`);
    }
  }
  throw new ConfigError(`DMA_OPERATOR_TRANSPORT must be "relay" or "https"`);
}
