// What an Architecture Scan files can be built by the factory, or says why not.
import { expect, test, vi } from "vitest";
import {
  FINDING_LABEL,
  LABELLED_AT,
  MAC_IMPLEMENT_LABEL,
  TRUSTED_AUTHOR,
} from "./support/github.ts";
import { finding, scan } from "./support/scanning.ts";

vi.setConfig({ testTimeout: 60_000 });

test("findings that a run would refuse to build are left out and use up no place, and a filed one can be built", async () => {
  const { factory, program, filed, comment, closedAs } = await scan({
    scan: {
      findings: [
        finding("Draw it", {
          after: "```mermaid\nflowchart TD\n  a[Hidden] --> b\n```",
        }),
        finding("Return a promise", { solution: "Return Promise<string>." }),
        finding("Make a crate", { solution: "Then:\n\nAssets: supply-crate" }),
        finding("Make a door", { tests: "- **Assets**: a door" }),
        finding("Make a light", { problem: "&#65;ssets: light" }),
        finding("Assets: load them in one place"),
        finding("One", {
          problem: "It returns `Promise<string>`.",
          before: "Two loaders:\n\n```ts\nload<A>();\n```",
        }),
        finding("Two", { benefits: "The assets: one place loads them." }),
        finding("Three"),
      ],
    },
  });

  expect(filed.map(({ title }) => title)).toEqual(["One", "Two", "Three"]);
  expect(comment).toMatch(/Draw it: .*drawing/);
  expect(comment).toMatch(/Return a promise: .*HTML/);
  for (const title of [
    "Make a crate",
    "Make a door",
    "Make a light",
    "Assets: load them in one place",
  ])
    expect(comment).toMatch(new RegExp(`${title}: .*line .*\`Assets:\``));
  expect(closedAs).toBe("completed");

  const { github } = factory;
  const ticket = github.tickets.get(31);
  if (!ticket) throw new Error("Nothing was filed.");
  ticket.triggers = [
    { at: LABELLED_AT, by: TRUSTED_AUTHOR, label: MAC_IMPLEMENT_LABEL },
  ];
  github.labels.get(31)?.push(MAC_IMPLEMENT_LABEL);
  await vi.waitUntil(() => program.notifications().includes("#31"), {
    timeout: 50_000,
  });
  expect(github.pullRequests.map(({ head }) => head)).toEqual(["factory/31"]);
});

test("a finding that needs a human says why and gets `interactive-only`", async () => {
  const { factory, filed } = await scan({
    scan: {
      findings: [
        finding("Names protected files", {
          files: [
            "src/main.ts",
            "./vite.config.ts:12-20",
            "`src/CLAUDE.md`",
            "scripts/factory/",
          ],
        }),
        finding("Contradicts a decision", {
          interactiveOnly: ["Contradicts ADR 0009, because the engine waits."],
        }),
        finding("Can be built", { files: ["src/main.ts", "package.json"] }),
      ],
    },
  });

  const labels = filed.map(({ number }) => factory.github.labels.get(number));
  const usual = [FINDING_LABEL, "needs-triage"];
  expect(labels).toEqual([
    [...usual, "interactive-only"],
    [...usual, "interactive-only"],
    usual,
  ]);
  const [named, contradicting, buildable] = filed.map(({ body }) => body);
  expect(named).toMatch(/may not change `\.\/vite\.config\.ts:12-20`/);
  expect(named).toMatch(/may not change .*CLAUDE\.md/);
  expect(named).toMatch(/may not change `scripts\/factory\/`/);
  expect(named).not.toMatch(/may not change `src\/main/);
  expect(contradicting).toContain("`interactive-only`");
  expect(contradicting).toContain(
    "- Contradicts ADR 0009, because the engine waits.",
  );
  expect(buildable).not.toContain("interactive-only");
});

test("a finding that is only a first step mentions the rest", async () => {
  const { filed } = await scan({
    scan: {
      findings: [
        finding("Move the clock", {
          laterSteps: ["Move the sounds, too.", "Delete the old loop."],
        }),
        finding("Complete"),
      ],
    },
  });

  expect(filed[0]?.body).toMatch(
    /only a first step[^]*- Move the sounds, too\.\n- Delete the old loop\./,
  );
  expect(filed[1]?.body).not.toContain("first step");
});

test("a protected file that only the solution or the acceptance criteria name counts, too", async () => {
  const { factory, filed } = await scan({
    scan: {
      findings: [
        finding("In the solution", {
          files: ["src/main.ts", "./vite.config.ts"],
          solution:
            "Change `vite.config.ts` and ``.github/workflows/check.yml:12``, not `src/main.ts`.",
        }),
        finding("In the criteria", {
          acceptanceCriteria: [
            "The game behaves as before.",
            "`src/CLAUDE.md` names the module.",
          ],
        }),
        finding("Names none", {
          problem: "`vite.config.ts` is fine.",
          solution: "Run `npx tsc -p src/tsconfig.json`, and see CLAUDE.md.",
        }),
      ],
    },
  });

  expect(
    filed.map(({ number }) =>
      factory.github.labels.get(number)?.includes("interactive-only"),
    ),
  ).toEqual([true, true, false]);
  const [solution, criteria] = filed.map(({ body }) => body ?? "");
  // Each file once, as the finding names it first.
  expect(solution?.match(/may not change .*/g)).toEqual([
    "may not change `./vite.config.ts` (check settings).",
    "may not change `.github/workflows/check.yml:12` (protected path).",
  ]);
  expect(criteria).toMatch(/may not change .*CLAUDE\.md/);
});
