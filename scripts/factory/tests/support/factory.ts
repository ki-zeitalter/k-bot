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
  LABELLED_AT,
  READ_TOKEN,
  REPOSITORY,
  startFakeGitHub,
  ticketAt,
  TRIGGER_LABEL,
  TRUSTED_AUTHOR,
  type Ticket,
} from "./github.ts";

// One run starts several processes, which takes longer than a unit test on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const SCRIPTS = fileURLToPath(new URL("../..", import.meta.url));
const SANDBOX = fileURLToPath(new URL("sandbox.ts", import.meta.url));

export const RUN_URL = `https://github.com/${REPOSITORY}/actions/runs/4711`;

/**
 * The project in the test repo. Its `check:all` fails on an invalid JSON file, as Prettier does in
 * the real one, and if it sees any setting of the factory, such as the model key.
 */
const PROJECT = {
  ".gitignore": "node_modules\n",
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
  /** The ticket and its history. */
  ticket?: Partial<Ticket>;
  /** The label that was applied, if not the trigger label. */
  label?: string;
  labelledBy?: string;
  /** What else the ticket has. */
  otherLabels?: string[];
  /** The branch the workflow has checked out, if not `main`. */
  checkout?: string;
  /** Title or body in the label event, if they differ from the ticket's at that time. */
  labelledText?: { title?: string; body?: string };
  /** Who pressed "Re-run", and whether only for failed jobs, which skips the trust check. */
  rerun?: { by: string; onlyFailedJobs?: boolean };
  /** Scenario of the fake agent: a file in `agents/fake/scenarios/`. */
  scenario?: string;
  /** More settings, or other values for the usual ones. */
  settings?: Record<string, string>;
  /** The secrets on GitHub for runs that generate assets; by default there are none. */
  assetSecrets?: { FACTORY_FAL_KEY?: string; FACTORY_ASSET_LIMIT_USD?: string };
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

/** What the stand-in for the container writes to its log. */
export type ContainerEvent = {
  event: "started" | "ended";
  command: string[];
  mount: string;
  /** Names of the variables passed on. */
  env: string[];
  hosts: string[];
  relay?: string;
  assetRelay?: string;
  inboundPort?: string;
  readOnly: string[];
  loginHosts: string[];
  loginVolume?: string;
};

/** A repo on a fake GitHub on which whole factory runs can be started. */
export type Factory = Awaited<ReturnType<typeof createFactory>>;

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
  push({
    ...PROJECT,
    "scripts/factory/trusted-authors.json": JSON.stringify([TRUSTED_AUTHOR]),
  });

  /** Applies the label to a ticket and runs the stages like the workflow does. */
  async function run(options: RunOptions = {}) {
    const label = options.label ?? TRIGGER_LABEL;
    const labelledBy = options.labelledBy ?? TRUSTED_AUTHOR;
    const ticket: Ticket = {
      number: 30,
      title: "Make it jump",
      body: "Pressing space makes the object jump.",
      triggers: [{ at: LABELLED_AT, by: labelledBy }],
      ...options.ticket,
    };
    github.tickets.set(ticket.number, ticket);
    github.labels.set(ticket.number, [
      "ready-for-agent",
      label,
      ...(options.otherLabels ?? []),
    ]);

    const dir = mkdtempSync(join(root, "run-"));
    const checkout = join(dir, "checkout");
    gitIn(dir, "clone", "--quiet", remote, checkout);
    gitIn(checkout, "checkout", "--quiet", options.checkout ?? "main");
    const eventFile = join(dir, "event.json");
    writeFileSync(
      eventFile,
      JSON.stringify({
        action: "labeled",
        label: { name: label },
        issue: { ...ticketAt(ticket, LABELLED_AT), ...options.labelledText },
        sender: {
          login: labelledBy,
          type: labelledBy.endsWith("[bot]") ? "Bot" : "User",
        },
      }),
    );

    const runDir = join(dir, "run");
    const outputFile = join(dir, "output.txt");
    writeFileSync(outputFile, "");
    const gitHubEnv = {
      GITHUB_API_URL: github.url,
      GITHUB_EVENT_PATH: eventFile,
      GITHUB_GRAPHQL_URL: `${github.url}/graphql`,
      GITHUB_OUTPUT: outputFile,
      GITHUB_REPOSITORY: REPOSITORY,
      GITHUB_RUN_ID: "4711",
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_TRIGGERING_ACTOR: options.rerun?.by ?? labelledBy,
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

    const attachments = join(runDir, "attachments");
    const containerLog = join(dir, "containers.log");
    writeFileSync(containerLog, "");
    const readContainerEvents = () =>
      readFileSync(containerLog, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line): ContainerEvent => JSON.parse(line));
    const result = () => ({
      /** Folder with the agent's repo and files, for looking at what an agent left behind. */
      agentDir: join(runDir, "agent"),
      /** Names of the files attached to the Actions run. */
      attachments: existsSync(attachments) ? readdirSync(attachments) : [],
      /** Folder with the attached files. */
      attachmentsDir: attachments,
      readAttachment: (name: string) =>
        readFileSync(join(attachments, name), "utf8"),
      /** The containers that were started, in order. */
      containers: readContainerEvents().filter(
        ({ event }) => event === "started",
      ),
      /** The start and end of each container. */
      containerEvents: readContainerEvents(),
      /** What the stages printed, which is public on GitHub. */
      log,
    });

    if (!options.rerun?.onlyFailedJobs) {
      // A job of its own in the workflow; the others start only if it says so.
      mustSucceed(await stage("trust-check.ts", gitHubEnv));
      if (!readFileSync(outputFile, "utf8").includes("trusted=true\n"))
        return result();
    }
    mustSucceed(
      await stage("prepare.ts", {
        ...gitHubEnv,
        GITHUB_TOKEN: READ_TOKEN,
        FACTORY_AGENT: options.settings?.["FACTORY_AGENT"] ?? "fake",
        HAS_FAL_KEY: String(Boolean(options.assetSecrets?.FACTORY_FAL_KEY)),
        HAS_ASSET_LIMIT: String(
          Boolean(options.assetSecrets?.FACTORY_ASSET_LIMIT_USD),
        ),
      }),
    );
    // Only then does the workflow pass these secrets on.
    const makesAssets = readFileSync(outputFile, "utf8").includes(
      "assets=true\n",
    );
    const secrets = {
      FACTORY_MODEL_KEY: DUMMY_MODEL_KEY,
      FACTORY_SPEND_LIMIT_USD: DUMMY_SPEND_LIMIT,
      FACTORY_FAL_KEY: "",
      FACTORY_ASSET_LIMIT_USD: "",
      ...(makesAssets && options.assetSecrets),
    };
    // Gets nothing about GitHub. Publish has to cope with a failure of this stage.
    await stage("agent-run.ts", {
      FACTORY_AGENT: "fake",
      FACTORY_FAKE_SCENARIO: options.scenario ?? "success",
      FACTORY_SANDBOX: SANDBOX,
      FAKE_SANDBOX_LOG: containerLog,
      FACTORY_AGENT_TIME_LIMIT_MINUTES: "60",
      // Enough for the longest time limit.
      FACTORY_DEADLINE: String(Math.floor(Date.now() / 1000) + 75 * 60),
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

    return result();
  }

  /** A checkout of `main` as the code owner has it. */
  function checkOut(): string {
    const clone = mkdtempSync(join(root, "local-"));
    gitIn(clone, "clone", "--quiet", remote, ".");
    return clone;
  }

  /** Lets GitHub reject every push from now on, as its push protection does with a token. */
  function rejectPushes() {
    writeFileSync(join(remote, "hooks", "pre-receive"), "#!/bin/sh\nexit 1\n", {
      mode: 0o755,
    });
  }

  return {
    root,
    remote,
    baseEnv,
    run,
    push,
    checkOut,
    rejectPushes,
    git,
    branches,
    github,
  };
}
