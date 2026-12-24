// A second operator process that works on the same state until it is killed. The demonstration and the recovery tests end it with SIGKILL at the
// worst moments of an order. Argument: the settings as JSON. It needs no model: the order was proposed and approved before.
import { byName } from "../../src/delivery/channel.ts";
import { FactoryChannel, type FactoryAccess } from "../../src/delivery/factory.ts";
import { Logger } from "../../src/log.ts";
import { assembleOperator } from "../../src/operator.ts";
import { loadRegistry } from "../../src/registry/load.ts";
import { installOfflineGuard } from "../../src/safety/offline-guard.ts";
import { Store } from "../../src/store/store.ts";
import { pilotTools } from "../../src/tools/pilot.ts";

/** before_sending: it ends itself when the ledger says that the order is being sent, and nothing was sent. Without it, others end it. */
export interface Interrupted { path: string; now: number; ahead: number; ownerKey: string; access: FactoryAccess; crash?: "before_sending" }

installOfflineGuard();
const { path, now, ahead, ownerKey, access, crash } = JSON.parse(process.argv[2]!) as Interrupted;
const store = new Store(path, () => new Date(now), () => new Date(Date.now() + ahead));
const factory = new FactoryChannel({ access: () => access, clock: store.clock, wall: store.wall });
if (crash) factory.send = () => { process.kill(process.pid, "SIGKILL"); return new Promise(() => {}); };
const channels = byName(factory);
const mail = { name: "mail", send: () => Promise.reject(new Error("this process writes to nobody")) };
const operator = assembleOperator({
  store, registry: () => loadRegistry("registries"), tools: pilotTools({ mail }, channels), sandbox: Object.keys(channels), channels, ownerKey, log: new Logger(() => {}),
  transport: { external: false, send: () => Promise.reject(new Error("this process asks no model")) },
});
while (await operator.runNext()) { /* until it is killed, or nothing is due */ }
store.close();
