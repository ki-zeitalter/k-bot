import type { Scenario } from "../fake-agent.ts";

/** Uses names that would break out of inline code, lists that never end and a huge description. */
export const scenario: Scenario = (agent) => {
  const dependencies: [string, string][] = [
    ["__proto__", "1.0.0"],
    ["tick`\n\n## Forged\n\n<!-- ``\u202E", "1.0.0"],
  ];
  for (let i = 0; i < 5000; i++)
    dependencies.push([`package-${i}-${"x".repeat(300)}`, "1.0.0"]);
  agent.commit("Add hostile names", {
    "package.json": `{"dependencies": {${dependencies
      .map(([name, version]) => `${JSON.stringify(name)}: "${version}"`)
      .join(",")}}}`,
    "tests/new\n## Forged\n`.test.ts": "// new\n",
    "tests/odd\n## Forged\n`.test.ts": "// weaker\n",
  });
  agent.writeResult(
    agent.doneResult({
      pullRequest: {
        title: "\u0001",
        description: `Start of the description. ${"\u{1F600}".repeat(70_000)}`,
      },
    }),
  );
  return "done";
};
