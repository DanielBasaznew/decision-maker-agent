// Pattern from Week 2 verified-delivery-harness, src/store/messages.ts @ 4d20e97: a message is stored before it is acknowledged,
// and its answer is stored before it is sent. Changed here: a message has no processing state, because every call behind it is
// idempotent, so an unanswered one is simply handled again.
import type { Clock } from "../util.ts";
import type { Db } from "./db.ts";

export type TransportName = "relay" | "https";

export interface MessageRow {
  transport: TransportName;
  message_id: string;
  sha256: string;
  tool: string | null;
  sealed_item: string | null;
  answer_json: string | null;
  acked: 0 | 1;
  /** What the transport said about our answer. null: not delivered yet. */
  reply_status: string | null;
  repeats: number;
}

/** What arrived at the endpoint and what we answered. */
export class Inbox {
  #db: Db;
  #wall: Clock;
  constructor(db: Db, wall: Clock) { this.#db = db; this.#wall = wall; }

  get(transport: TransportName, id: string): MessageRow | undefined {
    return this.#db.get<MessageRow>("SELECT * FROM endpoint_messages WHERE transport = ? AND message_id = ?", transport, id);
  }

  /** Stores a new message, or returns the first one with this ID. */
  receive(transport: TransportName, id: string, message: { sha256: string; tool: string | null; seal: () => string }): { row: MessageRow; first: boolean } {
    return this.#db.tx(() => {
      const known = this.get(transport, id);
      if (known) this.#db.run("UPDATE endpoint_messages SET repeats = repeats + 1 WHERE transport = ? AND message_id = ?", transport, id);
      else this.#db.run("INSERT INTO endpoint_messages (transport, message_id, sha256, tool, sealed_item, received_at) VALUES (?, ?, ?, ?, ?, ?)", transport, id, message.sha256, message.tool, message.seal(), this.#now());
      return { row: this.get(transport, id)!, first: !known };
    });
  }

  acked(transport: TransportName, id: string): void {
    this.#db.run("UPDATE endpoint_messages SET acked = 1 WHERE transport = ? AND message_id = ?", transport, id);
  }

  /** Keeps the first answer and drops the message. Returns the answer that counts. */
  answer(transport: TransportName, id: string, answer: string): string {
    return this.#db.tx(() => {
      this.#db.run("UPDATE endpoint_messages SET answer_json = ?, answered_at = ?, sealed_item = NULL WHERE transport = ? AND message_id = ? AND answer_json IS NULL", answer, this.#now(), transport, id);
      return this.get(transport, id)!.answer_json!;
    });
  }

  replied(transport: TransportName, id: string, status: string): void {
    this.#db.run("UPDATE endpoint_messages SET reply_status = ?, replied_at = ? WHERE transport = ? AND message_id = ?", status, this.#now(), transport, id);
  }

  /** Messages without an answer that arrived at its destination, oldest first. */
  unfinished(transport: TransportName): MessageRow[] {
    return this.#db.all<MessageRow>("SELECT * FROM endpoint_messages WHERE transport = ? AND reply_status IS NULL ORDER BY id", transport);
  }

  #now(): string {
    return this.#wall().toISOString();
  }
}
