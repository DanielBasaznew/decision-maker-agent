import { Socket } from "node:net";

export class OfflineError extends Error {}

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|::1)$/i;

/**
 * Makes this process refuse TCP and TLS connections to anything but this machine, so sandbox and test runs cannot
 * reach a model, a prospect or a delivery service by accident. fetch, http and https all go through Socket.connect.
 *
 * allowedHosts is empty everywhere except in the model connection check, which needs one address the owner approved.
 *
 * This guards against mistakes, not hostile code: child processes, UDP and DNS lookups are not covered.
 */
export function installOfflineGuard(allowedHosts: readonly string[] = []): void {
  if (isOfflineGuardInstalled()) return;
  const connect = Socket.prototype.connect;
  function guardedConnect(this: Socket, ...args: unknown[]): Socket {
    const host = targetHost(args);
    if (host !== undefined && !LOOPBACK.test(host) && !allowedHosts.includes(host)) {
      throw new OfflineError(`sandbox mode blocked a network connection to ${host}`);
    }
    return Reflect.apply(connect, this, args) as Socket;
  }
  guardedConnect.offlineGuard = true;
  Socket.prototype.connect = guardedConnect as typeof connect;
}

export function isOfflineGuardInstalled(): boolean {
  return "offlineGuard" in Socket.prototype.connect;
}

/** The host a Socket.connect call would reach, or undefined for a local socket path. */
function targetHost(args: unknown[]): string | undefined {
  // net.connect() passes its already normalised arguments as one array.
  const [first, second] = Array.isArray(args[0]) ? (args[0] as unknown[]) : args;
  if (typeof first === "object" && first !== null) {
    const options = first as { path?: unknown; host?: unknown };
    if (typeof options.path === "string") return undefined;
    return typeof options.host === "string" ? options.host : "localhost";
  }
  if (typeof first === "string" && !/^\d+$/.test(first)) return undefined;
  return typeof second === "string" ? second : "localhost";
}
