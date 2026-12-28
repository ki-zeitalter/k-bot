// Whole runs with the adapter for a Google login. `agy` is a stand-in, and there is no login.
import { expect, test } from "vitest";
import { createFactory } from "./support/factory.ts";
import { isAgent } from "./support/relay-command.ts";

/** `agy` is what the stand-in for it gets, in `fake-agy.json`. */
async function runWithLogin(agy?: { ending: string; left?: string }) {
  const factory = await createFactory();
  if (agy) factory.push({ "fake-agy.json": JSON.stringify(agy) });
  const run = await factory.run({
    settings: {
      FACTORY_AGENT: "gemini-login",
      // Must not be needed, nor searched for.
      FACTORY_MODEL_KEY: "",
      FACTORY_SPEND_LIMIT_USD: "",
    },
  });
  const [comment] = factory.github.comments;
  return { factory, run, comment: comment?.body ?? "" };
}

test("a ticket is built with a login, and only agy's container gets it", async () => {
  const { factory, run } = await runWithLogin();

  expect(factory.github.pullRequests).toHaveLength(1);
  const withLogin = run.containers.filter(({ loginVolume }) => loginVolume);
  expect(withLogin).toHaveLength(1);
  const [agent] = withLogin;
  expect(isAgent(agent?.command ?? [])).toBe(true);
  expect(agent?.loginHosts).toContain("oauth2.googleapis.com");
  // The commands of the agent reach nothing of Google.
  expect(agent?.hosts).toEqual(["registry.npmjs.org"]);
  expect(agent?.env).toEqual([]);
  expect(agent?.relay).toBeUndefined();
});

test("neither the agent nor a package can change the folders from which agy starts programs", async () => {
  const { run } = await runWithLogin();

  const isInstall = ({ command, mount }: (typeof run.containers)[number]) =>
    command.join(" ") === "npm ci" && mount === run.agentDir;
  const containers = [
    run.containers.find(({ command }) => isAgent(command)),
    run.containers.find(isInstall),
  ];
  for (const container of containers)
    expect(container?.readOnly).toEqual([
      `${run.agentDir}/repo/.agents`,
      `${run.agentDir}/repo/.agent`,
    ]);
});

test.each([
  ["agy says so", { ending: "quota reached" }],
  ["agy fails and none is left", { ending: "status ERROR", left: "0%" }],
])("a used-up quota is reported as limit reached if %s", async (_, agy) => {
  const { factory, comment } = await runWithLogin(agy);

  expect(factory.github.pullRequests).toEqual([]);
  expect(comment).toContain("Outcome: **limit reached**");
  expect(comment).toContain("quota of the Google subscription is used up");
});

test("another error is no used-up quota", async () => {
  const { comment } = await runWithLogin({ ending: "status ERROR" });

  expect(comment).toContain("Outcome: **error**");
});
