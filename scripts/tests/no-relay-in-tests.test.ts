// In a run of the factory that generates assets, the agent's shells have ASSET_RELAY_URL, and the agent
// could run any test. Their requests must not reach the relay, where they would cost real money.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { expect, onTestFinished, test } from "vitest";

const VITEST = fileURLToPath(
  new URL("../../node_modules/vitest/vitest.mjs", import.meta.url),
);

test("tests that generate assets never use the relay of the run they take place in", async () => {
  let requests = 0;
  const relay = createServer((_, response) => {
    requests += 1;
    response.writeHead(400).end("{}");
  });
  await new Promise<void>((resolve) => {
    relay.listen(0, "127.0.0.1", resolve);
  });
  onTestFinished(() => void relay.close());
  const address = relay.address();
  const port = typeof address === "object" ? address?.port : undefined;

  const child = spawn(
    process.execPath,
    // One is enough: all tests get their variables in the same way.
    [
      VITEST,
      "run",
      "scripts/tests/asset-generation.test.ts",
      "--testNamePattern=saves the result",
    ],
    {
      env: { ...process.env, ASSET_RELAY_URL: `http://127.0.0.1:${port}` },
      stdio: "ignore",
    },
  );
  const status = await new Promise((resolve) => child.on("close", resolve));

  expect(requests).toBe(0);
  expect(status).toBe(0);
}, 120_000);
