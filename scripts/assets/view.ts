// Starts the asset viewer, a page for judging assets before they are merged:
// npm run assets:view [-- --port=<port>]
import { parseArgs } from "node:util";
import { parseNumber, runCommand } from "./command.ts";
import { serveViewer } from "./viewer-server.ts";

await runCommand("npm run assets:view [-- --port=<port>]", async () => {
  const { values } = parseArgs({ options: { port: { type: "string" } } });
  const port =
    values.port === undefined ? undefined : parseNumber("port", values.port);
  const { url } = await serveViewer(port);
  console.log(`Asset viewer: ${url}\nStop it with Ctrl+C.`);
});
