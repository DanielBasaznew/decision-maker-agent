// Ported from Week 2 verified-delivery-harness, src/http/auth.ts @ 4d20e97. Changed here: one tolerance, which the contract sets.
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

/**
 * Standard Webhooks (https://www.standardwebhooks.com), which signs every request over https. The signed text is
 * "{webhook-id}.{webhook-timestamp}.{raw body}", and the key is the part after "whsec_", decoded. Nothing is signed over the relay.
 */
export type SignatureProblem = "missing_headers" | "malformed_id" | "malformed_timestamp" | "stale_timestamp" | "malformed_signature" | "invalid_signature";

const PREFIX = "whsec_";
/** The contract: "Reject timestamps more than 5 minutes off". */
const TOLERANCE_SECONDS = 300;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** Refuses anything that is not whsec_ and 24 to 64 bytes. The message never repeats the secret. */
export function signingKey(secret: string): Buffer {
  const encoded = secret.slice(PREFIX.length);
  const key = Buffer.from(encoded, "base64");
  if (!secret.startsWith(PREFIX) || !BASE64.test(encoded) || key.length < 24 || key.length > 64) throw new Error(`the signing secret must be ${PREFIX} and 24 to 64 bytes in base64`);
  return key;
}

function signatureOf(key: Buffer, id: string, timestamp: string, body: Buffer | string): Buffer {
  return createHmac("sha256", key).update(`${id}.${timestamp}.`).update(body).digest();
}

/** The headers of a signed request, for tests and local checks. */
export function signedHeaders(key: Buffer, body: Buffer | string, now: Date, id = `msg_${randomUUID().replaceAll("-", "")}`): Record<string, string> {
  const timestamp = String(Math.floor(now.getTime() / 1000));
  return { "webhook-id": id, "webhook-timestamp": timestamp, "webhook-signature": `v1,${signatureOf(key, id, timestamp, body).toString("base64")}` };
}

export function checkSignature(request: { header: (name: string) => string | undefined; body: Buffer; key: Buffer; now: Date }): { id: string } | { problem: SignatureProblem } {
  const [id, timestamp, signature] = ["webhook-id", "webhook-timestamp", "webhook-signature"].map(request.header);
  if (!id || !timestamp || !signature) return { problem: "missing_headers" };
  if (!/^[\x21-\x7e]{1,256}$/.test(id)) return { problem: "malformed_id" };
  if (!/^\d{1,12}$/.test(timestamp)) return { problem: "malformed_timestamp" };
  if (Math.abs(request.now.getTime() / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return { problem: "stale_timestamp" };
  // "v1,<base64> v1,<base64>": more than one while a secret is being replaced. Other versions are ignored.
  const candidates = signature.slice(0, 8_192).trim().split(/\s+/).flatMap((part) => (part.startsWith("v1,") && BASE64.test(part.slice(3)) ? [Buffer.from(part.slice(3), "base64")] : []));
  if (candidates.length === 0 || candidates.some((bytes) => bytes.length !== 32)) return { problem: "malformed_signature" };
  const expected = signatureOf(request.key, id, timestamp, request.body);
  // Each one is compared, so the time taken does not show which one was right.
  return candidates.map((candidate) => timingSafeEqual(candidate, expected)).includes(true) ? { id } : { problem: "invalid_signature" };
}
