// What the agent stage does only for an Architecture Scan: the prompt and the result file. What the agent
// changed or committed in its repo is ignored, so there is nothing to collect or to check.
import { runFiles, type ScanRun } from "../run-files.ts";
import type { AgentPart } from "../run-kind.ts";
import { parseScanResult, scanResultSchema } from "./result.ts";

export const architectureScan: AgentPart<ScanRun> = {
  prompt: new URL("prompt.md", import.meta.url),
  promptValues({ startCommit }) {
    const { findings, openTickets } = runFiles();
    return { startCommit, findings, openTickets };
  },
  resultSchema: scanResultSchema,
  beforeAgent: () => {},
  afterAgent(_run, { work }) {
    if (work.outcome !== "finished") return Promise.resolve(work);
    try {
      const result = parseScanResult(work.resultFile);
      return Promise.resolve({ outcome: "scanned", result });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return Promise.resolve({ outcome: "error", reason });
    }
  },
};
