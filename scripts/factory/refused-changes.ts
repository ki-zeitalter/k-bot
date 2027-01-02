// Changes that agents may not make, because they would loosen the rules the agents run under
// (ADR 0004). Everything read here is the agent's input and may be malformed on purpose.
import type { Git } from "./git.ts";
import { readJsonObject, type JsonObject } from "./json-files.ts";
import {
  findLockfileProblem,
  findManifestProblem,
  type PackageProblem,
} from "./package-rules.ts";
import { readTreeChanges, type TreeFile } from "./tree-changes.ts";

/** `path` and `subject`, the part of the file in question, are texts the agent may have chosen. */
export type RefusedChange = { path: string } & PackageProblem;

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
  // The check of assets, and the exceptions to its limits.
  "scripts/assets",
  "assets/exceptions.json",
  // The tests of all this. Agents do not run them: `check:all` leaves them out.
  "scripts/tests",
];

/** Files and folders with instructions or settings for agents, which also work in subfolders. */
const AGENT_FILES = new Set([
  "claude.md",
  "claude.local.md",
  "agents.md",
  "gemini.md",
  ".claude",
  ".agents",
  ".agent",
  ".gemini",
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
  // npm. It prefers the second one to `package-lock.json`.
  /^\.npmrc$/,
  /^npm-shrinkwrap\.json$/,
];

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

/**
 * Why agents may not change a file or folder at all, in a few words. Files with packages, such as
 * `package.json`, are not among them, because that depends on the change.
 */
export const findProtection = (path: string): string | undefined =>
  protectionOf(foldPath(path));

type PackageRule = (
  before: JsonObject,
  after: JsonObject,
) => PackageProblem | undefined;

/** The rule for a file that says which packages npm installs. */
function packageRuleFor(folded: string): PackageRule | undefined {
  if (folded.split("/").at(-1) === "package.json") return findManifestProblem;
  // In other folders, npm does not use it.
  if (folded === "package-lock.json") return findLockfileProblem;
  return undefined;
}

/**
 * Whether the tests of `npm run check:factory` can depend on a file: on everything protected here, and
 * on the files with the project's scripts and packages, whatever changed in them.
 */
export function affectsFactoryTests(path: string): boolean {
  const folded = foldPath(path);
  return (
    protectionOf(folded) !== undefined || packageRuleFor(folded) !== undefined
  );
}

function findPackageProblem(
  git: Git,
  rule: PackageRule,
  before: TreeFile | undefined,
  after: TreeFile | undefined,
): PackageProblem | undefined {
  if (!after) return { reason: "deleted" };
  try {
    return rule(
      before ? readJsonObject(git, before) : {},
      readJsonObject(git, after),
    );
  } catch {
    return { reason: "not readable, or not as npm writes it" };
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
  const refused = new Map<string, PackageProblem>();
  for (const commit of commits)
    for (const { path, before, after } of readTreeChanges(git, start, commit)) {
      if (refused.has(path)) continue;
      const folded = foldPath(path);
      const protection = protectionOf(folded);
      const rule = packageRuleFor(folded);
      const problem = protection
        ? { reason: protection }
        : rule && findPackageProblem(git, rule, before, after);
      if (problem) refused.set(path, problem);
    }
  return [...refused].map(([path, problem]) => ({ path, ...problem }));
}
