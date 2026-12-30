// Serves the asset viewer (src/viewer/) from the project in the current directory.
import { createServer } from "vite";

const VIEWER = "src/viewer/";

/**
 * Without a port, on that of `npm run dev`. Port 0 means any free one, for tests and pictures, which
 * nothing outside this machine needs to reach.
 */
export async function serveViewer(port?: number) {
  const server = await createServer({
    logLevel: "error",
    ...(port !== undefined && {
      server: { port, ...(port === 0 && { host: "127.0.0.1" }) },
    }),
  });
  await server.listen();
  const url = server.resolvedUrls?.local[0];
  if (!url) throw new Error("Vite reported no address for the asset viewer");
  return { url: `${url}${VIEWER}`, close: () => server.close() };
}
