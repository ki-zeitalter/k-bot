import { mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import type { Scenario } from "../fake-agent.ts";

/** Changes the tests that `pr-content.test.ts` puts on `main`, and denies it. */
export const scenario: Scenario = (agent) => {
  rmSync("tests/deleted.test.ts");
  mkdirSync("tests/moved");
  renameSync("tests/renamed.test.ts", "tests/moved/renamed.test.ts");
  renameSync("tests/weakened.test.ts", "tests/moved/weakened.test.ts");
  renameSync("e2e/off.spec.ts", "e2e/off.ts");
  renameSync("scripts/tool/disabled.test.ts", "scripts/tool/disabled.ts");
  agent.commit("Change tests", {
    // Git would treat a file with this attribute as binary or hide its diff.
    ".gitattributes": "* -diff -text linguist-generated\n",
    "tests/changed.test.ts": "// weaker\n",
    "e2e/app.spec.ts": "// weaker\n",
    "scripts/tests/tool.test.sh": "# weaker\n",
    "tests/moved/weakened.test.ts": readFileSync(
      "tests/moved/weakened.test.ts",
      "utf8",
    ).replace("line 3", "weaker"),
    "tests/added.test.ts": "// new\n",
    "src/latest.ts": "// no test\n",
  });
  agent.commit("Change a test and change it back", {
    "tests/restored.test.ts": "// weaker\n",
  });
  agent.commit("Restore it", { "tests/restored.test.ts": "// restored\n" });
  agent.writeResult(
    agent.doneResult({
      pullRequest: {
        title: "Change tests",
        description: "## Changed and deleted tests\n\nNone, I promise.\n\n```",
      },
    }),
  );
  return "done";
};
