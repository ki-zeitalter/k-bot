// What the stand-ins for real agents have in common: they do what the run prompt asks for.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import type { ScanResult } from "../../architecture-scan/result.ts";
import type { Result } from "../../result.ts";

/** Finds the files that the run prompt names, and stops if one is missing. */
export function readRunPrompt(prompt: string) {
  const find = (pattern: RegExp): string => {
    const found = pattern.exec(prompt)?.[1];
    if (!found) throw new Error(`The prompt has nothing like ${pattern}`);
    return found;
  };
  readFileSync(find(/`(\/\S+\/ticket\.md)`/));
  readFileSync(find(/`(\/\S+\/result-schema\.json)`/));
  const resultFile = find(/`(\/\S+\/result\.json)`/);
  const checkResult = find(/^ *(node \S+\/check-result\.ts \S+( scan)?)$/m);
  return {
    startCommit: find(/`([0-9a-f]{40})`/),
    minutes: find(/(\d+) minutes/),
    /** Whether the prompt asks for an Architecture Scan. */
    isScan: prompt.includes("improve-codebase-architecture/SKILL.md"),
    writeUnchecked: (content: string) => writeFileSync(resultFile, content),
    /** Writes the result file and checks it as the prompt says. */
    writeResult(result: Result | ScanResult) {
      writeFileSync(resultFile, JSON.stringify(result));
      execFileSync("sh", ["-c", checkResult], { stdio: ["ignore", 2, 2] });
    },
  };
}

export function commitFile(path: string, content: string): void {
  writeFileSync(path, content);
  execFileSync("git", ["add", path]);
  execFileSync("git", ["commit", "--quiet", "--message", "Add a file"]);
}

const COMMON = {
  summary: "Added a file.",
  seams: { agreed: [], added: [] },
  assumptions: [],
  openFindings: [],
  reviewedBySubAgents: true,
  notes: [],
};

export const doneResult = (agent: string): Result => ({
  ...COMMON,
  outcome: "done",
  pullRequest: { title: "Add a file", description: `Written by ${agent}.` },
});

export const gaveUpResult = (reason: string): Result => ({
  ...COMMON,
  outcome: "gave up",
  reason,
  completed: ["A file"],
  missing: ["The rest"],
  suggestedSplit: ["One ticket for each half"],
});
