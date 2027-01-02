// What an Architecture Scan knows about earlier findings and planned work, and what follows from it.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import type { Factory } from "./support/factory.ts";
import {
  APP,
  at,
  FINDING_LABEL,
  MAC_IMPLEMENT_LABEL,
  SCAN_LABEL,
  TRUSTED_AUTHOR,
  type Ticket,
} from "./support/github.ts";
import { finding, scan } from "./support/scanning.ts";

vi.setConfig({ testTimeout: 60_000 });

/** The body of a finding as the factory files it, as far as it matters here. */
const bodyOf = (file: string, problem = "Callers repeat the order.") =>
  `Found by the Architecture Scan #5.\n\n**Strength:** Strong\n\n## Files\n\n- \`${file}\`\n- \`src/main.ts\`\n\n## Problem\n\n${problem}\n`;

/** Adds a ticket that the factory filed as a finding in an earlier scan. */
function addFinding(
  { github }: Factory,
  number: number,
  more: Partial<Ticket> = {},
) {
  github.tickets.set(number, {
    number,
    title: `Finding ${number}`,
    body: bodyOf(`src/part-${number}.ts`),
    author: APP,
    ...more,
  });
  github.labels.set(number, [FINDING_LABEL, "needs-triage"]);
}

/** An edit of a ticket or comment. */
const edit = (time: string, by: string | null, body: string) => ({
  at: at(time),
  by,
  body,
});

/** A finding that the agent says is an old one again. */
const back = (title: string, oldFinding: string) =>
  finding(title, { oldFinding });

/** A label that the code owner applied. */
const label = (name: string, time = "10:30") => ({
  at: at(time),
  by: TRUSTED_AUTHOR,
  label: name,
});

/** What the agent was given in a folder: the lines of the index, and the full texts by file name. */
function readInput(agentDir: string, name: string) {
  const folder = join(agentDir, "input", name);
  const texts = Object.fromEntries(
    readdirSync(folder).map((file) => [
      file,
      readFileSync(join(folder, file), "utf8"),
    ]),
  );
  const { "index.md": index = "", ...others } = texts;
  return {
    lines: index.split("\n").filter((line) => line.startsWith("- #")),
    texts: others,
    everything: Object.values(texts).join("\n"),
  };
}

test("the agent gets all earlier findings with their state and the reason for a rejection", async () => {
  const { agentDir } = await scan({
    prepare(factory) {
      addFinding(factory, 10);
      addFinding(factory, 11, {
        closedAs: "not_planned",
        comments: [
          { body: "Too early to say.", createdAt: at("10:30") },
          { body: "The order is meant\nto differ.", createdAt: at("11:00") },
          { body: "Thanks for all.", createdAt: at("11:30") },
        ],
        closedAt: at("11:00"),
      });
      addFinding(factory, 12, { closedAs: "duplicate" });
      addFinding(factory, 13, { closedAs: "completed" });
      // Was rejected before.
      addFinding(factory, 14, { reopened: true });
    },
  });

  const { lines, texts } = readInput(agentDir, "findings");
  expect(lines).toEqual([
    "- #10 | open | Finding 10 | files: src/part-10.ts, src/main.ts",
    "- #11 | rejected | Finding 11 | files: src/part-11.ts, src/main.ts | reason: The order is meant to differ.",
    "- #12 | rejected | Finding 12 | files: src/part-12.ts, src/main.ts",
    "- #13 | done | Finding 13 | files: src/part-13.ts, src/main.ts",
    "- #14 | open | Finding 14 | files: src/part-14.ts, src/main.ts",
  ]);
  expect(Object.keys(texts)).toHaveLength(5);
  expect(texts["11.md"]).toContain("# Finding 11");
  expect(texts["11.md"]).toContain("Callers repeat the order.");
  expect(texts["11.md"]).toContain("The order is meant\nto differ.");
});

test("of findings, no text by strangers reaches the agent", async () => {
  const { agentDir } = await scan({
    prepare(factory) {
      addFinding(factory, 10, {
        edits: [edit("10:30", "stranger", bodyOf("src/evil.ts", "Evil."))],
      });
      // The owner's later edit may have kept something.
      addFinding(factory, 11, {
        edits: [
          edit("10:30", "stranger", "Evil."),
          edit("10:40", TRUSTED_AUTHOR, "Evil, kept."),
        ],
      });
      addFinding(factory, 12, {
        renames: [{ at: at("10:30"), by: "stranger", title: "Evil" }],
      });
      addFinding(factory, 13, {
        edits: [edit("10:30", null, "Evil.")],
        editsUnknown: true,
      });
      addFinding(factory, 14, {
        edits: [edit("10:30", TRUSTED_AUTHOR, bodyOf("src/corrected.ts"))],
        renames: [{ at: at("10:30"), by: TRUSTED_AUTHOR, title: "Corrected" }],
      });
      addFinding(factory, 15, {
        closedAs: "not_planned",
        comments: [
          { body: "It is fine as it is.", createdAt: at("11:00") },
          { body: "Evil.", createdAt: at("11:10"), author: "stranger" },
          { body: "Evil.", createdAt: at("11:11"), author: APP },
          {
            body: "Good.",
            createdAt: at("11:12"),
            edits: [edit("11:20", "stranger", "Evil.")],
          },
        ],
      });
      // Only looks like a finding.
      addFinding(factory, 16, { author: "stranger", title: "Evil" });
    },
  });

  const { lines, texts, everything } = readInput(agentDir, "findings");
  const withheld =
    "text withheld, because somebody else than the factory or a trusted author edited it";
  expect(lines).toEqual([
    `- #10 | open | ${withheld}`,
    `- #11 | open | ${withheld}`,
    `- #12 | open | ${withheld}`,
    `- #13 | open | ${withheld}`,
    "- #14 | open | Corrected | files: src/corrected.ts, src/main.ts",
    "- #15 | rejected | Finding 15 | files: src/part-15.ts, src/main.ts | reason: It is fine as it is.",
  ]);
  expect(Object.keys(texts)).toEqual(["14.md", "15.md"]);
  expect(everything).not.toMatch(/evil/i);
});

test("the agent gets the open tickets by trusted authors, without findings and scans", async () => {
  const { agentDir } = await scan({
    prepare(factory) {
      const { tickets, labels } = factory.github;
      const add = (number: number, more: Partial<Ticket> = {}) =>
        tickets.set(number, {
          number,
          title: `Ticket ${number}`,
          body: `Plan ${number}.`,
          ...more,
        });
      addFinding(factory, 10);
      add(20, { comments: [{ body: "Evil.", author: "stranger" }] });
      add(21, { closedAs: "completed" });
      add(22, { author: "stranger", title: "Evil" });
      add(23, {
        edits: [{ at: at("11:00"), by: "stranger", body: "Evil." }],
      });
      add(24, {
        renames: [{ at: at("11:00"), by: "stranger", title: "Evil" }],
      });
      add(25, { author: APP, title: "Evil" });
      add(26, { body: "Shown.\n\n<!-- Evil. -->" });
      add(27, { body: "<!-- `Evil.` -->" });
      // An earlier scan, which failed and lost its label; and one that waits.
      add(28, {
        triggers: [
          label(SCAN_LABEL),
          label(MAC_IMPLEMENT_LABEL, "10:40"),
          label(MAC_IMPLEMENT_LABEL, "10:50"),
        ],
      });
      add(34, { triggers: [label(SCAN_LABEL)] });
      labels.set(34, [SCAN_LABEL]);
      add(33, {
        triggers: [label(MAC_IMPLEMENT_LABEL)],
        renames: [{ at: at("11:00"), by: TRUSTED_AUTHOR, title: "Renamed" }],
      });
    },
  });

  const { lines, texts, everything } = readInput(agentDir, "open-tickets");
  expect(lines).toEqual([
    "- #20 | Ticket 20",
    "- #26 | Ticket 26",
    "- #27 | Ticket 27",
    "- #33 | Renamed",
  ]);
  expect(texts["20.md"]).toBe("# Ticket 20\n\nPlan 20.\n");
  expect(texts["26.md"]).toContain("Shown.");
  expect(texts["27.md"]).toContain("GitHub may hide a part of it");
  expect(everything).not.toMatch(/evil/i);
});

test("the agent's prompt names both lists, which say so if they are empty", async () => {
  const { agentDir } = await scan();

  const prompt = readFileSync(join(agentDir, "input", "prompt.md"), "utf8");
  for (const name of ["findings", "open-tickets"]) {
    const index = join(agentDir, "input", name, "index.md");
    expect(prompt).toContain(`\`${index}\``);
    expect(readFileSync(index, "utf8")).toContain("There are none.");
  }
});

test("the agent gets more findings than GitHub lists on one page, and closed ones take no place", async () => {
  const { agentDir, filed } = await scan({
    scan: { findings: [finding("New")] },
    prepare(factory) {
      for (let number = 100; number <= 200; number++)
        addFinding(factory, number, { closedAs: "not_planned" });
    },
  });

  const { lines, texts } = readInput(agentDir, "findings");
  expect(lines).toHaveLength(101);
  expect(lines.at(-1)).toContain("#200 | rejected | Finding 200");
  expect(Object.keys(texts)).toHaveLength(101);
  expect(filed.at(-1)?.title).toBe("New");
});

/** Adds open findings. A stranger edited the first one. */
function addOpenFindings(factory: Factory, count: number) {
  for (let number = 10; number < 10 + count; number++)
    addFinding(factory, number);
  addFinding(factory, 10, {
    edits: [{ at: at("10:30"), by: "stranger", body: "Evil." }],
  });
}

test("with ten open findings, a scan is refused before its agent starts", async () => {
  const { comments, closedAs, agentDir, factory } = await scan({
    prepare: (started) => addOpenFindings(started, 10),
  });

  expect(comments).toHaveLength(1);
  expect(comments[0]).toContain("The factory refused this ticket");
  expect(comments[0]).toContain("10 Architecture Findings are open");
  expect(existsSync(agentDir)).toBe(false);
  expect(closedAs).toBeUndefined();
  expect(factory.github.labels.get(30)).toEqual(["ready-for-human"]);
});

test("with nine open findings, a scan files one and names the others", async () => {
  const { factory, comment, closedAs } = await scan({
    scan: { findings: ["One", "Two", "Three"].map((title) => finding(title)) },
    prepare: (started) => addOpenFindings(started, 9),
  });

  expect(factory.github.tickets.get(31)?.title).toBe("One");
  expect(factory.github.tickets.has(32)).toBe(false);
  expect(comment).toContain("filed 1 finding:\n\n- #31\n");
  expect(comment).toMatch(/Two: .*at most 10 .*open/);
  expect(comment).toMatch(/Three: .*at most 10 .*open/);
  expect(closedAs).toBe("completed");
});

test("the open findings are counted again just before filing", async () => {
  const { factory, comment, closedAs } = await scan({
    scan: { findings: [finding("One")] },
    prepare(started) {
      started.github.beforeToken = ({ issues }) => {
        // Only publish may write.
        if (issues === "write") addOpenFindings(started, 10);
      };
    },
  });

  expect(factory.github.tickets.has(31)).toBe(false);
  expect(comment).toContain("filed no findings");
  expect(comment).toMatch(/One: .*at most 10 .*open/);
  expect(closedAs).toBe("completed");
});

test("a finding that came back links to the old ticket, which has to be done", async () => {
  const { factory, comment } = await scan({
    scan: {
      findings: [
        back("Was rejected", "#11"),
        back("Is open", "#12"),
        back("Is no finding", "#30"),
        back("Came back", "#10"),
        finding("Is new"),
      ],
    },
    prepare(started) {
      addFinding(started, 10, { closedAs: "completed" });
      addFinding(started, 11, { closedAs: "not_planned" });
      addFinding(started, 12);
    },
  });

  const { tickets } = factory.github;
  expect(tickets.get(31)?.title).toBe("Came back");
  expect(tickets.get(31)?.body).toContain("came back: #10");
  expect(tickets.get(32)?.title).toBe("Is new");
  expect(tickets.get(32)?.body).not.toContain("came back");
  expect(comment).toMatch(/Was rejected: .*#11.* rejected/);
  expect(comment).toMatch(/Is open: .*#12.* open/);
  expect(comment).toMatch(/Is no finding: .*#30.* no Architecture Finding/);
});

/** An ADR that the agent suggests because of these findings. */
const adr = (title: string, ...rejected: string[]) => ({
  title,
  reason: "All were rejected to keep Missions apart.",
  rejected,
});

test("the comment suggests an ADR only for three findings that were really rejected", async () => {
  const { comment, closedAs } = await scan({
    scan: {
      adrSuggestions: [
        adr("Each Mission owns its rules", "#11", "#14", "#12", "#11", "#13"),
        adr("Names one twice", "#11", "#12", "#12"),
        adr("Names others", "#11", "#12", "#14", "#15", "#30", "#99"),
      ],
    },
    prepare(factory) {
      addFinding(factory, 11, { closedAs: "not_planned" });
      addFinding(factory, 12, { closedAs: "duplicate" });
      addFinding(factory, 13, { closedAs: "not_planned" });
      addFinding(factory, 14);
      addFinding(factory, 15, { closedAs: "completed" });
    },
  });

  expect(comment).toContain("### Suggested ADRs");
  expect(comment).toContain(
    "- Each Mission owns its rules: All were rejected to keep Missions apart. Rejected: #11, #12, #13\n",
  );
  expect(comment).not.toContain("Names one twice");
  expect(comment).not.toContain("Names others");
  expect(closedAs).toBe("completed");
});

test("fewer than three rejections are no reason for an ADR", async () => {
  const { comment, filed } = await scan({
    scan: {
      adrSuggestions: [
        { title: "Too early", reason: "Two.", rejected: ["#11", "#12"] },
      ],
    },
  });

  expect(comment).toContain("Outcome: **error**");
  expect(comment).not.toContain("Too early");
  expect(filed).toEqual([]);
});
