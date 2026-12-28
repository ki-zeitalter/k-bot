// Adapter of Google's agent CLI, `agy`, with an API key; the contract is at `runAgent` in ../../agent-run.ts. The
// options and settings are those of the version in .devcontainer/factory/agy-version: check them when
// you change it.
import { writeFileSync } from "node:fs";
import { requireEnv } from "../../actions.ts";
import { readAdapterFiles } from "../adapter-files.ts";
import { COMMON_SETTINGS, readOutcome, runAgy, writeSettings } from "./agy.ts";

const files = readAdapterFiles();
const { relay } = files;
if (!relay) throw new Error("The adapter needs --relay.");

/**
 * Models that `agy` does not know when it runs with an API key, because its list for that is built
 * in. They are described in its settings and chosen by their label.
 *
 * The entry for Helium comes from https://github.com/google-antigravity/antigravity-cli/issues/2708
 * and works with version 1.6.4. Remove it once `agy` knows the model by itself.
 */
const CUSTOM_MODELS: ReadonlyMap<string, { label: string }> = new Map([
  [
    "gemini-helium",
    {
      modelName: "gemini-helium",
      label: "Gemini Helium (High)",
      // With the provider that is the default, calls end in 404.
      apiProvider: "API_PROVIDER_GOOGLE_GEMINI",
      maxTokens: 1_048_576,
      maxOutputTokens: 65_536,
      thinkingLevel: "high",
    },
  ],
]);

writeSettings({
  ...COMMON_SETTINGS,
  modelProvider: "gemini",
  customModelsConfig: { customModels: Object.fromEntries(CUSTOM_MODELS) },
});
const model = requireEnv("FACTORY_MODEL");
const exitCode = await runAgy(files, CUSTOM_MODELS.get(model)?.label ?? model, {
  GOOGLE_GEMINI_BASE_URL: relay,
  // `agy` does not start without one. The relay replaces it with the real key.
  GEMINI_API_KEY: "dummy-key-the-relay-has-the-real-one",
  AGY_CLI_DISABLE_AUTO_UPDATE: "true",
});
// That the spend limit was reached is reported by the relay.
writeFileSync(files.outcome, readOutcome(files, exitCode));
