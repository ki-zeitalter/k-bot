import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const SCRIPT = fileURLToPath(new URL("../check-settings.ts", import.meta.url));

const FAKE = {
  HAS_APP_PRIVATE_KEY: "true",
  HAS_MODEL_KEY: "true",
  FACTORY_SPEND_LIMIT_USD: "12.34",
  FACTORY_APP_CLIENT_ID: "Iv23liExample",
  FACTORY_AGENT: "fake",
  FACTORY_FAKE_SCENARIO: "success",
  FACTORY_AGENT_TIME_LIMIT_MINUTES: "60",
};
const CLAUDE = {
  ...FAKE,
  FACTORY_AGENT: "claude",
  FACTORY_FAKE_SCENARIO: "",
  FACTORY_MODEL: "claude-opus-5-6",
};
const GEMINI = {
  ...CLAUDE,
  FACTORY_AGENT: "gemini",
  FACTORY_MODEL: "gemini-helium",
};

function checkSettings(settings: Record<string, string>) {
  // Actions sets a variable that refers to a missing setting to an empty string.
  const { status, stdout, stderr } = spawnSync(process.execPath, [SCRIPT], {
    encoding: "utf8",
    env: { PATH: process.env["PATH"], ...settings },
  });
  return { status, output: stdout + stderr };
}

test.each([
  ["fake", FAKE],
  ["claude", CLAUDE],
  ["gemini", GEMINI],
])("complete settings for the agent %s pass", (_, settings) => {
  expect(checkSettings(settings).status).toBe(0);
});

test.each([
  ["FACTORY_APP_PRIVATE_KEY", FAKE, { HAS_APP_PRIVATE_KEY: "false" }],
  ["FACTORY_APP_CLIENT_ID", FAKE, { FACTORY_APP_CLIENT_ID: "" }],
  ["FACTORY_AGENT", FAKE, { FACTORY_AGENT: "" }],
  ["FACTORY_AGENT", FAKE, { FACTORY_AGENT: "constructor" }],
  // Only for runs on the code owner's Mac.
  ["FACTORY_AGENT", FAKE, { FACTORY_AGENT: "gemini-login" }],
  ["FACTORY_FAKE_SCENARIO", FAKE, { FACTORY_FAKE_SCENARIO: "../success" }],
  // It exists, but only for the factory's tests.
  ["FACTORY_FAKE_SCENARIO", FAKE, { FACTORY_FAKE_SCENARIO: "gave-up" }],
  [
    "FACTORY_AGENT_TIME_LIMIT_MINUTES",
    FAKE,
    { FACTORY_AGENT_TIME_LIMIT_MINUTES: "61" },
  ],
  [
    "FACTORY_AGENT_TIME_LIMIT_MINUTES",
    FAKE,
    { FACTORY_AGENT_TIME_LIMIT_MINUTES: "0" },
  ],
  ["FACTORY_MODEL_KEY", FAKE, { HAS_MODEL_KEY: "false" }],
  ["FACTORY_MODEL", CLAUDE, { FACTORY_MODEL: "" }],
  ["FACTORY_MODEL", GEMINI, { FACTORY_MODEL: "" }],
  // The relay would refuse every call.
  ["FACTORY_MODEL", GEMINI, { FACTORY_MODEL: "gemini-without-price" }],
  ["FACTORY_SPEND_LIMIT_USD", FAKE, { FACTORY_SPEND_LIMIT_USD: "" }],
])("a missing or invalid %s stops the run", (name, settings, change) => {
  const { status, output } = checkSettings({ ...settings, ...change });

  expect(status).not.toBe(0);
  expect(output).toContain(`- ${name}`);
  expect(output).toContain("docs/software-factory/configuration.md");
});

test("an invalid spend limit is not printed, because logs are public", () => {
  const { status, output } = checkSettings({
    ...CLAUDE,
    FACTORY_SPEND_LIMIT_USD: "98765",
  });

  expect(status).not.toBe(0);
  expect(output).not.toContain("98765");
});
