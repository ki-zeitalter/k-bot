// Which tests were skipped while they ran. The search in suppressions.ts goes by the text of the
// code, so it misses a test that is skipped in an unusual way. The reports come from the container,
// where the agent's own test code could change them: this adds to that search and does not replace it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { asObject, asText, isObject } from "./json-files.ts";
import { isRegularFileIn } from "./container-files.ts";

/** The project's test scripts, with the reports they write if TEST_REPORT_DIR is set. */
const SUITES = [
  { script: "test", report: "vitest.json", read: readVitestReport },
  { script: "test:e2e", report: "playwright.json", read: readPlaywrightReport },
] as const;

export type TestScript = (typeof SUITES)[number]["script"];

/** The skipped tests of each script, by their full names. */
export type SkippedTests = Map<TestScript, string[]>;

function asList(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("Not a list");
  return value;
}

function readVitestReport(report: unknown): string[] {
  return asList(asObject(report)["testResults"])
    .flatMap((file) => asList(asObject(file)["assertionResults"]))
    .map(asObject)
    .filter(({ status }) => status !== "passed" && status !== "failed")
    .map(({ fullName }) => asText(fullName));
}

/** Includes tests that are expected to fail. */
function readPlaywrightReport(report: unknown): string[] {
  const specs = asList(asObject(report)["suites"]).flatMap((file) =>
    readSpecs(asObject(file), []),
  );
  return specs.filter(({ skipped }) => skipped).map(({ name }) => name);
}

type Spec = { name: string; skipped: boolean };

function readSpecs(suite: Record<string, unknown>, titles: string[]): Spec[] {
  const specs = asList(suite["specs"] ?? [])
    .map(asObject)
    .map((spec) => ({
      name: [...titles, asText(spec["title"])].join(" "),
      skipped: asList(spec["tests"]).some(
        (test) => !isObject(test) || test["expectedStatus"] !== "passed",
      ),
    }));
  const groups = asList(suite["suites"] ?? [])
    .map(asObject)
    .flatMap((group) => readSpecs(group, [...titles, asText(group["title"])]));
  return [...specs, ...groups];
}

/** The folder for the reports in a clone. In here, no check looks at them and git ignores them. */
function reportFolder(repo: string): string {
  return join(repo, ".git", "test-reports");
}

/** The command that runs one of the project's scripts and lets its tests write reports. */
export function withReports(repo: string, script: string): string[] {
  return ["env", `TEST_REPORT_DIR=${reportFolder(repo)}`, "npm", "run", script];
}

/** Reads the reports of the scripts that ran. Throws if one is missing or unusable. */
export function readSkippedTests(
  repo: string,
  scripts: readonly TestScript[] = SUITES.map(({ script }) => script),
): SkippedTests {
  const skipped: SkippedTests = new Map();
  for (const { script, report, read } of SUITES) {
    if (!scripts.includes(script)) continue;
    const file = join(reportFolder(repo), report);
    if (!isRegularFileIn(repo, file))
      throw new Error(`\`npm run ${script}\` left no report.`);
    const names = read(JSON.parse(readFileSync(file, "utf8")));
    if (names.length > 0) skipped.set(script, names);
  }
  return skipped;
}

/** Returns what is skipped in `after` but not in `before`. Each earlier test counts only once. */
export function findNewlySkipped(
  before: SkippedTests,
  after: SkippedTests,
): string[] {
  return [...after].flatMap(([script, names]) => {
    const known = [...(before.get(script) ?? [])];
    return names.filter((name) => {
      const index = known.indexOf(name);
      if (index !== -1) known.splice(index, 1);
      return index === -1;
    });
  });
}
