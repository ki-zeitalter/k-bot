// Checks the settings on GitHub before anything else happens, so that a missing one stops the run
// with a clear message. Never prints a value: logs are public. Whether a key exists comes in as
// `true` or `false`, because this step does not need the key itself.
import { AGENTS, usesLogin } from "./agents.ts";
import { LIMIT_FORMAT } from "./secrets.ts";

const COMMON = {
  HAS_APP_PRIVATE_KEY: /^true$/,
  // The run searches its output for these two, whatever the agent.
  HAS_MODEL_KEY: /^true$/,
  FACTORY_SPEND_LIMIT_USD: LIMIT_FORMAT,
  FACTORY_APP_CLIENT_ID: /^\S+$/,
  FACTORY_AGENT_TIME_LIMIT_MINUTES: /^([1-9]|[1-5]\d|60)$/,
};

const named = AGENTS.get(process.env["FACTORY_AGENT"] ?? "");
// A login exists only on the code owner's Mac.
const agent = named && usesLogin(named) ? undefined : named;
const invalid = Object.entries({ ...COMMON, ...agent?.settings })
  .filter(([name, pattern]) => !pattern.test(process.env[name] ?? ""))
  .map(([name]) => name.replace(/^HAS_/, "FACTORY_"));
if (!agent) invalid.push("FACTORY_AGENT");

if (invalid.length > 0) {
  console.log(`These settings are missing or invalid:

${invalid.map((name) => `- ${name}`).join("\n")}

docs/software-factory/configuration.md lists the permitted values. If the environment
"factory" did not exist, GitHub has just created it WITHOUT protection: restrict it to the branch
main before you add a secret. Then remove the label from the ticket and apply it again.

::error title=Factory settings::Missing or invalid: ${invalid.join(", ")}`);
  process.exitCode = 1;
} else {
  console.log("All settings the run needs are there.");
}
