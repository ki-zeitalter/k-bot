// Repowise health and security as one pass/fail check, for CI and the software factory:
//
//   node scripts/repowise-gate.ts <base> <head> [--no-left-out-code]
//
// Judges what <head> adds since it branched off <base>, as committed in the repository of the
// current directory. Exit codes: 0 passed, 1 findings rated `high` or worse, 2 could not evaluate.
//
// Repowise leaves out code that looks generated or copied from elsewhere, because of a comment such
// as `@generated` or a folder such as `vendor/`. With --no-left-out-code, changing such a file is a
// finding. That is for agents only, who could hide code this way; CI does not use it.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PASSED = 0;
const FAILED = 1;
const NOT_EVALUATED = 2;

/** Why Repowise did not analyse a file it should have. Other reasons are normal, e.g. `not_code`. */
const UNREAD = /^(base_)?(parse_failed|unreadable|too_large)$/;

/** Why Repowise left out a file that has code it could judge. */
const LEFT_OUT = /^(generated|vendored)$/;

type Finding = {
  file_path: string;
  line_number?: number | null;
  message?: string;
  kind?: string;
  commit?: string | null;
};

type Report = {
  gate: { passed: boolean; failing: Finding[] };
  findings: (Finding & { level?: string })[];
  skipped?: Record<string, string>;
};

class NotEvaluated extends Error {}

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, DO_NOT_TRACK: "1", REPOWISE_OFFLINE: "1" },
  });
  if (result.error) {
    throw new NotEvaluated(`${command} did not run: ${result.error.message}`);
  }
  return result;
}

function git(...args: string[]) {
  const { status, stdout, stderr } = run("git", args);
  if (status !== 0) {
    throw new NotEvaluated(`git ${args[0]} failed: ${stderr.trim()}`);
  }
  return stdout.trim();
}

function commitId(revision: string) {
  return git(
    "rev-parse",
    "--verify",
    "--end-of-options",
    `${revision}^{commit}`,
  );
}

function requirePinnedRepowise() {
  const pinned = readFileSync(
    new URL("repowise-version", import.meta.url),
    "utf8",
  ).trim();
  const installed = run("repowise", ["--version"]).stdout.trim();
  if (installed.split(" ").at(-1) !== pinned) {
    throw new NotEvaluated(
      `Repowise ${pinned} is required (scripts/repowise-version), found: ${installed || "none"}`,
    );
  }
}

function describe(finding: Finding) {
  const { file_path, line_number, message, kind, commit } = finding;
  const place = line_number ? `${file_path}:${line_number}` : file_path;
  const origin = commit ? ` (in commit ${commit})` : "";
  return `${place}: ${message ?? kind}${origin}`;
}

/** Runs one of Repowise's checks, prints its findings and returns whether it passed. */
function check(
  name: "health" | "security",
  change: string,
  repository: string,
  options: readonly string[],
  allowLeftOut: boolean,
) {
  const { status, stdout, stderr } = run("repowise", [
    name,
    "check",
    change,
    "--path",
    repository,
    "--format",
    "json",
    ...options,
  ]);
  if (status !== PASSED && status !== FAILED) {
    throw new NotEvaluated(`${name}: ${stdout}${stderr}`);
  }
  let report: Report;
  try {
    report = JSON.parse(stdout);
  } catch {
    throw new NotEvaluated(`${name}: Repowise's result is not readable.`);
  }
  if (report.gate.passed !== (status === PASSED)) {
    throw new NotEvaluated(`${name}: result and exit code contradict.`);
  }

  console.log(`${name}: ${report.gate.passed ? "passed" : "FAILED"}`);
  for (const finding of report.gate.failing) {
    console.log(`  failed  ${describe(finding)}`);
  }
  for (const finding of report.findings) {
    if (finding.level === "warning") {
      console.log(`  warning ${describe(finding)}`);
    }
  }

  const skipped = Object.entries(report.skipped ?? {});
  const leftOut = allowLeftOut
    ? []
    : skipped.filter(([, reason]) => LEFT_OUT.test(reason));
  for (const [path, reason] of leftOut) {
    console.log(`  failed  ${path}: left out, because it looks ${reason}`);
  }

  // Repowise only warns about these as long as it could analyse any other file.
  const unread = skipped.filter(([, reason]) => UNREAD.test(reason));
  if (report.gate.passed && unread.length > 0) {
    const list = unread.map(([path, reason]) => `${path} (${reason})`);
    throw new NotEvaluated(`${name}: not analysed: ${list.join(", ")}`);
  }
  return report.gate.passed && leftOut.length === 0;
}

function main(args: string[]) {
  const [base, head, option] = args;
  const allowLeftOut = option === undefined;
  if (
    !base ||
    !head ||
    args.length > 3 ||
    (!allowLeftOut && option !== "--no-left-out-code")
  ) {
    throw new NotEvaluated(
      "Usage: repowise-gate.ts <base> <head> [--no-left-out-code]",
    );
  }
  const change = `${commitId(base)}...${commitId(head)}`;
  if (git("rev-parse", "--is-shallow-repository") !== "false") {
    throw new NotEvaluated("The full git history is needed (fetch-depth: 0).");
  }
  requirePinnedRepowise();

  // Repowise reads some settings from the checked out files, where the change itself, or files
  // git ignores, could loosen the check. A clone without checked out files has none of them.
  const clone = mkdtempSync(join(tmpdir(), "repowise-gate-"));
  try {
    const root = git("rev-parse", "--show-toplevel");
    git("clone", "--quiet", "--shared", "--no-checkout", root, clone);

    const results: boolean[] = [];
    const problems: NotEvaluated[] = [];
    for (const [name, options] of [
      ["health", ["--fail-on", "introduced", "--fail-at", "high"]],
      ["security", ["--fail-on", "high"]],
    ] as const) {
      try {
        results.push(check(name, change, clone, options, allowLeftOut));
      } catch (error) {
        if (!(error instanceof NotEvaluated)) throw error;
        problems.push(error);
      }
    }
    for (const { message } of problems) {
      console.error(`Could not evaluate ${message}`);
    }
    if (results.includes(false)) return FAILED;
    return problems.length > 0 ? NOT_EVALUATED : PASSED;
  } finally {
    rmSync(clone, { recursive: true, force: true });
  }
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  // Anything unexpected too: Node's own exit code for it would read as "findings".
  console.error("Could not evaluate the change:", error);
  process.exitCode = NOT_EVALUATED;
}
