// Ported from Week 2 verified-delivery-harness, src/world/destination.ts @ 4d20e97. Changed here: one function that also checks
// the expiry, and one fixed host instead of a setting.
import { isIP } from "node:net";

/** The only host outside this machine that the operator program may reach. */
export const SIM_HOURS_HOST = "simhours.10academy.org";

/**
 * Why a world must not get its token, or null. The address comes with start_session and is not trusted on its own: during the
 * Week 2 contract check it was no address at all, and a wrong one must never receive a token.
 */
export function worldProblem(address: string, expiresAt: string, now: Date): string | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return "the address is not a URL";
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:") return "the address is not https";
  if (url.username || url.password) return "the address carries credentials";
  if (isIP(host.replace(/^\[|\]$/g, "")) !== 0) return "the address names an IP address instead of Sim Hours";
  if (host !== SIM_HOURS_HOST) return "the address is not on the Sim Hours host";
  if (url.port !== "") return "the address uses another port";
  if (url.hash) return "the address has a fragment";
  if (!url.pathname.startsWith("/api/")) return "the path is not under /api/";
  const expires = Date.parse(expiresAt);
  if (Number.isNaN(expires)) return "the expiry of the token cannot be read";
  return expires <= now.getTime() ? "the token has expired" : null;
}
