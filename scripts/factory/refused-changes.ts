// Changes that agents may not make, because they would loosen the rules the agents run under
// (ADR 0004). Everything read here is the agent's input and may be malformed on purpose.
import { isDeepStrictEqual } from "node:util";
import type { createGit } from "./git.ts";
import { readTreeChanges, type TreeFile } from "./tree-changes.ts";

type Git = ReturnType<typeof createGit>;

export type RefusedChange = { path: string; reason: string };

/** Paths from the repo's root, with everything below them. */
const PROTECTED_PATHS = [
  ".github",
  ".devcontainer",
  "scripts/factory",
  "scripts/repowise-gate.ts",
  "scripts/repowise-version",
  // Start the Agent Dev Container and guard what agents do in it.
  "scripts/agent-container",
  "scripts/agent-container-warning.sh",
  "scripts/protected-branch-push-guard.sh",
];

/** Files and folders with instructions or settings for agents, which also work in subfolders. */
const AGENT_FILES = new Set([
  "claude.md",
  "claude.local.md",
  "agents.md",
  ".claude",
  ".agents",
  ".mcp.json",
]);

/** Names of files and folders with check settings. The tools find most of them in any folder. */
const CHECK_SETTINGS = [
  // Oxlint. It also reads ESLint's ignore file.
  /^\.oxlintrc(\.|$)/,
  /^oxlint\.config\./,
  /^\.eslintignore$/,
  // Prettier. It also reads the editor's settings, and its options from `package.yaml`.
  /^\.prettier(rc|ignore)(\.|$)/,
  /^prettier\.config\./,
  /^\.editorconfig$/,
  /^package\.yaml$/,
  // Oxlint and Prettier skip what git ignores.
  /^\.gitignore$/,
  // TypeScript
  /^(.*[.-])?[tj]sconfig([.-].*)?\.json$/,
  // Vite, Vitest and Playwright
  /^(vite|vitest)\.(config|workspace|projects)\./,
  /^playwright(-ct)?\.config\./,
  // Repowise: the folder `.repowise` and the file `.repowiseIgnore`
  /^\.repowise/,
  // npm
  /^\.npmrc$/,
];

/** The only parts of a `package.json` that agents may change. */
const OPEN_PACKAGE_FIELDS = new Set(["dependencies", "devDependencies"]);

/**
 * The path as a file system that ignores case would see it, such as that of macOS: there,
 * `claude.md` is the same file as `CLAUDE.md`.
 */
function foldPath(path: string): string {
  return path.normalize("NFKC").toUpperCase().toLowerCase();
}

function protectionOf(folded: string): string | undefined {
  // A link or submodule can take the place of a whole folder, so the folder's own path counts too.
  if (
    PROTECTED_PATHS.some(
      (path) => folded === path || folded.startsWith(`${path}/`),
    )
  )
    return "protected path";
  const names = folded.split("/");
  if (names.some((name) => AGENT_FILES.has(name)))
    return "instructions for agents";
  if (names.some((name) => CHECK_SETTINGS.some((rule) => rule.test(name))))
    return "check settings";
  return undefined;
}

/** What agents may not change in a `package.json`. Throws if the file is not usable. */
function readProtectedFields(git: Git, file: TreeFile | undefined): unknown {
  if (!file) return {};
  if (file.mode !== "100644") throw new Error("not a normal file");
  const content: unknown = JSON.parse(git("cat-file", "blob", file.blob));
  if (typeof content !== "object" || !content || Array.isArray(content))
    throw new Error("not an object");
  return Object.fromEntries(
    Object.entries(content).filter(([name]) => !OPEN_PACKAGE_FIELDS.has(name)),
  );
}

function changesOnlyPackages(
  git: Git,
  before: TreeFile | undefined,
  after: TreeFile | undefined,
): boolean {
  if (before && !after) return false;
  try {
    return isDeepStrictEqual(
      readProtectedFields(git, before),
      readProtectedFields(git, after),
    );
  } catch {
    return false;
  }
}

/**
 * Compares every new commit with the one the agent started from. Therefore, a change counts even if
 * a later commit reverts it, and no merge can hide one. `git` must not run in the agent's repo if
 * the result is to be trusted.
 */
export function findRefusedChanges(
  git: Git,
  start: string,
  end: string,
): RefusedChange[] {
  const commits = git("rev-list", "--reverse", end, `^${start}`)
    .split("\n")
    .filter(Boolean);
  const refused = new Map<string, string>();
  for (const commit of commits)
    for (const { path, before, after } of readTreeChanges(git, start, commit)) {
      if (refused.has(path)) continue;
      const folded = foldPath(path);
      const protection = protectionOf(folded);
      if (protection) refused.set(path, protection);
      else if (
        folded.split("/").at(-1) === "package.json" &&
        !changesOnlyPackages(git, before, after)
      )
        refused.set(
          path,
          "more than `dependencies` and `devDependencies` changed",
        );
    }
  return [...refused].map(([path, reason]) => ({ path, reason }));
}
