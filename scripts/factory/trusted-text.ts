// Reads a ticket, its comments and its parent, and decides which text may reach the agent
// (ADR 0005): text that a trusted author wrote and last edited, as it was when the code owner approved
// it, with the label or, on their Mac, by confirming it (ADR 0007). If it cannot be determined who
// edited a text, it is not trusted. The exception is an Architecture Finding, which the factory's App
// writes: there, nobody else except trusted authors may ever have edited the title or body.
import { FINDING_LABEL, readLabelEvent, TRIGGER_LABEL } from "./actions.ts";
import type {
  GitHub,
  Edit,
  Parent,
  Text,
  Ticket,
  TicketEvent,
} from "./github.ts";
import {
  isFactoryApp,
  type Actor,
  type TrustedAuthors,
} from "./trusted-authors.ts";
import { visibleBody, visibleTitle, type HiddenText } from "./visible-text.ts";

/** A title or body at one point of its history. */
type Version = { since: string; by: Actor; text: string | null };

/** Compares times, which GitHub gives in whole seconds. */
const isBefore = (a: string, b: string) => Date.parse(a) < Date.parse(b);

/**
 * GitHub creates the run just after the label. The difference allows for clocks that are not in
 * step; nobody removes the label and applies it again in that time.
 */
const CLOCK_TOLERANCE_MS = 5000;

/** What the code owner approved, and when. */
export type Approval = {
  issue: { number: number; title: string; body: string | null };
  /** The time, from the ticket's events; missing if it cannot be determined. */
  findTime: (events: TicketEvent[]) => Promise<string | undefined>;
  /** Names the approval in a sentence that starts with "before" or "when". */
  name: string;
  /** When a change of the ticket was not approved; the end of a sentence. */
  unapprovedChange: string;
  /** Whether the ticket may be an Architecture Finding by the factory's App. */
  acceptsFindings: boolean;
};

export function approvalByLabel(github: GitHub): Approval {
  const { issue, sender } = readLabelEvent();
  return {
    issue,
    findTime: async (events) =>
      findLabelTime(events, await github.runCreatedAt(), sender.login),
    name: "the label was applied",
    unapprovedChange: "while the label was applied",
    acceptsFindings: true,
  };
}

const lastLabel = (events: TicketEvent[], name: string) =>
  events.findLast(
    (event) => event.type === "LabeledEvent" && event.label.name === name,
  );

/** When a label was last applied, and by whom does not matter. */
export const labelTime = (
  events: TicketEvent[],
  label: string,
): string | undefined => lastLabel(events, label)?.createdAt;

/**
 * For runs on the code owner's Mac by label. There is no event with the text as it was, so `ticket` is
 * the text of now, and the run is refused if it has changed since the label.
 */
export function approvalByMacLabel(
  number: number,
  ticket: Ticket,
  trusted: TrustedAuthors,
  { name, acceptsFindings }: { name: string; acceptsFindings: boolean },
): Approval {
  return {
    issue: { number, title: ticket.title, body: ticket.body },
    findTime: (events) => {
      const label = lastLabel(events, name);
      return Promise.resolve(
        label && trusted.includes(label.actor) ? label.createdAt : undefined,
      );
    },
    name: `a trusted author applied the label \`${name}\``,
    unapprovedChange: "after the label was applied",
    acceptsFindings,
  };
}

/** When the label of this run was applied. The label event does not contain it. */
function findLabelTime(
  events: TicketEvent[],
  runCreatedAt: string,
  sender: string,
): string | undefined {
  const latest = Date.parse(runCreatedAt) + CLOCK_TOLERANCE_MS;
  const label = events.findLast(
    (event) =>
      event.type === "LabeledEvent" &&
      event.label.name === TRIGGER_LABEL &&
      Date.parse(event.createdAt) <= latest,
  );
  return label?.actor?.login === sender ? label.createdAt : undefined;
}

function bodyVersions(ticket: Text, edits: Edit[]): Version[] {
  // Once a body was edited, the edits include its first version. They are listed newest first.
  if (edits.length > 0)
    return edits
      .map(({ editedAt, editor, diff }) => ({
        since: editedAt,
        by: editor,
        text: diff,
      }))
      .toReversed();
  if (ticket.lastEditedAt) return [];
  return [{ since: ticket.createdAt, by: ticket.author, text: ticket.body }];
}

function titleVersions(
  ticket: Text & { title: string },
  events: TicketEvent[],
): Version[] {
  const renames = events.filter((event) => event.type === "RenamedTitleEvent");
  return [
    {
      since: ticket.createdAt,
      by: ticket.author,
      text: renames[0]?.previousTitle ?? ticket.title,
    },
    ...renames.map(({ createdAt, actor, currentTitle }) => ({
      since: createdAt,
      by: actor,
      text: currentTitle,
    })),
  ];
}

/**
 * Checks that the approved text is by a trusted author. It must be the version from before the
 * approval. For a version from the same second, the order is unknown: it may be the approved one, but
 * then every version in question has to be trusted.
 */
function isTrustedVersion(
  approvedText: string,
  versions: Version[],
  approvedAt: string,
  trusted: TrustedAuthors,
): boolean {
  const before = versions.findLast(({ since }) => isBefore(since, approvedAt));
  const candidates = versions.filter(
    (version) =>
      version === before ||
      Date.parse(version.since) === Date.parse(approvedAt),
  );
  return (
    candidates.every(({ by }) => trusted.includes(by)) &&
    candidates.some(({ text }) => text === approvedText)
  );
}

/** For Architecture Findings: whether all versions up to the approval are by the factory or trusted. */
const isHistoryBy = (
  writers: TrustedAuthors,
  versions: Version[],
  approvedAt: string,
): boolean =>
  versions.every(
    ({ since, by }) => isBefore(approvedAt, since) || writers.includes(by),
  );

/** Who may have written an Architecture Finding. */
const findingWriters = (trusted: TrustedAuthors): TrustedAuthors => ({
  includes: (actor) => isFactoryApp(actor) || trusted.includes(actor),
});

/**
 * Whether only the factory and trusted authors ever edited a finding. An edit that is not in the history
 * counts as one by somebody else.
 */
export function isTrustedFinding(
  finding: Text & { title: string },
  { edits, events }: { edits: Edit[]; events: TicketEvent[] },
  trusted: TrustedAuthors,
): boolean {
  const writers = findingWriters(trusted);
  const isTrustedPart = (text: string, versions: Version[]) =>
    versions.every(({ by }) => writers.includes(by)) &&
    versions.some((version) => version.text === text);
  return (
    isFactoryApp(finding.author) &&
    isTrustedPart(finding.title, titleVersions(finding, events)) &&
    isTrustedPart(finding.body, bodyVersions(finding, edits))
  );
}

/** Why the title and body of the ticket itself are not trusted; one full sentence each. */
function findTextRefusals(
  { issue, unapprovedChange }: Approval,
  approvedAt: string,
  history: { ticket: Ticket; edits: Edit[]; events: TicketEvent[] },
  trusted: TrustedAuthors,
  isFinding: boolean,
): string[] {
  const { ticket, edits, events } = history;
  const writers = isFinding ? findingWriters(trusted) : trusted;

  const refusals: string[] = [];
  if (!writers.includes(ticket.author))
    refusals.push("The ticket was not written by a trusted author.");
  for (const [part, text, versions] of [
    ["title", issue.title, titleVersions(ticket, events)],
    ["body", issue.body ?? "", bodyVersions(ticket, edits)],
  ] as const) {
    if (isFinding && !isHistoryBy(writers, versions, approvedAt))
      refusals.push(
        `The ${part} of this Architecture Finding was edited by somebody who is neither the factory nor a trusted author. A later edit does not make up for that: copy what you want to keep into a ticket of your own.`,
      );
    else if (!isTrustedVersion(text, versions, approvedAt, writers))
      refusals.push(
        `The ticket's ${part} was not last edited by a trusted author, or it changed ${unapprovedChange}.`,
      );
  }
  return refusals;
}

/** Whether a trusted author wrote and last edited a text, as it is now. */
export const isTrustedText = (text: Text, trusted: TrustedAuthors): boolean =>
  trusted.includes(text.author) &&
  (text.lastEditedAt === null
    ? text.editor === null
    : trusted.includes(text.editor));

/** The same for a ticket, title included. */
export const isTrustedTicket = (
  ticket: Text & { events: TicketEvent[] },
  trusted: TrustedAuthors,
): boolean => {
  const rename = ticket.events.findLast(
    (event) => event.type === "RenamedTitleEvent",
  );
  return (
    isTrustedText(ticket, trusted) &&
    (!rename || trusted.includes(rename.actor))
  );
};

/** For texts that are read now: they must not have changed since the approval. */
function isTrustedSinceApproval(
  text: Text,
  approvedAt: string,
  trusted: TrustedAuthors,
): boolean {
  return (
    isTrustedText(text, trusted) &&
    isBefore(text.createdAt, approvedAt) &&
    (text.lastEditedAt === null || isBefore(text.lastEditedAt, approvedAt))
  );
}

function isTrustedParent(
  parent: Parent,
  approvedAt: string,
  trusted: TrustedAuthors,
): boolean {
  return (
    isTrustedSinceApproval(parent, approvedAt, trusted) &&
    parent.timelineItems.nodes.every(
      ({ createdAt, actor }) =>
        trusted.includes(actor) && isBefore(createdAt, approvedAt),
    )
  );
}

/**
 * A ticket as the agent that builds it gets it, as Markdown. If GitHub may hide a part of it from the human
 * who approves it, `hidden` says where: then no run may use it.
 */
export function readVisibleTicket(
  title: string,
  body: string,
): { text: string; hidden?: HiddenText } {
  const { text, ...rest } = visibleBody(body);
  return { text: `# ${visibleTitle(title)}\n\n${text.trim()}\n`, ...rest };
}

export type TrustedText = {
  /** Why the run must not go on; one full sentence each. If there are any, ignore the texts. */
  refusals: string[];
  /** The ticket and its trusted comments, as Markdown. */
  ticket: string;
  /** The direct parent, if there is one, as Markdown. */
  parent?: string;
};

export async function readTrustedText(
  github: GitHub,
  trusted: TrustedAuthors,
  approval: Approval,
): Promise<TrustedText> {
  const { issue } = approval;
  const approvedBody = issue.body ?? "";
  // In this order: an edit made in between then shows up in the edits and events.
  const ticket = await github.ticket(issue.number);
  const edits = await github.edits(issue.number);
  const events = await github.events(issue.number);

  const approvedAt = await approval.findTime(events);
  if (!approvedAt)
    return {
      refusals: [`It cannot be determined when ${approval.name}.`],
      ticket: "",
    };

  const refusals = findTextRefusals(
    approval,
    approvedAt,
    { ticket, edits, events },
    trusted,
    approval.acceptsFindings &&
      isFactoryApp(ticket.author) &&
      (await github.labels(issue.number)).includes(FINDING_LABEL),
  );
  const { parent } = ticket;
  if (parent && !isTrustedParent(parent, approvedAt, trusted))
    refusals.push(
      `The parent ticket #${parent.number} was not written and last edited by a trusted author before ${approval.name}.`,
    );

  const comments = await github.comments(issue.number);
  const trustedComments = comments.filter((comment) =>
    isTrustedSinceApproval(comment, approvedAt, trusted),
  );
  console.log(
    `The agent gets ${trustedComments.length} of ${comments.length} comments; the others are not trusted or changed later.`,
  );

  /** Refuses a text if GitHub may hide a part of it from the human who approved it. */
  const accept = (
    { text, hidden }: { text: string; hidden?: HiddenText },
    name: string,
  ) => {
    if (hidden)
      refusals.push(`Line ${hidden.line} of ${name} ${hidden.reason}.`);
    return text;
  };
  return {
    refusals,
    ticket: [
      accept(readVisibleTicket(issue.title, approvedBody), "the ticket's body"),
      ...trustedComments.map(
        ({ createdAt, body }) =>
          `\n## Comment from ${createdAt}\n\n${accept(visibleBody(body), `the comment from ${createdAt}`).trim()}\n`,
      ),
    ].join(""),
    ...(parent
      ? {
          parent: accept(
            readVisibleTicket(parent.title, parent.body),
            `the body of the parent ticket #${parent.number}`,
          ),
        }
      : {}),
  };
}
