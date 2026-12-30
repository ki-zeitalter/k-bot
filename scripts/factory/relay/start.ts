// Runs a relay in a container of its own, next to that of an agent that uses it (ADRs 0006 and 0008).
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { KILLED, startInSandbox } from "../sandbox.ts";
import { API_HOST } from "./calls.ts";
import { readReport, type RelayReport } from "./report.ts";

/** The container has only this one service, so any port would do. */
const PORT = 8080;

/** The container's firewall tests itself before the relay starts. */
const START_LIMIT_MS = 60_000;

/** `broken` if the relay had ended by itself or left no report. */
export type RelayEnd = RelayReport["state"] | "broken";

export type Relay = {
  /** `<IPv4 address>:<port>`, for the firewall of the agent's container. */
  address: string;
  /** The address as a URL, for the agent. */
  url: string;
  /** Resolves once the relay has ended, for whatever reason. */
  ended: Promise<true>;
  /** Removes the relay and returns its last state. */
  stop: () => Promise<RelayEnd>;
};

/** What differs between the relay for Gemini and the one for assets. */
type RelayProgram = {
  program: URL;
  /** The variables with its key and its limit. */
  settings: string[];
  hosts: string[];
};

/**
 * Starts the relay for Gemini and returns once it accepts calls. It takes the model key and the spend
 * limit from this process's environment. Its report goes to `folder`, which the agent must not see.
 *
 * Call it once per run: a second relay would not know what the first one has spent.
 */
export const startRelay = (folder: string): Promise<Relay> =>
  startRelayProgram(folder, {
    program: new URL("relay.ts", import.meta.url),
    settings: ["FACTORY_MODEL_KEY", "FACTORY_SPEND_LIMIT_USD"],
    hosts: [API_HOST],
  });

/** Starts one of the relays. What `startRelay` says about the folder and a second call applies to both. */
export async function startRelayProgram(
  folder: string,
  { program, settings, hosts }: RelayProgram,
): Promise<Relay> {
  const report = join(folder, "report.json");
  mkdirSync(folder, { recursive: true });
  rmSync(report, { force: true });
  const container = startInSandbox({
    mount: folder,
    cwd: folder,
    env: settings,
    hosts,
    inboundPort: PORT,
    command: [
      "node",
      fileURLToPath(program),
      "--host",
      "0.0.0.0",
      "--port",
      String(PORT),
      "--report",
      report,
    ],
  });
  // An error is reported by whoever waits for the result.
  const ended = container.result.then(
    () => true as const,
    () => true as const,
  );

  const deadline = Date.now() + START_LIMIT_MS;
  while (Date.now() < deadline) {
    const started = readReport(report);
    if (started) {
      const address = `${started.address}:${started.port}`;
      return {
        address,
        url: `http://${address}`,
        ended,
        async stop() {
          container.stop();
          const result = await container.result;
          const worked =
            result.ended === "when stopped" && result.exitCode === KILLED;
          if (!worked) return "broken";
          return readReport(report)?.state ?? "broken";
        },
      };
    }
    if (await Promise.race([ended, sleep(100, false)])) break;
  }
  container.stop();
  await container.result;
  throw new Error("The relay did not start.");
}
