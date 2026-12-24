// Stands in for the Week 2 harness on this machine: the same front door as far as our adapter sees it, and no building. It answers as that
// code does at 4d20e97 (src/http/server.ts, src/http/replay.ts, src/services/orders.ts). demo/delivery/compatibility.ts compares the two.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { buffer } from "node:stream/consumers";
import { checkSignature, signingKey } from "../../src/endpoint/signature.ts";
import type { FactoryAccess } from "../../src/delivery/factory.ts";
import { sha256Hex } from "../../src/util.ts";

export const SECRET = `whsec_${Buffer.alloc(32, 7).toString("base64")}`;
type State = "queued" | "discovering" | "building" | "testing" | "deploying" | "live" | "failed";
interface Order { run_id: string; client_name: string; request_text: string; state: State; note: string; release?: string }
/** before: it goes away without having read the order. after: it has the order, and the answer is lost. hang: it has the order and never answers.
 * late: the connection breaks, and it stores the order only when arrive() is called. */
export type Trouble = "before" | "late" | "after" | "hang" | "error";

export class StandInHarness {
  readonly orders = new Map<string, Order>();
  /** Orders that another run_id pushed aside. More than none means that something was built twice. */
  readonly retired: string[] = [];
  submissions = 0;
  statusCalls = 0;
  troubles: Trouble[] = [];
  onOrder: () => void = () => {};
  /** Stores an order that was held back. */
  arrive: () => void = () => {};
  #server: Server | undefined;
  #port = 0;
  #replays = new Map<string, unknown>();
  readonly #now: () => Date;
  constructor(now: () => Date = () => new Date()) { this.#now = now; }

  get url(): string { return `http://127.0.0.1:${this.#port}`; }
  get access(): FactoryAccess {
    // Invented, and useless anywhere: .invalid is reserved for names that never exist.
    return { url: this.url, signingSecret: SECRET, world: { mcp_url: "https://world.invalid/api/mcp", factory_token: "invented-factory-token", app_token: "invented-app-token", expires_at: "2099-01-01T00:00:00Z" } };
  }

  async start(): Promise<this> {
    this.#server = createServer(async (request, response) => {
      const body = await buffer(request);
      const send = (status: number, value: unknown) => { response.writeHead(status, { "content-type": "application/json" }); response.end(JSON.stringify(value)); };
      const checked = checkSignature({ header: (name) => request.headers[name] as string | undefined, body, key: signingKey(SECRET), now: this.#now() });
      if ("problem" in checked) return send(401, { jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized" }, id: null });
      const { id, params } = JSON.parse(body.toString()) as { id: number; params: { name: string; arguments: Record<string, any> } };
      const submit = params.name === "submit_order";
      const trouble = submit ? this.troubles.shift() : undefined;
      if (trouble === "before") return void request.socket.destroy();
      if (trouble === "late") { this.arrive = () => { this.#submit(params.arguments); }; return void request.socket.destroy(); }
      if (trouble === "error") return send(500, { jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null });
      const result = this.#replays.get(checked.id) ?? (submit ? this.#submit(params.arguments) : this.#status(String(params.arguments["order_id"])));
      if (!(result as { isError?: boolean }).isError) this.#replays.set(checked.id, result);
      if (submit) this.onOrder();
      if (trouble === "after") return void request.socket.destroy();
      if (trouble === "hang") return;
      send(200, { jsonrpc: "2.0", id, result });
    });
    await new Promise<void>((resolve) => this.#server!.listen(this.#port, "127.0.0.1", resolve));
    this.#port = (this.#server.address() as AddressInfo).port;
    return this;
  }
  /** Its orders stay, as in a database. start() brings it back at the same address. */
  async stop(): Promise<void> {
    this.#server?.closeAllConnections();
    await new Promise((resolve) => (this.#server ? this.#server.close(resolve) : resolve(undefined)));
    this.#server = undefined;
  }

  move(order: string, state: State, note = `now ${state}`): void { Object.assign(this.orders.get(order)!, { state, note, ...(state === "live" ? { release: "1.0.0" } : {}) }); }

  #submit(input: Record<string, any>): unknown {
    this.submissions++;
    const id = String(input["order_id"]);
    const known = this.orders.get(id);
    if (known && known.run_id !== input["run_id"]) { this.retired.push(`${id}~run-${known.run_id}`); this.orders.delete(id); }
    if (!this.orders.has(id)) this.orders.set(id, { run_id: input["run_id"], client_name: input["client_name"], request_text: input["request_text"], state: "queued", note: "Accepted and queued for background processing." });
    return success({ accepted: true, product_id: `prd_${sha256Hex(`${input["run_id"]}\u0000${id}`).slice(0, 20)}`, message: "Order accepted; it is processed in the background." });
  }
  #status(id: string): unknown {
    this.statusCalls++;
    const order = this.orders.get(id);
    return order ? success({ state: order.state, stage: order.state, note: order.note, ...(order.release ? { release: order.release } : {}) }) : { isError: true, content: [{ type: "text", text: `Unknown order_id ${id}.` }] };
  }
}
const success = (output: object) => ({ content: [{ type: "text", text: JSON.stringify(output) }], structuredContent: output });
