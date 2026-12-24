// A second process of the operator that is killed in the middle of a request to the model. Argument: the settings as JSON. It says
// "asked" when the request is out, and never gets an answer.
import { join } from "node:path";
import type { FactoryAccess } from "../../src/delivery/factory.ts";
import { Logger } from "../../src/log.ts";
import { loadRegistry } from "../../src/registry/load.ts";
import { installOfflineGuard } from "../../src/safety/offline-guard.ts";
import { Store } from "../../src/store/store.ts";
import { MockService } from "../../test/support/mock-service.ts";
import { assemble } from "./office.ts";

export interface Killed { dir: string; ahead: number; ownerKey: string; access: FactoryAccess }

installOfflineGuard();
const { dir, ahead, ownerKey, access } = JSON.parse(process.argv[2]!) as Killed;
const store = Store.forMarket(join(dir, "operator.db"), () => new Date(Date.now() + ahead));
const service = new MockService(join(dir, "service.db"), { settleMs: 0, idempotencyWindowMs: null });
const registry = loadRegistry("registries");
const operator = assemble({
  store, registry: () => registry, service, access: () => access, ownerKey, log: new Logger(() => {}), sleep: async () => {},
  transport: { external: false, send: () => { process.stdout.write("asked\n"); return new Promise(() => { setInterval(() => {}, 1_000); }); } },
});
while (await operator.runNext()) { /* until it is killed */ }
process.stdout.write("nothing was due\n");
