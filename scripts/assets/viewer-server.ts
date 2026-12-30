// Serves the asset viewer (src/viewer/) from the project in the current directory.
import { createServer } from "vite";

const VIEWER = "src/viewer/";

/** On the port of `npm run dev`, or for port 0 on any free one that only this machine reaches. */
export async function serveViewer(port?: number) {
  const server = await createServer({
    logLevel: "error",
    ...(port !== undefined && { server: { host: "127.0.0.1", port } }),
  });
  await server.listen();
  const url = server.resolvedUrls?.local[0];
  if (!url) throw new Error("Vite reported no address for the asset viewer");
  return { url: `${url}${VIEWER}`, close: () => server.close() };
}
