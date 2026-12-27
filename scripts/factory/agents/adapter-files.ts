import { parseArgs } from "node:util";

const file = { type: "string" } as const;

/** The files an adapter gets as options, and the relay's address if it uses one; the contract is at `runAgent` in ../agent-run.ts. */
export function readAdapterFiles() {
  const { prompt, result, transcript, outcome, relay } = parseArgs({
    options: {
      prompt: file,
      result: file,
      transcript: file,
      outcome: file,
      relay: { type: "string" },
    },
  }).values;
  if (!prompt || !result || !transcript || !outcome)
    throw new Error(
      "The adapter needs --prompt, --result, --transcript and --outcome.",
    );
  return { prompt, result, transcript, outcome, relay };
}
