import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { onTestFinished } from "vitest";
import { KEY, startFal } from "../../../tests/fal-stand-in.ts";
import { readReport } from "../../relay/report.ts";

/** A stand-in for fal.ai that ends with the test. */
export async function startFalForTest() {
  const fal = await startFal();
  onTestFinished(fal.close);
  return fal;
}

/** Starts the relay as the program that it is. */
export async function startAssetRelay(
  falUrl: string,
  { limit = "9.99", cwd = tmpdir(), key = KEY } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "asset-relay-"));
  const reportFile = join(dir, "report.json");
  const relay = spawn(
    process.execPath,
    [
      fileURLToPath(
        new URL("../../asset-relay/asset-relay.ts", import.meta.url),
      ),
      "--port",
      "0",
      "--report",
      reportFile,
    ],
    {
      cwd,
      env: {
        FACTORY_FAL_KEY: `${key}\n`,
        FACTORY_ASSET_LIMIT_USD: limit,
        FAL_QUEUE_URL: falUrl,
        FAL_API_URL: `${falUrl}/v1`,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  for (const stream of [relay.stdout, relay.stderr])
    stream.setEncoding("utf8").on("data", (part: string) => (output += part));
  const ended = once(relay, "exit");
  onTestFinished(async () => {
    relay.kill();
    await ended;
    rmSync(dir, { recursive: true, force: true });
  });

  while (!existsSync(reportFile) || !readReport(reportFile)) {
    if (relay.exitCode !== null) throw new Error(`No relay: ${output}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const report = readReport(reportFile);
  const url = `http://${report?.address}:${report?.port}`;

  return {
    url,
    state: () => readReport(reportFile)?.state,
    /** Everything that the relay wrote to its log and its report. */
    output: () => output + readFileSync(reportFile, "utf8"),
    /** Without a body, the request is a GET. */
    send: (path: string, body?: unknown) =>
      fetch(
        url + path,
        body === undefined
          ? {}
          : {
              method: "POST",
              body: typeof body === "string" ? body : JSON.stringify(body),
            },
      ),
  };
}
