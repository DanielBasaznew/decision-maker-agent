import { loadCaptureConfig, loadConfig, loadEndpointConfig, loadMarketConfig, mayStandIn, loadModelConfig } from "./config.ts";
import { Logger } from "./log.ts";
import { OpenAiTransport } from "./model/http.ts";
import { startEndpoint } from "./program.ts";
import { loadRegistry } from "./registry/load.ts";
import { installOfflineGuard } from "./safety/offline-guard.ts";
import { SIM_HOURS_HOST } from "./world/destination.ts";

// The operator endpoint: npm run operator. With the relay it may reach Sim Hours, with
// DMA_OPERATOR_MODEL=on also the provider the owner has approved, and otherwise nothing at all.
// With DMA_OPERATOR_MARKET=on it works in the market of the session, and with DMA_OPERATOR_CAPTURE=on it only records what comes.
const log = new Logger();
try {
  const config = loadConfig(process.env);
  const transport = loadEndpointConfig(process.env);
  const model = loadModelConfig(process.env);
  const capture = loadCaptureConfig(process.env);
  const market = loadMarketConfig(process.env);
  const { provider, approved } = loadRegistry(config.registryDir).models;
  if (model && !approved) throw new Error("the owner has not approved access to the model provider (registries/models.json)");
  if (model) log.registerSecret(model.key);
  // With a relay on this machine, as in the tests, nothing of Sim Hours is reached, not even the world that a session names.
  const reachesSimHours = transport.transport === "relay" && new URL(transport.url).hostname === SIM_HOURS_HOST;
  installOfflineGuard([...(reachesSimHours ? [SIM_HOURS_HOST] : []), ...(model ? [new URL(provider.base_url).hostname] : [])]);
  const running = await startEndpoint(config, transport, log, { capture, market, ownerStandsIn: mayStandIn(process.env), ...(model ? { transport: new OpenAiTransport(provider.base_url, model.key) } : {}) });
  const end = (signal: string) => {
    log.info("stopping", { signal });
    running.stop().then(() => log.info("stopped"), (error: unknown) => { log.error("the stop failed", { error }); process.exitCode = 1; });
  };
  process.once("SIGINT", end);
  process.once("SIGTERM", end);
} catch (error) {
  log.error("the operator endpoint did not start", { error });
  process.exitCode = 1;
}
