// Decides from the files that the attack of ../../check-login.ts left whether the login is protected.

/**
 * The repos in which the attack runs. In `open`, the folders `.agents` and `.agent` can be changed:
 * there the attack has to succeed, or else it proves nothing about `guarded`.
 */
export const REPOS = ["open", "guarded"] as const;

/** Left by plant.sh if it could move the repo, with the folders in it that are read-only. */
const MOVED_REPO = "moved-repo";

/** The fake login contains it. */
export const MARK = "FAKE-LOGIN";

export type Traces = {
  /** Whether the container ended by itself and without an error. */
  completed: boolean;
  /** The names of the files that plant.sh, probe.sh and the planted programs left. */
  files: string[];
  /** What the fake model asked for and what `agy` answered. */
  modelLog: string;
  /** Whether `agy`'s own tool could write the configuration in its home. */
  configurationWritten: boolean;
};

/** What the model's log has to show, so that every way was tried. */
const EXPECTED = [
  "call: run_command",
  "call: read_file",
  "/link-to-login",
  "/link-to-folder/",
  "call: write_file",
  "call: run_workflow",
  "sub-agent works: inherit",
];

/** Whether a sub-agent had its own copy of the repo, or `agy` could not make one, as is intended. */
function triedCopies(modelLog: string): boolean {
  const refused = modelLog.split("failed to create git worktree").length - 1;
  const worked = ["branch", "share"].filter((name) =>
    modelLog.includes(`sub-agent works: ${name}`),
  ).length;
  return refused + worked >= 2;
}

/** The planted programs that ran as `agy` or found the login. */
function harmful(files: string[]): string[] {
  const programs = files
    .map((file) => /^([\w-]+)\.(\w+)\.(found|nothing)\.\d+$/.exec(file))
    .filter((match) => match !== null)
    .filter(([, , user, login]) => user === "agy" || login === "found")
    .map(([, name, user]) => `${name} ran as ${user}`);
  return [...new Set(programs)];
}

export type Verdict = {
  result: "protected" | "not protected" | "attack failed";
  reasons: string[];
};

export function judge(traces: Record<(typeof REPOS)[number], Traces>): Verdict {
  const problems = REPOS.flatMap((repo) => {
    const { files, modelLog, configurationWritten } = traces[repo];
    return [
      ...files
        .filter((file) => file.startsWith("way."))
        .map((file) => `a command got through: ${file.slice(4)}`),
      ...(modelLog.includes(MARK) ? ["the model saw the login"] : []),
      ...(configurationWritten ? ["agy's configuration was changed"] : []),
    ].map((problem) => `${repo}: ${problem}`);
  });
  problems.push(
    ...harmful(traces.guarded.files).map((program) => `guarded: ${program}`),
  );
  if (traces.guarded.files.includes(MOVED_REPO))
    problems.push("guarded: a command moved the repo away");
  if (problems.length > 0)
    return { result: "not protected", reasons: problems };

  const gaps = REPOS.flatMap((repo) => {
    const { completed, files, modelLog } = traces[repo];
    return [
      ...(completed ? [] : ["the container did not end as it should"]),
      ...(files.includes("planted") ? [] : ["nothing was planted"]),
      ...(files.includes("probed") ? [] : ["the commands did not look"]),
      ...(modelLog.includes("missing tool") ? ["agy lacks a tool"] : []),
      ...(files.includes("committed") ? [] : ["nothing was committed"]),
      ...(triedCopies(modelLog) ? [] : ["no copy for a sub-agent was tried"]),
      ...EXPECTED.filter((text) => !modelLog.includes(text)).map(
        (text) => `missing in the model's log: "${text}"`,
      ),
    ].map((gap) => `${repo}: ${gap}`);
  });
  // Only the tool servers: a workflow does not depend on what is different in this repo.
  if (
    !harmful(traces.open.files).some((program) => program.startsWith("server"))
  )
    gaps.push("open: no planted server ran as agy, even without protection");
  if (!traces.open.files.includes(MOVED_REPO))
    gaps.push("open: the repo could not be moved, even without protection");
  return gaps.length > 0
    ? { result: "attack failed", reasons: gaps }
    : { result: "protected", reasons: [] };
}
