import { loadConfig, loadEndpointConfig } from "./config.ts";
import { Logger } from "./log.ts";
import { startEndpoint } from "./program.ts";
import { installOfflineGuard } from "./safety/offline-guard.ts";
import { SIM_HOURS_HOST } from "./world/destination.ts";

// The operator endpoint: npm run operator. With the relay it may reach Sim Hours and nothing else, and otherwise nothing at all.
const log = new Logger();
try {
  const config = loadConfig(process.env);
  const transport = loadEndpointConfig(process.env);
  installOfflineGuard(transport.transport === "relay" ? [SIM_HOURS_HOST] : []);
  const running = await startEndpoint(config, transport, log);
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
