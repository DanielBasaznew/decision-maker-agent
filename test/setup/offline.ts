// Loaded before every test file (see "test" in package.json), so no test can reach the network.
import { installOfflineGuard } from "../../src/safety/offline-guard.ts";

installOfflineGuard();
