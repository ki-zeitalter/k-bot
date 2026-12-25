import type { Scenario } from "../fake-agent.ts";

const source = (name: string, version: string) => ({
  version,
  resolved: `https://registry.npmjs.org/${name}/-/${name.split("/").at(-1)}-${version}.tgz`,
  integrity: `sha512-${name}-${version}`,
});

/** Changes the packages that `pr-content.test.ts` puts on `main`, and denies it. */
export const scenario: Scenario = (agent) => {
  agent.commit("Change packages", {
    "package.json": JSON.stringify({
      dependencies: { kept: "1.0.0", updated: "2.0.0", added: "3.0.0" },
      devDependencies: {
        "@types/repacked": "1.0.0",
        "@scope/tool": "^4.0.0",
        promoted: "1.0.0",
      },
    }),
    "package-lock.json": JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "": {},
        "node_modules/kept": source("kept", "1.0.0"),
        "node_modules/updated": source("updated", "2.0.0"),
        "node_modules/added": source("added", "3.0.0"),
        "node_modules/@types/repacked": {
          ...source("@types/repacked", "1.0.0"),
          integrity: "sha512-other",
        },
        "node_modules/@scope/tool": source("@scope/tool", "4.5.6"),
        "node_modules/promoted": source("promoted", "1.0.0"),
        "node_modules/helper": source("helper", "1.0.1"),
        "node_modules/new-one": source("new-one", "1.0.0"),
        "node_modules/added/node_modules/new-one": source("new-one", "2.0.0"),
        "node_modules/@scope/new-two": source("@scope/new-two", "1.0.0"),
      },
    }),
  });
  agent.writeResult(
    agent.doneResult({
      notes: ["No packages were added or updated."],
      pullRequest: {
        title: "Change packages",
        description: "## Packages\n\nNone, I promise.",
      },
    }),
  );
  return "done";
};
