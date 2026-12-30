// What the service on the code owner's Mac is doing, for the dashboard.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MAC_HOME } from "./mac-lock.ts";

/** Has the output of each run that a label started, also of those that could not start. */
export const LOGS = join(MAC_HOME, "logs");

const FILE = join(MAC_HOME, "status.json");

export type ServiceStatus = {
  /** When it last got an answer from GitHub. */
  checkedAt?: string;
  /** Tickets with the label, without the one that is being built. */
  waiting: { number: number; title: string }[];
  building?: number;
  /** Why it cannot build at the moment. */
  problem?: {
    text: string;
    /** File in `LOGS`. */
    log?: string;
    retryAt: string;
  };
};

export function writeStatus(status: ServiceStatus): void {
  // In one step, because the dashboard may be reading it.
  writeFileSync(`${FILE}-new`, JSON.stringify(status));
  renameSync(`${FILE}-new`, FILE);
}

export function readStatus(): ServiceStatus {
  if (!existsSync(FILE)) return { waiting: [] };
  const status: ServiceStatus = JSON.parse(readFileSync(FILE, "utf8"));
  return status;
}
