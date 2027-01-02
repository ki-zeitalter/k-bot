// What the service on the code owner's Mac is doing, for the dashboard.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { MAC_HOME } from "./mac-lock.ts";
import { replaceFile } from "./replace-file.ts";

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
    /** Missing if the ticket does not wait for another try. */
    retryAt?: string;
  };
};

export function writeStatus(status: ServiceStatus): void {
  replaceFile(FILE, JSON.stringify(status));
}

export function readStatus(): ServiceStatus {
  if (!existsSync(FILE)) return { waiting: [] };
  const status: ServiceStatus = JSON.parse(readFileSync(FILE, "utf8"));
  return status;
}
