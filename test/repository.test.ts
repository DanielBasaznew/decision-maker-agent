import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

/** Well-known credential formats, long enough not to match a mention of the prefix in a document. */
const SECRET = new RegExp([
  "-----BEGIN [A-Z ]*PRIVATE KEY-----", "sk-[A-Za-z0-9_-]{20,}", "gh[pousr]_[A-Za-z0-9]{30,}", "github_pat_[A-Za-z0-9_]{30,}",
  "AKIA[A-Z0-9]{16}", "AIza[A-Za-z0-9_-]{30,}", "whsec_[A-Za-z0-9+/=]{20,}", "swrelay\\.v1\\.[A-Za-z0-9_.-]{20,}",
].join("|"));

function git(...args: string[]): string[] {
  return execFileSync("git", args, { encoding: "utf8" }).split("\0").filter(Boolean);
}

describe("repository contents", { skip: existsSync(".git") ? false : "not a Git checkout" }, () => {
  it("ignores secrets and generated files", () => {
    for (const path of [
      ".env", ".env.local", "relay.key", "node_modules/x.js", "dist/main.js", "data/runtime/agent.db", "data/runtime/agent.db-wal",
      "data/runtime/memory/prospect/p1.md", "run.log",
    ]) {
      assert.equal(spawnSync("git", ["check-ignore", "-q", "--no-index", path]).status, 0, `${path} should be ignored`);
    }
  });

  it("does not ignore source files or submission evidence", () => {
    for (const path of [
      ".env.example", "src/secrets.ts", "market/prospects/p1.json", "memory/week-1/prospect/p1.md", "traces/run-1/steps.jsonl",
      "evals/cases/EVAL-RULE-01.json", "evals/unit/step-05/verification.txt",
    ]) {
      assert.equal(spawnSync("git", ["check-ignore", "-q", "--no-index", path]).status, 1, `${path} should not be ignored`);
    }
  });

  it("tracks no ignored file", () => {
    assert.deepEqual(git("ls-files", "-z", "--cached", "--ignored", "--exclude-standard"), []);
  });

  it("holds no recognisable credential in tracked or new files", () => {
    assert.match("whsec_" + "a".repeat(32), SECRET);
    assert.doesNotMatch("the whsec_ signing secret", SECRET);
    const files = git("ls-files", "-z", "--cached", "--others", "--exclude-standard").filter((path) => existsSync(path));
    assert.deepEqual(files.filter((path) => SECRET.test(readFileSync(path, "latin1"))), []);
  });
});
