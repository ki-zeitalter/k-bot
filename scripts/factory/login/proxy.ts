// The only way out of the container in which `agy` works with a Google login (ADR 0007). It passes on
// TLS connections to the hosts it is started with, and nothing else. The container has two: one for
// `agy`, and one for the commands of the agent, which must not reach Google.
//
//     node scripts/factory/login/proxy.ts --port <port> --host <name>... [--allow-encrypted-hello]
//         [--upstream <address>:<port>]
//
// - It listens only on this machine, and says so on its output once it accepts connections.
// - Clients use it as an HTTP proxy, with CONNECT. The name they ask for has to be allowed, and the
//   same name has to be in the TLS connection: hosts share their addresses with other services, and
//   that name decides which of them answers.
// - It cannot look into the connections, so it does not notice what is sent to an allowed host.
// - A hello can have an encrypted part with a second name, which then counts for the server. That is
//   refused, because it could be the name of anybody at the same provider. `agy` sends such a part to
//   Google, so its proxy needs `--allow-encrypted-hello`. The connection still goes to an address of the
//   allowed host, but another service of Google could answer there.
// - `--upstream` is for a stand-in for all hosts.
import { once } from "node:events";
import { createServer } from "node:http";
import { connect, type Socket } from "node:net";
import { parseArgs } from "node:util";
import { readHello } from "./hello.ts";

const { values: options } = parseArgs({
  options: {
    port: { type: "string" },
    host: { type: "string", multiple: true, default: [] },
    "allow-encrypted-hello": { type: "boolean", default: false },
    upstream: { type: "string" },
  },
});
if (!options.port || options.host.length === 0)
  throw new Error("The proxy needs --port and at least one --host.");
const allowed = new Set(options.host);
const [upstreamHost, upstreamPort] = options.upstream?.split(":") ?? [];

/** How long a client may take to send its hello. */
const HELLO_LIMIT_MS = 10_000;

/** The client chose the text, so it could be anything. */
const printable = (text: string) =>
  text.replaceAll(/[^\w.:-]/g, "?").slice(0, 100);

function refuse(client: Socket, reason: string, answer = ""): void {
  console.log(`Refused: ${reason}`);
  client.end(answer);
  // It might go on sending.
  client.destroySoon();
}

/** Waits for the client's first message and checks the name in it. Returns what was sent so far. */
function checkHello(client: Socket, host: string, start: Buffer): void {
  let data = start;
  const timer = setTimeout(
    () => refuse(client, `no hello for ${host}`),
    HELLO_LIMIT_MS,
  );
  client.on("close", () => clearTimeout(timer));
  const check = () => {
    const hello = readHello(data);
    if (hello === "incomplete") return;
    client.off("data", add);
    client.pause();
    clearTimeout(timer);
    if ("refused" in hello)
      refuse(client, `no readable hello for ${host} (${hello.refused})`);
    else if (hello.encrypted && !options["allow-encrypted-hello"])
      refuse(client, `no readable hello for ${host} (encrypted hello)`);
    else if (hello.serverName !== host)
      refuse(client, `${printable(hello.serverName)} behind the name ${host}`);
    else passOn(client, host, data);
  };
  const add = (part: Buffer) => {
    data = Buffer.concat([data, part]);
    check();
  };
  client.on("data", add);
  check();
}

function passOn(client: Socket, host: string, start: Buffer): void {
  const server = connect({
    host: upstreamHost ?? host,
    port: Number(upstreamPort ?? 443),
    family: 4,
  });
  server.on("error", () => client.destroy());
  server.on("close", () => client.destroy());
  client.on("close", () => server.destroy());
  server.write(start);
  server.pipe(client);
  client.pipe(server);
}

const FORBIDDEN = "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n";

const server = createServer((_request, response) => {
  console.log("Refused: a request without CONNECT");
  response.writeHead(403).end();
});
server.on("connect", (request, client: Socket, start) => {
  client.on("error", () => client.destroy());
  const target = request.url ?? "";
  const host = /^(.+):443$/.exec(target)?.[1]?.toLowerCase();
  if (host === undefined || !allowed.has(host)) {
    refuse(client, printable(target), FORBIDDEN);
    return;
  }
  client.write("HTTP/1.1 200 Connection established\r\n\r\n");
  checkHello(client, host, start);
});
server.listen(Number(options.port), "127.0.0.1");
await once(server, "listening");
// As the first process of a container, Node would ignore the signal.
process.on("SIGTERM", () => process.exit());
const address = server.address();
console.log(
  `The proxy accepts connections on port ${typeof address === "object" ? address?.port : address}.`,
);
