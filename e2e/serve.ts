import { preview } from "vite";

/** The build that contains the test hook, made by `npm run build:test`. */
export const TEST_BUILD = "dist-test";

/** Serves a finished build on any free port, so that parallel runs do not get in each other's way. */
export async function serveBuild(outDir: string) {
  const server = await preview({
    logLevel: "error",
    build: { outDir },
    preview: { port: 0 },
  });
  const url = server.resolvedUrls?.local[0];
  if (!url) throw new Error("Vite reported no address for the served build");
  return { url, close: () => server.close() };
}
