import { loadConfig } from "../config.ts";
import { errorMessage } from "../util.ts";
import { runRegistryCommand } from "./commands.ts";

try {
  console.log(runRegistryCommand(process.argv[2], loadConfig(process.env).registryDir, process.cwd()));
} catch (error) {
  console.error(errorMessage(error));
  process.exitCode = 1;
}
