// Whole runs on GitHub that may generate assets, or must not. Both relays and the script for assets are
// the real ones; fal.ai, the Gemini API, GitHub, `agy` and the containers are stand-ins.
import { expect, test } from "vitest";
import { KEY } from "../../tests/fal-stand-in.ts";
import {
  DUMMY_MODEL_KEY,
  DUMMY_SPEND_LIMIT,
} from "../agents/fake/fake-agent.ts";
import { startFalForTest } from "./support/asset-relay.ts";
import {
  expectNoAmounts,
  filesForAssets,
  generateCrate,
  LIMIT,
  LIMIT_FOR_ONE,
  LINE,
  MAKE_CRATE,
  TRY_DOOR,
  type AgyWork,
} from "./support/asset-tickets.ts";
import { createFactory, type RunOptions } from "./support/factory.ts";
import { isAgent, isAssetRelay, isRelay } from "./support/relay-command.ts";
import { answerJson, modelAnswer, startApi } from "./support/relay.ts";

type Options = AgyWork & {
  body?: string;
  limit?: string;
  assetSecrets?: RunOptions["assetSecrets"];
  settings?: Record<string, string>;
};

/** Builds a ticket on GitHub with Gemini. */
async function build({
  body = LINE,
  limit = LIMIT,
  assetSecrets = { FACTORY_FAL_KEY: KEY, FACTORY_ASSET_LIMIT_USD: limit },
  settings,
  ...work
}: Options = {}) {
  const fal = await startFalForTest();
  const api = await startApi(
    answerJson(modelAnswer("Hi", { promptTokenCount: 10 })),
  );
  const factory = await createFactory();
  factory.push(filesForAssets(work));
  const run = await factory.run({
    ticket: { body: `The station needs a crate.\n\n${body}` },
    assetSecrets,
    settings: {
      FACTORY_AGENT: "gemini",
      FACTORY_MODEL: "gemini-helium",
      FAKE_GEMINI_API: api.url,
      FAKE_FAL: fal.origin,
      ...settings,
    },
  });
  const transcript = run.attachments.includes("transcript.txt")
    ? run.readAttachment("transcript.txt")
    : "";
  const comment = factory.github.comments[0]?.body ?? "";
  const pullRequest = factory.github.pullRequests[0]?.body ?? "";
  return {
    fal,
    factory,
    run,
    transcript,
    comment,
    pullRequest,
    /** Everything that the run shows, all of which is public. */
    shown: [comment, pullRequest, run.log, transcript],
  };
}

test("a ticket with the line becomes a PR with an asset that says how to judge it", async () => {
  const { fal, factory, run, pullRequest } = await build({
    commands: MAKE_CRATE,
  });

  expect(factory.github.pullRequests, run.log).toHaveLength(1);
  expect(fal.sent).toHaveLength(1);
  expect(
    factory.git("show", "factory/30:assets/supply-crate/asset.json"),
  ).toContain("A crate");
  expect(pullRequest).toContain("## Assets to judge");
  expect(pullRequest).toContain("- `supply-crate`");
});

test("each relay has its own container, key, limit and API, and only the agent reaches them", async () => {
  const { run, shown } = await build({ commands: MAKE_CRATE });

  const only = (matches: (command: string[]) => boolean) => {
    const found = run.containers.filter(({ command }) => matches(command));
    expect(found).toHaveLength(1);
    return found[0];
  };
  const relay = only(isRelay);
  const assetRelay = only(isAssetRelay);
  expect(relay).toMatchObject({
    env: ["FACTORY_MODEL_KEY", "FACTORY_SPEND_LIMIT_USD"],
    hosts: ["generativelanguage.googleapis.com"],
  });
  expect(assetRelay).toMatchObject({
    env: ["FACTORY_FAL_KEY", "FACTORY_ASSET_LIMIT_USD"],
    hosts: ["queue.fal.run", "api.fal.ai", "v3.fal.media", "v3b.fal.media"],
  });
  expect(assetRelay?.mount).not.toBe(relay?.mount);

  const agent = only(isAgent);
  expect(agent).toMatchObject({
    env: ["FACTORY_MODEL"],
    hosts: ["registry.npmjs.org"],
  });
  expect(agent?.relay).toBeDefined();
  expect(agent?.assetRelay).toBeDefined();
  expect(agent?.assetRelay).not.toBe(agent?.relay);
  for (const one of run.containers.filter((container) => container !== agent)) {
    expect(one.relay).toBeUndefined();
    expect(one.assetRelay).toBeUndefined();
  }

  for (const text of [...shown, JSON.stringify(run.containers)])
    for (const secret of [KEY, LIMIT, DUMMY_MODEL_KEY, DUMMY_SPEND_LIMIT])
      expect(text).not.toContain(secret);
});

test("a ticket without the line starts no asset relay and needs no secrets for it", async () => {
  const { factory, run } = await build({
    body: "Make it nice.",
    assetSecrets: {},
  });

  expect(factory.github.pullRequests, run.log).toHaveLength(1);
  expect(run.containers.some(({ command }) => isAssetRelay(command))).toBe(
    false,
  );
  expect(run.containers.every((one) => one.assetRelay === undefined)).toBe(
    true,
  );
});

test("after three failed attempts at an asset, the rest is kept and the ticket gets the attempts", async () => {
  const { factory, fal, comment, shown } = await build({
    commands: [
      generateCrate("A crate"),
      generateCrate("A crate, plain"),
      generateCrate("A crate, no text"),
      "rm -r assets",
    ],
    ending: "gave up",
    text: `The crate failed three times:\n\n1. It had a logo.\n2. It had two lids.\n3. It had text, at ${LIMIT}.`,
  });

  expect(fal.sent).toHaveLength(3);
  expect(factory.github.pullRequests).toEqual([]);
  expect(comment).toContain("Outcome: **gave up**");
  for (const fault of ["1. It had a logo.", "2. It had two lids.", "3. It had"])
    expect(comment).toContain(fault);
  expect(factory.git("show", "factory/30:gemini.txt")).toContain("Started");
  expectNoAmounts(shown, LIMIT);
});

test("at the asset limit, the agent goes on, and the run ends as limit reached with its report", async () => {
  const { factory, fal, comment, shown } = await build({
    limit: LIMIT_FOR_ONE,
    commands: [...MAKE_CRATE, TRY_DOOR],
    ending: "gave up",
    text: `The door is missing, at ${LIMIT_FOR_ONE}.`,
  });

  expect(fal.sent).toHaveLength(1);
  expect(factory.github.pullRequests).toEqual([]);
  expect(comment).toContain("Outcome: **limit reached**");
  expect(comment).toContain("The asset limit was reached");
  expect(comment).not.toContain("spend limit");
  expect(comment).toContain("The door is missing");
  for (const file of ["assets/supply-crate/asset.json", "gemini.txt"])
    expect(factory.git("show", `factory/30:${file}`)).not.toBe("");
  expectNoAmounts(shown, LIMIT_FOR_ONE);
});

test.each([
  ["key", { FACTORY_ASSET_LIMIT_USD: LIMIT }, "FACTORY_FAL_KEY"],
  ["limit", { FACTORY_FAL_KEY: KEY }, "FACTORY_ASSET_LIMIT_USD"],
])(
  "without the secret for the %s, the ticket is refused and the comment names it",
  async (_, assetSecrets, name) => {
    const { run, comment } = await build({ assetSecrets });

    expect(comment).toContain("The factory refused this ticket");
    expect(comment).toContain(`\`${name}\``);
    expect(run.containers).toEqual([]);
  },
);

test("with a limit that logs could show, no container starts and the comment says why", async () => {
  const { run, comment } = await build({ limit: "98765" });

  expect(comment).toContain("Outcome: **error**");
  expect(comment).toContain("`FACTORY_ASSET_LIMIT_USD`");
  expect(run.containers).toEqual([]);
  for (const text of [comment, run.log]) expect(text).not.toContain("98765");
});

test("a run with the fal.ai key in its commits is blocked, and the log says which secret to replace", async () => {
  const { factory, run, comment } = await build({
    commands: [
      `printf '%s' '${KEY.slice(0, 5)}' > key.txt; printf '%s' '${KEY.slice(5)}' >> key.txt`,
      "git add key.txt && git commit --quiet --message 'Add a file'",
    ],
  });

  expect(comment).toContain("The factory run was blocked.");
  expect(factory.branches()).toEqual(["main"]);
  expect(run.log).toContain("replace the secret FACTORY_FAL_KEY");
  expect(run.log).not.toContain("fal-key.ts");
  expect(run.log).not.toContain(KEY);
});

test("no agent starts if the asset relay does not start, and the other relay is removed", async () => {
  const { run, comment } = await build({
    settings: { FAKE_ASSET_RELAY_PROBLEM: "does not start" },
  });

  expect(comment).toContain("Outcome: **error**");
  expect(comment).toContain("The asset relay did not start.");
  expect(run.containers.some(({ command }) => isAgent(command))).toBe(false);
  const ended = run.containerEvents.filter(
    ({ event, command }) => event === "ended" && isRelay(command),
  );
  expect(ended).toHaveLength(1);
});

test.each([
  ["fake", "cannot look at images"],
  ["claude", "whether it can look at images"],
])(
  "a run with the agent %s refuses the line and says why",
  async (agent, reason) => {
    const { run, comment } = await build({
      settings: { FACTORY_AGENT: agent },
    });

    expect(comment).toContain("The factory refused this ticket");
    expect(comment).toContain(reason);
    expect(run.containers).toEqual([]);
  },
);
