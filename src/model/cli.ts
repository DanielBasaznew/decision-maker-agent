import { join } from "node:path";
import { loadConfig } from "../config.ts";
import { Logger } from "../log.ts";
import { loadRegistry } from "../registry/load.ts";
import { installOfflineGuard } from "../safety/offline-guard.ts";
import { Store } from "../store/store.ts";
import { errorMessage } from "../util.ts";
import { checkModelAccess } from "./check.ts";
import { OpenAiTransport } from "./http.ts";

// The only command that contacts a model provider. It needs the owner's approval in registries/models.json and a key, sends at
// most six small requests with invented data in the life of a state folder, and can reach no other address.
const log = new Logger();
try {
  const config = loadConfig(process.env);
  const registry = loadRegistry(config.registryDir);
  const { provider, approved } = registry.models;
  installOfflineGuard(approved ? [new URL(provider.base_url).hostname] : []);
  const key = process.env["DMA_MODEL_API_KEY"] ?? "";
  log.registerSecret(key);
  if (!approved) throw new Error("the owner has not approved access to the model provider (registries/models.json); nothing was sent");
  const store = new Store(join(config.stateDir, "model-check.db"));
  try {
    const report = await checkModelAccess({ registry, store, transport: new OpenAiTransport(provider.base_url, key), log });
    console.log(log.scrub(JSON.stringify(report, null, 2)));
    if (report.checks.some((check) => !check.passed)) process.exitCode = 1;
  } finally {
    store.close();
  }
} catch (error) {
  console.error(log.scrub(errorMessage(error)));
  process.exitCode = 1;
}
