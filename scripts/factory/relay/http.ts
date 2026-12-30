// What the factory's relays have in common as servers.
import { once } from "node:events";
import type { IncomingMessage, Server } from "node:http";
import { networkInterfaces } from "node:os";

export async function readAll(stream: IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const part of stream) parts.push(part);
  return Buffer.concat(parts);
}

/** The address at which others reach a server that listens on `host`. */
function reachableAddress(host: string): string {
  if (host !== "0.0.0.0") return host;
  const own = Object.values(networkInterfaces())
    .flat()
    .find((one) => one?.family === "IPv4" && !one.internal);
  if (!own) throw new Error("The relay has no address that others can reach.");
  return own.address;
}

/** Returns where others reach the server, once it listens. */
export async function listen(
  server: Server,
  { host, port }: { host: string; port?: string | undefined },
): Promise<{ address: string; port: number }> {
  server.listen(Number(port), host);
  await once(server, "listening");
  const bound = server.address();
  return {
    address: reachableAddress(host),
    port: typeof bound === "object" && bound ? bound.port : 0,
  };
}
