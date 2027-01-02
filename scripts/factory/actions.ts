// What a stage learns from GitHub Actions: its environment and the label event.
import { appendFileSync, readFileSync } from "node:fs";

/** Starts a run on GitHub, with the API key. */
export const TRIGGER_LABEL = "factory:implement";

/** Starts a run on the code owner's Mac, with their Google subscription (ADR 0007). */
export const MAC_IMPLEMENT_LABEL = "factory:implement-mac";

/** Starts an Architecture Scan on the code owner's Mac, which also uses the subscription. */
export const SCAN_LABEL = "factory:scan-mac";

/** Marks a ticket that needs something the factory's agents may not do. It wins over the others. */
export const INTERACTIVE_LABEL = "interactive-only";

/** Marks an Architecture Finding, if the factory's App wrote the ticket. */
export const FINDING_LABEL = "architecture-finding";

/** The parts of an `issues` / `labeled` event that the factory uses. */
export type LabelEvent = {
  action: string;
  label: { name: string };
  issue: { number: number; title: string; body: string | null };
  /** The account that applied the label. */
  sender: { login: string; type: string };
};

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`The environment variable ${name} is missing.`);
  return value;
}

export function readLabelEvent(): LabelEvent {
  const file = requireEnv("GITHUB_EVENT_PATH");
  const event: LabelEvent = JSON.parse(readFileSync(file, "utf8"));
  return event;
}

/** Sets an output of this step, for conditions in the workflow. */
export function setOutput(name: string, value: string): void {
  appendFileSync(requireEnv("GITHUB_OUTPUT"), `${name}=${value}\n`);
}

export function actionsRunUrl(): string {
  return `${requireEnv("GITHUB_SERVER_URL")}/${requireEnv("GITHUB_REPOSITORY")}/actions/runs/${requireEnv("GITHUB_RUN_ID")}`;
}
