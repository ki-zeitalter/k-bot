// What an Architecture Scan knows about earlier findings and planned work. The tickets on GitHub are the
// only memory. The agent gets them as files: an index with one line per ticket, which is cheap to read,
// and the full texts beside it. No text by strangers gets into them (ADR 0005).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FINDING_LABEL, SCAN_LABEL } from "../actions.ts";
import type { GitHub, ListedTicket } from "../github.ts";
import { runFiles } from "../run-files.ts";
import { isFactoryApp, type TrustedAuthors } from "../trusted-authors.ts";
import {
  isTrustedFinding,
  isTrustedText,
  isTrustedTicket,
} from "../trusted-text.ts";
import { visibleBody, visibleTitle } from "../visible-text.ts";
import { readFiles } from "./report.ts";
import { MIN_REJECTED, type AdrSuggestion, type Finding } from "./result.ts";

export type FindingState = "open" | "done" | "rejected";

/** One ticket for the agent: its line in the index, and its full text if the agent may read it. */
type Entry = { number: number; line: string; text?: string };
export type KnownTickets = { findings: Entry[]; openTickets: Entry[] };

function stateOf({ state, stateReason }: ListedTicket): FindingState {
  if (state === "OPEN") return "open";
  return stateReason === "NOT_PLANNED" || stateReason === "DUPLICATE"
    ? "rejected"
    : "done";
}

/** All Architecture Findings, open and closed, whoever edited them since. */
async function listFindings(github: GitHub): Promise<ListedTicket[]> {
  const labelled = await github.tickets({ label: FINDING_LABEL });
  return labelled.filter(({ author }) => isFactoryApp(author));
}

/** What GitHub shows of a body. It may hide text that even its author does not know of. */
function readBody(body: string): string {
  const { text, hidden } = visibleBody(body);
  return hidden
    ? "(This text is not given to you, because GitHub may hide a part of it.)"
    : text.trim();
}

/** So many findings may be open at the same time. */
export const MAX_OPEN_FINDINGS = 10;

/** The states of all findings by their number, also of those whose text the agent does not get. */
export type FindingStates = Map<number, FindingState>;

export const readFindingStates = async (
  github: GitHub,
): Promise<FindingStates> =>
  new Map(
    (await listFindings(github)).map((ticket) => [
      ticket.number,
      stateOf(ticket),
    ]),
  );

export const countOpen = (states: FindingStates): number =>
  [...states.values()].filter((state) => state === "open").length;

/** Why there is no point in a scan now, if there are too many open findings. */
export async function findScanRefusals(github: GitHub): Promise<string[]> {
  const open = countOpen(await readFindingStates(github));
  return open < MAX_OPEN_FINDINGS
    ? []
    : [
        `${open} Architecture Findings are open, and there may be at most ${MAX_OPEN_FINDINGS}. Have some of them built, or close those that you do not want as "not planned".`,
      ];
}

/** Why a finding is a repeat by its own account: only one that was done can come back. */
export function findRepeat(
  { oldFinding }: Finding,
  states: FindingStates,
): string | undefined {
  if (oldFinding === "") return undefined;
  const state = states.get(Number(oldFinding.slice(1)));
  if (state === "done") return undefined;
  return state
    ? `The agent says that it is ${oldFinding} again, but that one is ${state}.`
    : `The agent says that it is ${oldFinding} again, but that is no Architecture Finding.`;
}

/**
 * The suggested ADRs with only the findings that were really rejected, each once. If too few remain, there
 * is no shared reason to settle, whatever the agent says.
 */
export const keepRejected = (
  suggestions: AdrSuggestion[],
  states: FindingStates,
): AdrSuggestion[] =>
  suggestions
    .map((suggestion) => ({
      ...suggestion,
      rejected: [...new Set(suggestion.rejected)].filter(
        (number) => states.get(Number(number.slice(1))) === "rejected",
      ),
    }))
    .filter(({ rejected }) => rejected.length >= MIN_REJECTED);

const asLine = (text: string) => text.replaceAll(/\s+/g, " ").trim();

/** Longer reasons are cut in the index. The full text has all of it. */
const MAX_REASON_LENGTH = 300;

function shorten(reason: string): string {
  const line = asLine(reason);
  return line.length > MAX_REASON_LENGTH
    ? `${line.slice(0, MAX_REASON_LENGTH).toWellFormed()}…`
    : line;
}

/** The last comment by a trusted author before the finding was closed, if there is one. */
async function findReason(
  github: GitHub,
  trusted: TrustedAuthors,
  { number, closedAt }: ListedTicket,
): Promise<string | undefined> {
  const comments = await github.comments(number);
  const last = comments.findLast(
    (comment) =>
      isTrustedText(comment, trusted) &&
      // A comment written while closing can have the same time.
      Date.parse(comment.createdAt) <= Date.parse(closedAt ?? ""),
  );
  return last && readBody(last.body);
}

const WITHHELD =
  "text withheld, because somebody else than the factory or a trusted author edited it";

async function describeFinding(
  github: GitHub,
  trusted: TrustedAuthors,
  ticket: ListedTicket,
): Promise<Entry> {
  const { number } = ticket;
  const state = stateOf(ticket);
  const reason =
    state === "rejected"
      ? await findReason(github, trusted, ticket)
      : undefined;
  const reasonPart = reason ? [`reason: ${shorten(reason)}`] : [];
  const isTrusted = isTrustedFinding(
    ticket,
    {
      edits: ticket.lastEditedAt ? await github.edits(number) : [],
      events: ticket.events,
    },
    trusted,
  );
  if (!isTrusted)
    return {
      number,
      line: [`#${number}`, state, WITHHELD, ...reasonPart].join(" | "),
    };

  const title = asLine(visibleTitle(ticket.title));
  const body = readBody(ticket.body);
  return {
    number,
    line: [
      `#${number}`,
      state,
      title,
      `files: ${readFiles(body).join(", ")}`,
      ...reasonPart,
    ].join(" | "),
    text: [
      `# ${title}`,
      `State: ${state}`,
      ...(reason ? [`## Why it was rejected\n\n${reason}`] : []),
      body,
    ].join("\n\n"),
  };
}

/** Whether a ticket ever started a scan. */
const isScan = ({ events }: ListedTicket) =>
  events.some(
    (event) => event.type === "LabeledEvent" && event.label.name === SCAN_LABEL,
  );

/** What is already planned. A scan's ticket plans nothing, also if the scan failed and lost its label. */
async function listOpenTickets(
  github: GitHub,
  trusted: TrustedAuthors,
): Promise<Entry[]> {
  // The factory is no trusted author, so its findings are not among them.
  return (await github.tickets({ state: "OPEN" }))
    .filter((ticket) => isTrustedTicket(ticket, trusted) && !isScan(ticket))
    .map(({ number, title, body }) => {
      const shown = asLine(visibleTitle(title));
      return {
        number,
        line: `#${number} | ${shown}`,
        text: `# ${shown}\n\n${readBody(body)}`,
      };
    });
}

export async function readKnownTickets(
  github: GitHub,
  trusted: TrustedAuthors,
): Promise<KnownTickets> {
  const findings: Entry[] = [];
  for (const ticket of await listFindings(github))
    findings.push(await describeFinding(github, trusted, ticket));
  const openTickets = await listOpenTickets(github, trusted);
  return { findings, openTickets };
}

function writeList(folder: string, heading: string, entries: Entry[]): void {
  mkdirSync(folder, { recursive: true });
  const lines = entries.map(({ line }) => `- ${line}`);
  writeFileSync(
    join(folder, "index.md"),
    `# ${heading}\n\n${lines.join("\n") || "There are none."}\n`,
  );
  for (const { number, text } of entries)
    if (text !== undefined)
      writeFileSync(join(folder, `${number}.md`), `${text}\n`);
}

/** Writes the files for the agent. */
export function writeKnownTickets(known: KnownTickets): void {
  const files = runFiles();
  writeList(files.findings, "Earlier Architecture Findings", known.findings);
  writeList(files.openTickets, "Open tickets", known.openTickets);
}
