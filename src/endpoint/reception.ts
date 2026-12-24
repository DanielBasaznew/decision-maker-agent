import type { Logger } from "../log.ts";
import type { SecretBox } from "../secrets.ts";
import type { Store } from "../store/store.ts";
import type { MessageRow, TransportName } from "../store/inbox.ts";
import { fingerprint } from "../util.ts";
import { CallRefusedError } from "./contract.ts";
import type { CallInfo, Endpoint } from "./endpoint.ts";

/** What goes back over a transport. */
export type Reply = { output: Record<string, unknown> } | { error: { code: string; message: string } };
export interface Call extends CallInfo { tool: string; args: Record<string, unknown> }

/** The same message arriving twice is answered once. The stored item can be handled again after a restart. */
export class Reception {
  #store: Store;
  #endpoint: Endpoint;
  #box: SecretBox;
  #log: Logger;
  #running = new Map<string, Promise<Reply>>();

  constructor(parts: { store: Store; endpoint: Endpoint; box: SecretBox; log: Logger }) {
    this.#store = parts.store;
    this.#endpoint = parts.endpoint;
    this.#box = parts.box;
    this.#log = parts.log;
  }

  /** Stores the message. After this returns it can be acknowledged. */
  receive(transport: TransportName, id: string, item: unknown, tool: string | null): MessageRow {
    const sha256 = fingerprint(item);
    const { row } = this.#store.inbox.receive(transport, id, { sha256, tool, seal: () => this.#box.seal(JSON.stringify(item)) });
    if (row.sha256 !== sha256) this.#log.warn("message repeated with other content; the first one counts", { transport, message: id });
    return row;
  }

  /** The item as it arrived. undefined once it is answered. */
  item(row: MessageRow): unknown {
    return row.sealed_item === null ? undefined : JSON.parse(this.#box.open(row.sealed_item));
  }

  /** The answer to a stored message. Two copies of a message that arrive together share one call. */
  answer(transport: TransportName, id: string, call: Call | null): Promise<Reply> {
    const key = `${transport}/${id}`;
    const running = this.#running.get(key);
    if (running) return running;
    const answer = this.#answer(transport, id, call).finally(() => this.#running.delete(key));
    this.#running.set(key, answer);
    return answer;
  }

  /** An error of ours is not stored, so the same message can still succeed later. */
  async #answer(transport: TransportName, id: string, call: Call | null): Promise<Reply> {
    const { inbox } = this.#store;
    const known = inbox.get(transport, id)?.answer_json;
    if (known) return JSON.parse(known) as Reply;
    let reply: Reply;
    try {
      if (!call) throw new CallRefusedError("invalid_arguments", "this is not a call that this operator knows");
      reply = { output: await this.#endpoint.call(call.tool, call.args, call) };
    } catch (error) {
      if (!(error instanceof CallRefusedError)) throw error;
      this.#log.warn("call refused", { transport, message: id, tool: call?.tool, error });
      reply = { error: { code: error.code, message: error.message } };
    }
    return JSON.parse(inbox.answer(transport, id, JSON.stringify(reply))) as Reply;
  }
}
