// SecretBox is ported from Week 2 verified-delivery-harness, src/secrets.ts @ 4d20e97. Changed here: another key label, and
// localKey(), which makes the key on this machine instead of reading it from the environment.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** AES-256-GCM for a token that has to be stored. It protects copies of the database, not a machine that somebody can read. */
export class SecretBox {
  #key: Buffer;

  constructor(material: string) {
    if (material.length === 0) throw new Error("SecretBox needs key material");
    this.#key = Buffer.from(hkdfSync("sha256", material, "decision-maker-agent/state/v1", "session-secrets", 32));
  }

  seal(plaintext: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.#key, iv);
    const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
  }

  open(sealed: string): string {
    const [version, iv, tag, body] = sealed.split(".");
    if (version !== "v1" || !iv || !tag || body === undefined) throw new Error("this is not a sealed value");
    const decipher = createDecipheriv("aes-256-gcm", this.#key, Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
  }
}

/** A random key that only this user can read, made on first use. Two processes that start together get the same one. */
export function localKey(dir: string, name: "state" | "owner"): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, `${name}.key`);
  try {
    const draft = `${path}.${randomBytes(6).toString("hex")}`;
    writeFileSync(draft, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
    try {
      // A link fails when the file exists, so a key is never replaced and never read half-written.
      linkSync(draft, path);
    } finally {
      unlinkSync(draft);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const key = readFileSync(path, "utf8").trim();
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Error(`${path} does not hold a key`);
  return key;
}
