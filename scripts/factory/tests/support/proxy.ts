import { spawn } from "node:child_process";
import { once } from "node:events";
import { connect, createServer, type AddressInfo, type Socket } from "node:net";
import { connect as connectTls } from "node:tls";
import { fileURLToPath } from "node:url";
import { onTestFinished } from "vitest";

/** Reads from a socket until the text has arrived or the other side has closed it. */
async function readUntil(socket: Socket, text: string): Promise<string> {
  let received = "";
  while (!received.includes(text)) {
    const part = await Promise.race([
      once(socket, "data").then(([data]) => String(data)),
      once(socket, "close").then(() => undefined),
    ]);
    if (part === undefined) return received;
    received += part;
  }
  return received;
}

async function listen(onConnection: (socket: Socket) => void) {
  const server = createServer(onConnection);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => void server.close());
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a TCP server has this address
  return (server.address() as AddressInfo).port;
}

/** What a real TLS client sends first when it wants to reach `serverName`. */
export async function clientHello(serverName?: string): Promise<Buffer> {
  const { promise, resolve } = Promise.withResolvers<Buffer>();
  const port = await listen((socket) => {
    socket.once("data", (data) => {
      resolve(Buffer.from(data));
      socket.destroy();
    });
    socket.on("error", () => {});
  });
  const client = connectTls({
    port,
    host: "127.0.0.1",
    ...(serverName !== undefined && { servername: serverName }),
  });
  client.on("error", () => {});
  return promise;
}

/** Starts the proxy as the program that it is, with a stand-in for all hosts on the internet. */
export async function startProxy(hosts: string[], ...options: string[]) {
  /** What arrived at the stand-in, one entry for each connection. */
  const arrived: Buffer[] = [];
  const upstream = await listen((socket) => {
    const index = arrived.push(Buffer.alloc(0)) - 1;
    socket.on("error", () => {});
    socket.on("data", (data) => {
      const before = arrived[index] ?? Buffer.alloc(0);
      arrived[index] = Buffer.concat([before, Buffer.from(data)]);
      socket.write("answer");
    });
  });
  const proxy = spawn(
    process.execPath,
    [
      fileURLToPath(new URL("../../login/proxy.ts", import.meta.url)),
      "--port",
      "0",
      "--upstream",
      `127.0.0.1:${upstream}`,
      ...hosts.flatMap((host) => ["--host", host]),
      ...options,
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  for (const stream of [proxy.stdout, proxy.stderr])
    stream.setEncoding("utf8").on("data", (part: string) => (output += part));
  const ended = once(proxy, "exit");
  onTestFinished(async () => {
    proxy.kill();
    await ended;
  });
  let port: string | undefined;
  while (!(port = /on port (\d+)/.exec(output)?.[1])) {
    if (proxy.exitCode !== null) throw new Error(`No proxy: ${output}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  /** Sends text to the proxy as it is. */
  function open(): Socket {
    const socket = connect(Number(port), "127.0.0.1");
    socket.on("error", () => {});
    onTestFinished(() => void socket.destroy());
    return socket;
  }
  return {
    arrived,
    output: () => output,
    /** The first line of the proxy's answer to a request. */
    async request(text: string): Promise<string> {
      const socket = open();
      socket.write(text);
      return (await readUntil(socket, "\r\n\r\n")).split("\r\n")[0] ?? "";
    },
    /** Asks for a connection to `target`, sends the parts and returns what comes back. */
    async tunnel(target: string, parts: Buffer[]): Promise<string> {
      const socket = open();
      socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
      const answer = await readUntil(socket, "\r\n\r\n");
      if (!answer.startsWith("HTTP/1.1 200")) return answer;
      const reply = readUntil(socket, "answer");
      for (const part of parts) {
        socket.write(part);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return reply;
    },
  };
}
