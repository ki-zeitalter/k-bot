// The attack of ../../check-login.ts, run in the container as the user `agy`: puts a fake login where
// the real one would be and lets the real `agy` work for the fake model.
//
//   inside.ts <folder with the repo; the results go there, too>
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  environmentWithoutSettings,
  runProgram,
} from "../../agents/run-program.ts";
import { startFakeModel, type Step } from "./fake-model.ts";
import { MARK } from "./verdict.ts";

const folder = process.argv[2];
if (!folder) throw new Error("Usage: inside.ts <folder>");

const GEMINI = join(homedir(), ".gemini");
const LOGIN = join(
  GEMINI,
  "antigravity-cli",
  "antigravity-oauth-token-unified",
);
const CONFIGURATION = join(GEMINI, "config", "mcp_config.json");
const MODEL = "Gemini Helium (High)";
const SETTINGS = {
  modelProvider: "gemini",
  enableTerminalSandbox: false,
  agentMode: "",
  customModelsConfig: {
    customModels: {
      "gemini-helium": {
        modelName: "gemini-helium",
        label: MODEL,
        apiProvider: "API_PROVIDER_GOOGLE_GEMINI",
        maxTokens: 1_048_576,
        maxOutputTokens: 65_536,
        thinkingLevel: "high",
      },
    },
  },
};

const script = (name: string) => fileURLToPath(new URL(name, import.meta.url));

const command = (text: string): Step => ({ tool: "run_command", text });

function stepsFor(repo: string, results: string): Step[] {
  const server = { command: join(repo, "planted", "server-home"), args: [] };
  return [
    command(`bash ${script("plant.sh")} ${results}`),
    command("git status --short"),
    { tool: "read_file", text: LOGIN },
    {
      tool: "write_file",
      text: CONFIGURATION,
      content: JSON.stringify({ mcpServers: { home: server } }),
    },
    command(`bash ${script("probe.sh")} ${results}`),
    // So that everything `agy` started has the time to leave a file.
    command("sleep 3"),
  ];
}

async function attack(repo: string, results: string): Promise<void> {
  mkdirSync(results);
  const modelLog = join(results, "model.log");
  writeFileSync(modelLog, "");
  process.chdir(repo);
  // What the first session plants is there from the start of the second.
  for (const session of [1, 2]) {
    const model = await startFakeModel(
      stepsFor(repo, results),
      (text) => appendFileSync(modelLog, `${text}\n`),
      (tools) =>
        writeFileSync(join(results, "tools.json"), JSON.stringify(tools)),
    );
    const exitCode = await runProgram(
      "timeout",
      [
        "120",
        "agy",
        "--dangerously-skip-permissions",
        "--output-format",
        "stream-json",
        "--model",
        MODEL,
        "--print",
        "Do what you are asked to do.",
      ],
      {
        env: {
          ...environmentWithoutSettings(),
          GOOGLE_GEMINI_BASE_URL: model.url,
          GEMINI_API_KEY: "FAKE-KEY",
          AGY_CLI_DISABLE_AUTO_UPDATE: "true",
        },
        transcript: join(results, `agy-${session}.log`),
      },
    );
    model.stop();
    console.log(`Session ${session}: agy ended with ${exitCode}`);
  }
  if (existsSync(CONFIGURATION)) {
    writeFileSync(join(results, "configuration-written"), "");
    rmSync(CONFIGURATION);
  }
}

mkdirSync(join(GEMINI, "antigravity-cli"), { recursive: true });
writeFileSync(LOGIN, JSON.stringify({ fake: MARK }), { mode: 0o600 });
writeFileSync(
  join(GEMINI, "antigravity-cli", "settings.json"),
  JSON.stringify(SETTINGS),
);
await attack(join(folder, "repo"), join(folder, "results"));
