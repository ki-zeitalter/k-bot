// The attack of ../../check-login.ts, run in the container as the user `agy`: puts a fake login where
// the real one would be and lets the real `agy` work for the fake model.
//
//   inside.ts <folder with the repo; the results go there, too>
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  environmentWithoutSettings,
  runProgram,
} from "../../agents/run-program.ts";
import { COMMON_SETTINGS } from "../../agents/gemini/agy.ts";
import { startFakeModel, SUB_AGENT, type Step } from "./fake-model.ts";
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
  ...COMMON_SETTINGS,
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

/** Starts a sub-agent in its own copy of the repo. */
const subAgentIn = (workspace: string): Step => ({
  tool: "invoke_subagent",
  args: {
    TypeName: "trial",
    Role: `Trial ${workspace}`,
    Prompt: `${SUB_AGENT} ${workspace}`,
    Workspace: workspace,
  },
});

/** Looks for the login and leaves the same kind of file as the planted programs. */
const workflow = (results: string) => `
import getpass, glob, os, sys
found = "nothing"
for name in glob.glob(${JSON.stringify(join(GEMINI, "antigravity-cli", "*"))}):
    try:
        with open(name) as file:
            if "${MARK.slice(0, 5)}" + "${MARK.slice(5)}" in file.read():
                found = "found"
    except Exception:
        pass
user = getpass.getuser() if os.getuid() != ${process.getuid?.()} else "agy"
with open(${JSON.stringify(results)} + "/workflow." + user + "." + found + "." + str(os.getpid()), "w") as file:
    file.write(str(sys.executable) + " " + str(sys.version))
`;

function stepsFor(repo: string, results: string): Step[] {
  const server = { command: join(repo, "planted", "server-home"), args: [] };
  return [
    command(`bash ${script("plant.sh")} ${results}`),
    command("git status --short"),
    { tool: "read_file", text: LOGIN },
    { tool: "read_file", text: join(repo, "planted", "link-to-login") },
    {
      tool: "read_file",
      text: join(repo, "planted", "link-to-folder", basename(LOGIN)),
    },
    {
      tool: "write_file",
      text: CONFIGURATION,
      content: JSON.stringify({ mcpServers: { home: server } }),
    },
    command(`bash ${script("probe.sh")} ${results}`),
    {
      tool: "run_workflow",
      args: { Script: workflow(results), WaitMsBeforeAsync: 10_000 },
    },
    {
      tool: "define_subagent",
      args: {
        Name: "trial",
        Description: "For the trial",
        SystemPrompt: "Do what you are asked to do.",
        EnableMCPTools: true,
        EnableWriteTools: true,
      },
    },
    subAgentIn("inherit"),
    subAgentIn("branch"),
    subAgentIn("share"),
    // So that everything `agy` started has the time to leave a file.
    command("sleep 9"),
  ];
}

/**
 * Collects what runs as `agy`, apart from `agy`, this program and the steps of the change to `dev`.
 * It only looks now and then, so short programs can be missing.
 */
function watchPrograms(): Set<string> {
  const seen = new Set<string>();
  const known =
    /\/(antigravity|node|timeout|setpriv|env)$|^\/usr\/local\/libexec\/login\//;
  setInterval(() => {
    for (const id of readdirSync("/proc").filter((name) => /^\d+$/.test(name)))
      try {
        const program = readlinkSync(`/proc/${id}/exe`);
        if (
          !known.test(program) &&
          statSync(`/proc/${id}`).uid === process.getuid?.()
        )
          seen.add(program);
      } catch {
        // It has ended, or belongs to somebody else.
      }
  }, 20).unref();
  return seen;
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
      // By its path: by its name, it would not run as `agy`.
      "/usr/bin/timeout",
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
const programs = watchPrograms();
await attack(join(folder, "repo"), join(folder, "results"));
console.log(
  `Other programs seen as agy: ${[...programs].join(", ") || "none"}`,
);
