// Reads a ticket, its comments and its parent, and decides which text may reach the agent
// (ADR 0005): text that a trusted author wrote and last edited, as it was when the label was
// applied. If it cannot be determined who edited a text, it is not trusted.
import { readLabelEvent, TRIGGER_LABEL } from "./actions.ts";
import type { GitHub } from "./github.ts";
import type { Actor, TrustedAuthors } from "./trusted-authors.ts";
import { visibleBody, visibleTitle } from "./visible-text.ts";

/** What tickets and comments have in common. `editor` and `lastEditedAt` are about the body only. */
type Text = {
  author: Actor;
  createdAt: string;
  editor: Actor;
  lastEditedAt: string | null;
  body: string;
};
const TEXT =
  "author { type: __typename login } createdAt editor { type: __typename login } lastEditedAt body";

type Rename = { createdAt: string; actor: Actor };
type Parent = Text & {
  number: number;
  title: string;
  timelineItems: { nodes: Rename[] };
};
type Ticket = Text & { title: string; parent: Parent | null };
const TICKET = `${TEXT} title parent {
  number title ${TEXT}
  timelineItems(last: 1, itemTypes: [RENAMED_TITLE_EVENT]) {
    nodes { ... on RenamedTitleEvent { createdAt actor { type: __typename login } } }
  }
}`;

/** One saved version of a body. Despite its name, `diff` is the whole text. */
type Edit = { editedAt: string; editor: Actor; diff: string | null };
const EDITS =
  "userContentEdits(PAGE) { nodes { editedAt editor { type: __typename login } diff } }";

type TicketEvent =
  | (Rename & {
      type: "RenamedTitleEvent";
      previousTitle: string;
      currentTitle: string;
    })
  | (Rename & { type: "LabeledEvent"; label: { name: string } });
const EVENTS = `timelineItems(PAGE, itemTypes: [RENAMED_TITLE_EVENT, LABELED_EVENT]) {
  nodes {
    type: __typename
    ... on RenamedTitleEvent { createdAt actor { type: __typename login } previousTitle currentTitle }
    ... on LabeledEvent { createdAt actor { type: __typename login } label { name } }
  }
}`;

const COMMENTS = `comments(PAGE) { nodes { ${TEXT} } }`;

/** A title or body at one point of its history. */
type Version = { since: string; by: Actor; text: string | null };

/** Compares times, which GitHub gives in whole seconds. */
const isBefore = (a: string, b: string) => Date.parse(a) < Date.parse(b);

/**
 * GitHub creates the run just after the label. The difference allows for clocks that are not in
 * step; nobody removes the label and applies it again in that time.
 */
const CLOCK_TOLERANCE_MS = 5000;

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

function bodyVersions(ticket: Ticket, edits: Edit[]): Version[] {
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

function titleVersions(ticket: Ticket, events: TicketEvent[]): Version[] {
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
 * Checks that the text in the label event is by a trusted author. It must be the version from
 * before the label. For a version from the same second, the order is unknown: it may be the
 * labelled one, but then every version in question has to be trusted.
 */
function isTrustedVersion(
  labelledText: string,
  versions: Version[],
  labelledAt: string,
  trusted: TrustedAuthors,
): boolean {
  const before = versions.findLast(({ since }) => isBefore(since, labelledAt));
  const candidates = versions.filter(
    (version) =>
      version === before ||
      Date.parse(version.since) === Date.parse(labelledAt),
  );
  return (
    candidates.every(({ by }) => trusted.includes(by)) &&
    candidates.some(({ text }) => text === labelledText)
  );
}

/** For texts that are read now: they must not have changed since the label. */
function isTrustedSinceLabel(
  text: Text,
  labelledAt: string,
  trusted: TrustedAuthors,
): boolean {
  return (
    trusted.includes(text.author) &&
    isBefore(text.createdAt, labelledAt) &&
    (text.lastEditedAt === null
      ? text.editor === null
      : trusted.includes(text.editor) &&
        isBefore(text.lastEditedAt, labelledAt))
  );
}

function isTrustedParent(
  parent: Parent,
  labelledAt: string,
  trusted: TrustedAuthors,
): boolean {
  return (
    isTrustedSinceLabel(parent, labelledAt, trusted) &&
    parent.timelineItems.nodes.every(
      ({ createdAt, actor }) =>
        trusted.includes(actor) && isBefore(createdAt, labelledAt),
    )
  );
}

const asMarkdown = (title: string, body: string) =>
  `# ${visibleTitle(title)}\n\n${body}\n`;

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
): Promise<TrustedText> {
  const { issue, sender } = readLabelEvent();
  const labelledBody = issue.body ?? "";
  // In this order: an edit made in between then shows up in the edits and events.
  const ticket = await github.queryTicket<Ticket>(issue.number, TICKET);
  const edits = await github.queryTicketList<Edit>(
    issue.number,
    "Edits",
    EDITS,
  );
  const events = await github.queryTicketList<TicketEvent>(
    issue.number,
    "Events",
    EVENTS,
  );

  const labelledAt = findLabelTime(
    events,
    await github.runCreatedAt(),
    sender.login,
  );
  if (!labelledAt)
    return {
      refusals: ["It cannot be determined when the label was applied."],
      ticket: "",
    };

  const refusals: string[] = [];
  if (!trusted.includes(ticket.author))
    refusals.push("The ticket was not written by a trusted author.");
  for (const [part, text, versions] of [
    ["title", issue.title, titleVersions(ticket, events)],
    ["body", labelledBody, bodyVersions(ticket, edits)],
  ] as const)
    if (!isTrustedVersion(text, versions, labelledAt, trusted))
      refusals.push(
        `The ticket's ${part} was not last edited by a trusted author, or it changed while the label was applied.`,
      );
  const { parent } = ticket;
  if (parent && !isTrustedParent(parent, labelledAt, trusted))
    refusals.push(
      `The parent ticket #${parent.number} was not written and last edited by a trusted author before the label was applied.`,
    );

  const comments = await github.queryTicketList<Text>(
    issue.number,
    "Comments",
    COMMENTS,
  );
  const trustedComments = comments.filter((comment) =>
    isTrustedSinceLabel(comment, labelledAt, trusted),
  );
  console.log(
    `The agent gets ${trustedComments.length} of ${comments.length} comments; the others are not trusted or changed after the label.`,
  );

  /** Refuses a text if GitHub may hide a part of it from the human who approved it. */
  const readBody = (body: string, name: string) => {
    const { text, hidden } = visibleBody(body);
    if (hidden)
      refusals.push(`Line ${hidden.line} of ${name} ${hidden.reason}.`);
    return text.trim();
  };
  return {
    refusals,
    ticket: [
      asMarkdown(issue.title, readBody(labelledBody, "the ticket's body")),
      ...trustedComments.map(
        ({ createdAt, body }) =>
          `\n## Comment from ${createdAt}\n\n${readBody(body, `the comment from ${createdAt}`)}\n`,
      ),
    ].join(""),
    ...(parent
      ? {
          parent: asMarkdown(
            parent.title,
            readBody(
              parent.body,
              `the body of the parent ticket #${parent.number}`,
            ),
          ),
        }
      : {}),
  };
}
