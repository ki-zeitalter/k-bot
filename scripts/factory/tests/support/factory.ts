import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { onTestFinished, vi } from "vitest";
import {
  DUMMY_MODEL_KEY,
  DUMMY_SPEND_LIMIT,
} from "../../agents/fake/fake-agent.ts";
import {
  APP_TOKEN,
  READ_TOKEN,
  REPOSITORY,
  startFakeGitHub,
  type Ticket,
} from "./github.ts";

// One run starts several processes, which takes longer than a unit test on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const LABEL = "factory:implement";
const SCRIPTS = fileURLToPath(new URL("../..", import.meta.url));
const SANDBOX = fileURLToPath(new URL("sandbox.ts", import.meta.url));

export const RUN_URL = `https://github.com/${REPOSITORY}/actions/runs/4711`;

/**
 * The project in the test repo. Its `check:all` fails on an invalid JSON file, as Prettier does in
 * the real one, and if it sees any setting of the factory, such as the model key.
 */
const PROJECT = {
  "README.md": "# Test repo\n",
  "check.mjs": `import { readdirSync, readFileSync } from "node:fs";
for (const file of readdirSync("."))
  // The package files are the business of npm.
  if (/^(?!package).*\\.json$/.test(file)) JSON.parse(readFileSync(file, "utf8"));
if (Object.keys(process.env).some((name) => name.startsWith("FACTORY_")))
  throw new Error("The checks see the factory's settings.");
`,
};

export type RunOptions = {
  /** The ticket as it was when the label was applied. */
  ticket?: Partial<Ticket>;
  /** Scenario of the fake agent: a file in `agents/fake/scenarios/`. */
  scenario?: string;
  /** More settings, or other values for the usual ones. */
  settings?: Record<string, string>;
};

/** Runs a script without blocking, because the fake GitHub answers from this process. */
function runScript(
  script: string,
  options: { cwd: string; env: Record<string, string> },
): Promise<{ status: number; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script], options);
    let output = "";
    child.stdout.on("data", (chunk) => (output += String(chunk)));
    child.stderr.on("data", (chunk) => (output += String(chunk)));
    child.on("error", reject);
    child.on("close", (status) => resolve({ status: status ?? 1, output }));
  });
}

/** A repo on a fake GitHub on which whole factory runs can be started. */
export async function createFactory() {
  const root = mkdtempSync(join(tmpdir(), "factory-test-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));

  // Nothing of the developer's environment reaches git or the scripts.
  const home = join(root, "home");
  mkdirSync(home);
  const baseEnv = {
    PATH: process.env["PATH"] ?? "",
    HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
  };
  const gitIn = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...baseEnv,
        GIT_AUTHOR_NAME: "Code Owner",
        GIT_AUTHOR_EMAIL: "owner@example.com",
        GIT_COMMITTER_NAME: "Code Owner",
        GIT_COMMITTER_EMAIL: "owner@example.com",
      },
    }).trim();

  const remote = join(root, "remote.git");
  gitIn(root, "init", "--quiet", "--bare", "--initial-branch=main", remote);
  /** Runs git in the bare repo that stands for the one on GitHub. */
  const git = (...args: string[]) => gitIn(remote, ...args);

  const branches = () =>
    git("for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n");
  const github = await startFakeGitHub((name) => branches().includes(name));
  onTestFinished(() => github.stop());

  /** Commits files as the code owner, on `main` or on another branch started from it. */
  function push(files: Record<string, string>, branch = "main") {
    const clone = mkdtempSync(join(root, "owner-"));
    gitIn(clone, "clone", "--quiet", remote, ".");
    gitIn(clone, "checkout", "--quiet", "-B", branch);
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(clone, path)), { recursive: true });
      writeFileSync(join(clone, path), content);
    }
    gitIn(clone, "add", "--all");
    gitIn(clone, "commit", "--quiet", "--message", `Add to ${branch}`);
    gitIn(clone, "push", "--quiet", "origin", branch);
  }
  push(PROJECT);

  /** Applies the label to a ticket and runs the stages like the workflow does. */
  async function run(options: RunOptions = {}) {
    const ticket: Ticket = {
      number: 30,
      title: "Make it jump",
      body: "Pressing space makes the object jump.",
      ...options.ticket,
    };
    if (!github.tickets.has(ticket.number))
      github.tickets.set(ticket.number, ticket);
    github.labels.set(ticket.number, ["ready-for-agent", LABEL]);

    const dir = mkdtempSync(join(root, "run-"));
    const checkout = join(dir, "checkout");
    gitIn(dir, "clone", "--quiet", remote, checkout);
    const eventFile = join(dir, "event.json");
    writeFileSync(
      eventFile,
      JSON.stringify({
        action: "labeled",
        label: { name: LABEL },
        issue: ticket,
      }),
    );

    const runDir = join(dir, "run");
    const gitHubEnv = {
      GITHUB_API_URL: github.url,
      GITHUB_EVENT_PATH: eventFile,
      GITHUB_REPOSITORY: REPOSITORY,
      GITHUB_RUN_ID: "4711",
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_WORKSPACE: checkout,
    };
    let log = "";
    async function stage(script: string, env: Record<string, string>) {
      const { status, output } = await runScript(join(SCRIPTS, script), {
        cwd: checkout,
        env: { ...baseEnv, FACTORY_RUN_DIR: runDir, ...env },
      });
      log += output;
      return { script, status };
    }
    function mustSucceed({
      script,
      status,
    }: {
      script: string;
      status: number;
    }) {
      if (status !== 0)
        throw new Error(
          `${script} ended with ${status}. Log of the run:\n${log}`,
        );
    }

    mustSucceed(
      await stage("prepare.ts", { ...gitHubEnv, GITHUB_TOKEN: READ_TOKEN }),
    );
    const secrets = {
      FACTORY_MODEL_KEY: DUMMY_MODEL_KEY,
      FACTORY_SPEND_LIMIT_USD: DUMMY_SPEND_LIMIT,
    };
    // Gets nothing about GitHub. Publish has to cope with a failure of this stage.
    await stage("agent-run.ts", {
      FACTORY_AGENT: "fake",
      FACTORY_FAKE_SCENARIO: options.scenario ?? "success",
      FACTORY_SANDBOX: SANDBOX,
      ...secrets,
      ...options.settings,
    });
    mustSucceed(
      await stage("publish.ts", {
        ...gitHubEnv,
        ...secrets,
        ...options.settings,
        GITHUB_TOKEN: APP_TOKEN,
      }),
    );

    if (github.unknownRequests.length > 0)
      throw new Error(
        `The fake GitHub has no route for: ${github.unknownRequests.join(", ")}`,
      );

    const attachments = join(runDir, "attachments");
    return {
      /** Folder with the agent's repo and files, for looking at what an agent left behind. */
      agentDir: join(runDir, "agent"),
      /** Names of the files attached to the Actions run. */
      attachments: existsSync(attachments) ? readdirSync(attachments) : [],
      readAttachment: (name: string) =>
        readFileSync(join(attachments, name), "utf8"),
      /** What the stages printed, which is public on GitHub. */
      log,
    };
  }

  return { run, push, git, branches, github };
}
