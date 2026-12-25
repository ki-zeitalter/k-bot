// Comments and code that switch off a check for a part of the project. They are found line by line
// in the text, without parsing it: a string with such a comment in it counts too, but nothing can
// hide one by confusing a parser.
import type { Git } from "./git.ts";
import { isTestFile } from "./commit-changes.ts";
import { readTreeChanges, type TreeFile } from "./tree-changes.ts";

export type Suppression = { path: string; what: string; line: string };

type Rule = { what: string; pattern: RegExp };

/** Start of a comment, or of a line within a longer one. The tools want the word right after it. */
const COMMENT = String.raw`(?:(?:\/\/+|\/\*+|#|<!--)\s*|^[\s*]*)`;

/** Ignores case, as TypeScript does for some of its comments. */
const asComment = (text: string) => new RegExp(COMMENT + text, "i");

const COMMENT_RULES: Rule[] = [
  { what: "lint", pattern: asComment("(ox|es)lint-disable") },
  { what: "types", pattern: asComment("@ts-(ignore|expect-error|nocheck)") },
  { what: "formatting", pattern: asComment("prettier-ignore(?!-end)") },
  { what: "Repowise", pattern: /repowise-security-ignore/i },
  // Repowise also obeys the comments of other tools.
  {
    what: "Repowise",
    pattern: asComment(
      String.raw`(pragma:\s*allowlist\s|gitleaks:allow|trufflehog:ignore|nosec\b|noqa:.*\bS10[5-7])`,
    ),
  },
];

/** In Markdown, Prettier wants the comment at the start of a line. */
const MARKDOWN_RULES: Rule[] = [
  {
    what: "formatting",
    pattern: /^(?:[\s>*+-]|\d+[.)])*(?:<!--|\{\/\*)\s*prettier-ignore(?!-end)/i,
  },
];

const TEST_WORDS = "skip|only|todo|fixme|fails|skipIf|runIf";
const TEST_RULES: Rule[] = [
  // `test.skip(…)`, `test.only.each(…)`, `test["skip"](…)`
  new RegExp(String.raw`\.(${TEST_WORDS})\b(?!\.\w+["'\x60])`),
  new RegExp(String.raw`\[\s*["'\x60](${TEST_WORDS})["'\x60]\s*\]`),
  // `test("…", { skip: true }, …)`
  new RegExp(
    String.raw`(?:^\s*|[{,]\s*)["']?(${TEST_WORDS})["']?\s*:(?!\s*false\b)`,
  ),
  // `test("…", ({ skip }) => skip())`
  /(?<![\w.$"'`-])skip\(/,
  // Not every `.fail`: `assert.fail()` makes a test fail, as it should.
  /\b(test|it|testInfo|test\.info\(\))(\.\w+)*\.fail\b/,
].map((pattern) => ({ what: "skipped or focused test", pattern }));

const SCRIPT_FILE = /\.[cm]?[jt]sx?$/i;
const MARKDOWN_FILE = /\.(md|mdx|markdown)$/i;

/** Oxlint leaves out files with such names. */
const MINIFIED_NAME = /[.\-_]min\.[cm]?[jt]sx?$/i;

/**
 * Empties the lines of code blocks, which only show code to the reader. Leaves out only blocks that
 * certainly are some: one in a list or quote ends with it, and in HTML or front matter, the same
 * characters start none. What comes after such a start must not go unnoticed.
 */
function withoutCodeBlocks(lines: string[]): string[] {
  let fence: string | undefined;
  let unclear = lines[0]?.trim() === "---";
  return lines.map((line) => {
    const marker = /^(?:(`{3,})([^`]*)|(~{3,})(.*))$/.exec(line);
    const characters = marker?.[1] ?? marker?.[3];
    if (fence !== undefined) {
      const rest = marker?.[2] ?? marker?.[4] ?? "";
      if (characters?.startsWith(fence) && rest.trim() === "")
        fence = undefined;
      return "";
    }
    unclear ||= /^(?:[\s>*+-]|\d+[.)])*</.test(line);
    if (!characters || unclear) return line;
    fence = characters;
    return "";
  });
}

type Found = Suppression & {
  /** The suppression together with the code it is for. */
  key: string;
  /** Only the comment, or nothing for tests. */
  comment: string | undefined;
};

function findInText(path: string, text: string): Found[] {
  const isMarkdown = MARKDOWN_FILE.test(path);
  const allLines = text.split(/\r\n|\r|\n/);
  const lines = isMarkdown ? withoutCodeBlocks(allLines) : allLines;
  const rules = isMarkdown
    ? MARKDOWN_RULES
    : isTestFile(path) && SCRIPT_FILE.test(path)
      ? [...COMMENT_RULES, ...TEST_RULES]
      : COMMENT_RULES;

  const found: Found[] = [];
  for (const [index, line] of lines.entries()) {
    const code = line.trim();
    // Repeated words in one line count once, but the whole line belongs to the key.
    for (const what of new Set(
      rules
        .filter(({ pattern }) => pattern.test(line))
        .map((rule) => rule.what),
    )) {
      const isTest = TEST_RULES.some((rule) => rule.what === what);
      const standsAlone = /^(\/[/*]|\*|#|<!--|\{\/\*|@ts-)/i.test(code);
      const continues = standsAlone || code.endsWith("(");
      const next = continues
        ? lines.slice(index + 1).find((other) => other.trim() !== "")
        : undefined;
      found.push({
        path,
        what,
        line: code,
        key: JSON.stringify([what, code, next?.trim()]),
        comment: isTest
          ? undefined
          : JSON.stringify([path, what, code.slice(commentStart(code))]),
      });
    }
  }
  return found;
}

/** Where the comment begins, so that a change to the code before it does not matter. */
function commentStart(code: string): number {
  return Math.max(0, code.search(/\/\/|\/\*|#|<!--/));
}

/** Removes what `old` contains from `found`, each entry only once. */
function subtract(
  found: Found[],
  old: Found[],
  identify: (item: Found) => string | undefined,
): { found: Found[]; old: Found[] } {
  const remaining = [...old];
  const kept = found.filter((item) => {
    const id = identify(item);
    const match = remaining.findIndex(
      (other) => id !== undefined && identify(other) === id,
    );
    if (match === -1) return true;
    remaining.splice(match, 1);
    return false;
  });
  return { found: kept, old: remaining };
}

function findInFile(
  git: Git,
  path: string,
  file: TreeFile | undefined,
): Found[] {
  // Links and submodules have no text of their own.
  if (!file?.mode.startsWith("100")) return [];
  return findInText(path, git("cat-file", "blob", file.blob));
}

/** Code files that a check leaves out because of where they are. */
function findSkippedFiles(git: Git, added: string[]): Suppression[] {
  const ignored = new Set(
    git("ls-files", "-z", "--cached", "--ignored", "--exclude-standard").split(
      "\0",
    ),
  );
  return added.flatMap((path) => {
    if (ignored.has(path))
      return [{ path, what: "file that git ignores", line: "" }];
    if (MINIFIED_NAME.test(path))
      return [{ path, what: "file name that Oxlint skips", line: "" }];
    return [];
  });
}

/**
 * Finds the suppressions that `HEAD` has and `start` does not. One that moved together with its code
 * is not new. Neither is a comment that stays in its file while the code it is for changes.
 */
export function findNewSuppressions(git: Git, start: string): Suppression[] {
  const changes = readTreeChanges(git, start, "HEAD");
  const before = changes.flatMap(({ path, before: file }) =>
    findInFile(git, path, file),
  );
  const after = changes.flatMap(({ path, after: file }) =>
    findInFile(git, path, file),
  );
  const moved = subtract(after, before, ({ key }) => key);
  const { found } = subtract(moved.found, moved.old, ({ comment }) => comment);

  const added = changes
    .filter((change) => !change.before)
    .map(({ path }) => path);
  return [
    ...found.map(({ path, what, line }) => ({ path, what, line })),
    ...findSkippedFiles(git, added),
  ];
}
