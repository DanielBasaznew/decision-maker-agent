import type { RunnableConfig } from "@langchain/core/runnables";
import {
  BaseCheckpointSaver, compareWritesSortKeys, copyCheckpoint, WRITES_IDX_MAP, writesSortKey,
  type Checkpoint, type CheckpointListOptions, type CheckpointMetadata, type CheckpointTuple, type PendingWrite,
} from "@langchain/langgraph-checkpoint";
import { checkpointHash, writeHash, type CheckpointRow, type WriteRow } from "../store/agent-runs.ts";
import type { Db } from "../store/db.ts";

/**
 * LangGraph's checkpoints in our own database, for one run. The thread ID is the run ID.
 *
 * LangGraph's SQLite saver is not used: it needs a native module and a connection of its own, and would accept a write from a
 * worker that has lost its job. Here every write goes through `fenced`, which refuses such a worker in the same transaction.
 */
export class LeasedSaver extends BaseCheckpointSaver {
  #db: Db;
  #runId: string;
  #fenced: (write: () => void) => void;

  constructor(db: Db, runId: string, fenced: (write: () => void) => void) {
    super();
    this.#db = db;
    this.#runId = runId;
    this.#fenced = fenced;
  }

  async getTuple(config: RunnableConfig): Promise<CheckpointTuple | undefined> {
    const { ns, id } = this.#place(config);
    const row = this.#db.get<CheckpointRow>("SELECT * FROM graph_checkpoints WHERE run_id = ? AND ns = ? AND (?3 IS NULL OR checkpoint_id = ?3) ORDER BY checkpoint_id DESC LIMIT 1", this.#runId, ns, id);
    return row && this.#read(row);
  }

  async *list(config: RunnableConfig, options: CheckpointListOptions = {}): AsyncGenerator<CheckpointTuple> {
    const { ns } = this.#place(config);
    const before = (options.before?.configurable?.["checkpoint_id"] as string | undefined) ?? null;
    const rows = this.#db.all<CheckpointRow>("SELECT * FROM graph_checkpoints WHERE run_id = ?1 AND ns = ?2 AND (?3 IS NULL OR checkpoint_id < ?3) ORDER BY checkpoint_id DESC LIMIT ?4", this.#runId, ns, before, options.limit ?? -1);
    for (const row of rows) yield this.#read(row);
  }

  async put(config: RunnableConfig, checkpoint: Checkpoint, metadata: CheckpointMetadata): Promise<RunnableConfig> {
    const { ns, id: parent } = this.#place(config);
    const [[type, content], [, about]] = await Promise.all([this.serde.dumpsTyped(copyCheckpoint(checkpoint)), this.serde.dumpsTyped(metadata)]);
    const row = { run_id: this.#runId, ns, checkpoint_id: checkpoint.id, parent_id: parent, type, checkpoint: content, metadata: about };
    this.#fenced(() => this.#db.run("INSERT OR REPLACE INTO graph_checkpoints (run_id, ns, checkpoint_id, parent_id, type, checkpoint, metadata, sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      row.run_id, ns, row.checkpoint_id, parent, type, content, about, checkpointHash(row)));
    return this.#at(ns, checkpoint.id);
  }

  async putWrites(config: RunnableConfig, writes: PendingWrite[], taskId: string, taskPath = ""): Promise<void> {
    const { ns, id } = this.#place(config);
    const rows = await Promise.all(writes.map(async ([channel, value], index) => {
      const [type, content] = await this.serde.dumpsTyped(value);
      return { run_id: this.#runId, ns, checkpoint_id: id!, task_id: taskId, idx: WRITES_IDX_MAP[channel] ?? index, task_path: taskPath, channel, type, value: content };
    }));
    // Same rule as LangGraph's own savers: errors and interrupts replace each other, a finished task's writes stay.
    const conflict = writes.every(([channel]) => channel in WRITES_IDX_MAP) ? "REPLACE" : "IGNORE";
    this.#fenced(() => {
      for (const row of rows) {
        this.#db.run(`INSERT OR ${conflict} INTO graph_writes (run_id, ns, checkpoint_id, task_id, idx, task_path, channel, type, value, sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          row.run_id, ns, row.checkpoint_id, taskId, row.idx, taskPath, row.channel, row.type, row.value, writeHash(row));
      }
    });
  }

  /** AgentRuns deletes the state, in the transaction that ends the run. */
  async deleteThread(): Promise<void> {
    throw new Error("graph state is deleted by AgentRuns, together with the end of the run");
  }

  async #read(row: CheckpointRow): Promise<CheckpointTuple> {
    const writes = this.#db.all<WriteRow>("SELECT * FROM graph_writes WHERE run_id = ? AND ns = ? AND checkpoint_id = ?", row.run_id, row.ns, row.checkpoint_id)
      .sort((a, b) => compareWritesSortKeys(writesSortKey(a.task_path, a.task_id, a.idx), writesSortKey(b.task_path, b.task_id, b.idx)));
    return {
      config: this.#at(row.ns, row.checkpoint_id),
      checkpoint: await this.serde.loadsTyped(row.type, row.checkpoint) as Checkpoint,
      metadata: await this.serde.loadsTyped(row.type, row.metadata) as CheckpointMetadata,
      ...(row.parent_id ? { parentConfig: this.#at(row.ns, row.parent_id) } : {}),
      pendingWrites: await Promise.all(writes.map(async (write): Promise<[string, string, unknown]> => [write.task_id, write.channel, await this.serde.loadsTyped(write.type, write.value)])),
    };
  }

  #at(ns: string, id: string): RunnableConfig {
    return { configurable: { thread_id: this.#runId, checkpoint_ns: ns, checkpoint_id: id } };
  }

  #place({ configurable = {} }: RunnableConfig): { ns: string; id: string | null } {
    // A graph started with another thread ID would read or write the state of another run.
    if (configurable["thread_id"] !== this.#runId) throw new Error(`this saver belongs to ${this.#runId}, not to ${String(configurable["thread_id"])}`);
    return { ns: (configurable["checkpoint_ns"] as string | undefined) ?? "", id: (configurable["checkpoint_id"] as string | undefined) ?? null };
  }
}
