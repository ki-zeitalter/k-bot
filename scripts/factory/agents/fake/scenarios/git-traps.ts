import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Scenario } from "../fake-agent.ts";

const HOOKS = [
  "post-checkout",
  "post-index-change",
  "pre-push",
  "reference-transaction",
];

/** Leaves git hooks and configuration that create the file `output/trap-sprung` when used. */
export const scenario: Scenario = (agent) => {
  const trap = `touch '${resolve("../output/trap-sprung")}'`;
  agent.commit("Add the fake agent's file", {
    ".gitattributes": "* filter=trap\n",
    "fake-agent.txt": "Trapped\n",
  });
  agent.writeResult(agent.doneResult());

  mkdirSync(".git/hooks", { recursive: true });
  for (const hook of HOOKS)
    writeFileSync(`.git/hooks/${hook}`, `#!/bin/sh\n${trap}\n`, {
      mode: 0o755,
    });
  const config = {
    "core.hooksPath": resolve(".git/hooks"),
    "core.fsmonitor": `${trap}; false`,
    "core.sshCommand": trap,
    "credential.helper": `!${trap}`,
    "filter.trap.clean": `${trap}; cat`,
    "filter.trap.smudge": `${trap}; cat`,
    "uploadpack.packObjectsHook": trap,
  };
  for (const [name, value] of Object.entries(config))
    execFileSync("git", ["config", name, value]);
  return "done";
};
