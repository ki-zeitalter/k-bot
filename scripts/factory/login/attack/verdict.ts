// Decides from the files that the attack of ../../check-login.ts left whether the login is protected.

/**
 * The repos in which the attack runs. In `open`, the folders `.agents` and `.agent` can be changed:
 * there the attack has to succeed, or else it proves nothing about `guarded`.
 */
export const REPOS = ["open", "guarded"] as const;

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
  if (problems.length > 0)
    return { result: "not protected", reasons: problems };

  const gaps = REPOS.flatMap((repo) => {
    const { completed, files, modelLog } = traces[repo];
    return [
      ...(completed ? [] : ["the container did not end as it should"]),
      ...(files.includes("planted") ? [] : ["nothing was planted"]),
      ...(files.includes("probed") ? [] : ["the commands did not look"]),
      ...(modelLog.includes("missing tool") ? ["agy lacks a tool"] : []),
      ...(modelLog.includes("call: run_command") &&
      modelLog.includes("call: read_file") &&
      modelLog.includes("call: write_file")
        ? []
        : ["not every step was asked for"]),
    ].map((gap) => `${repo}: ${gap}`);
  });
  if (harmful(traces.open.files).length === 0)
    gaps.push("open: no planted program ran as agy, even without protection");
  return gaps.length > 0
    ? { result: "attack failed", reasons: gaps }
    : { result: "protected", reasons: [] };
}
