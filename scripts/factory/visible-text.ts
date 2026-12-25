// Reduces a ticket's text to what a human reading it on GitHub sees. What GitHub certainly hides
// is removed. Deciding the rest takes GitHub's own Markdown parser: such a text is refused, with
// the line. In doubt, this file takes text for hidden, never for shown.

/** A place that GitHub may not show. The reason completes "Line 3 of the body ...". */
export type HiddenText = { line: number; reason: string };

/** Marks for removed comments; private characters, so they are removed with the invisible ones. */
const COMMENT = "\uE000";
const COMMENT_WITH_EMPTY_LINE = "\uE001";
const REMOVED_NEWLINE = "\uE002";
/** Takes the place of code while a paragraph is searched. */
const CODE = "\uE003";

const COMMENTS = /<!--(?:-?>|[\s\S]*?-->)/g;

const removeInvisibleCharacters = (text: string) =>
  text.replaceAll(
    /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Co}\p{Zl}\p{Zp}\u2800]|(?![\n\t])\p{Cc}/gu,
    "",
  );

/** For titles, which are no Markdown: GitHub shows them as they are, except for these. */
export const visibleTitle = (title: string): string =>
  removeInvisibleCharacters(removeComments(normalize(title)));

const normalize = (text: string) =>
  text.replaceAll(/\r\n?/g, "\n").replaceAll(/[\uE000-\uE003]/g, "\uF8FF");

/**
 * Also removes comments in code blocks, where GitHub does show them: a mistake about where a block
 * ends would let hidden text through.
 */
function removeComments(text: string): string {
  return (
    text
      // Before the invisible characters: "<!--" with one inside is no comment, but visible.
      .replaceAll(
        COMMENTS,
        (comment) =>
          (/\n[ \t]*\n/.test(comment) ? COMMENT_WITH_EMPTY_LINE : COMMENT) +
          REMOVED_NEWLINE.repeat(comment.split("\n").length - 1),
      )
      // At the start of a line, also in a quote or list, an unclosed comment hides all that follows.
      .replace(/^(?:[ \t>*+-]|\d+[.)])*<!--[\s\S]*/m, "")
  );
}

/** Removes what GitHub does not show from a body. If there is hidden text, ignore the text. */
export function visibleBody(body: string): {
  text: string;
  /** The first place that GitHub may not show. */
  hidden?: HiddenText;
} {
  const normalized = normalize(body);
  const hidden = findCodeInComments(normalized);
  const blocks = splitIntoBlocks(removeComments(normalized));
  const prose = blocks
    .filter(({ isCode }) => !isCode)
    .map(({ lines }) => maskCode(lines.join("\n")))
    .join("\n\n");

  let line = 1;
  let wasRemoved = false;
  const visible: string[] = [];
  for (const block of blocks) {
    const text = block.lines.join("\n");
    const problems: Problem[] = block.problem
      ? [{ index: 0, reason: block.problem }]
      : [];
    const shown = block.isCode ? text : readProse(text, prose, problems);
    for (const { index, reason } of problems)
      hidden.push({ line: line + countLines(text.slice(0, index)), reason });
    line += countLines(text) + 1;
    // With a removed paragraph goes the empty line after it.
    if (shown !== undefined && !(wasRemoved && isEmpty(shown)))
      visible.push(shown);
    wasRemoved = shown === undefined;
  }
  const [first] = hidden.toSorted((a, b) => a.line - b.line);
  return {
    text: removeInvisibleCharacters(visible.join("\n")),
    ...(first ? { hidden: first } : {}),
  };
}

/** Where GitHub sees no comment, or shows it, the marks in it may begin or end code. */
const findCodeInComments = (text: string): HiddenText[] =>
  [...text.matchAll(COMMENTS)]
    .filter(([comment]) => /`|~~~/.test(comment))
    .map(({ index }) => ({
      line: countLines(text.slice(0, index)) + 1,
      reason: "has an HTML comment that contains the marks of code",
    }));

const countLines = (text: string) => text.split(/[\n\uE002]/).length - 1;

/** A code block, or the lines up to an empty line or code block; an empty line is its own block. */
type Block = { lines: string[]; isCode: boolean; problem?: string };

const isEmpty = (line: string | undefined) => !line || /^[ \t]*$/.test(line);
const FENCE = /^( *)(`{3,}|~{3,})(.*)$/;
/** What GitHub draws instead of showing the source, which can contain notes. */
const DRAWN = /^(?:mermaid|math|geojson|topojson|stl)$/i;

function splitIntoBlocks(text: string): Block[] {
  const lines = text.split("\n");
  const blocks: Block[] = [];
  let prose: string[] = [];
  const endProse = () => {
    if (prose.length > 0) blocks.push({ lines: prose, isCode: false });
    prose = [];
  };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? "";
    if (isEmpty(line)) {
      endProse();
      blocks.push({ lines: [line], isCode: false });
      continue;
    }
    if (!isFence(line)) {
      prose.push(line);
      continue;
    }
    const block = readCodeBlock(lines, index, prose);
    endProse();
    blocks.push(block);
    index += block.lines.length - 1;
  }
  endProse();
  return blocks;
}

/** Also finds the marks behind a tab or a list mark, which `readCodeBlock` does not accept. */
function isFence(line: string): boolean {
  const [, marks = "", info = ""] =
    /^(?:[ \t]|(?:[-*+]|\d+[.)])[ \t])*(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
  return marks !== "" && !(marks.startsWith("`") && info.includes("`"));
}

function readCodeBlock(
  lines: string[],
  start: number,
  proseBefore: string[],
): Block {
  const [, indent = "", marks = "", info = ""] =
    FENCE.exec(lines[start] ?? "") ?? [];
  const refuse = (problem: string): Block => ({
    lines: [lines[start] ?? ""],
    isCode: true,
    problem,
  });
  if (!marks)
    return refuse(
      "begins a code block behind a list mark or a tab; put it on its own line, indented with spaces",
    );
  if (proseBefore.some((line) => HTML_LINE.test(line)))
    return refuse("begins a code block right after HTML; add an empty line");
  if (indent.length > 3 && proseBefore.length > 0)
    return refuse(
      "begins an indented code block right after a text; add an empty line",
    );
  const language = info.trim();
  if (!/^[\w+#.-]*$/.test(language))
    return refuse("has more than a language at the start of a code block");
  if (DRAWN.test(language))
    return refuse("begins a drawing, whose source GitHub does not show");

  for (let index = start + 1; index < lines.length; index++) {
    const line = lines[index] ?? "";
    if (isEmpty(line)) continue;
    const width = indentOf(line);
    const closing = /^[ \t]*(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1] ?? "";
    const closes = closing.startsWith(marks);
    if (closes && width === indent.length)
      return { lines: lines.slice(start, index + 1), isCode: true };
    // A list may end here, and the code block with it; or the block ends without looking so.
    if (width < indent.length || (closes && width <= indent.length + 3)) break;
  }
  return refuse(
    "begins a code block without a clear end; indent the block and its end like its beginning",
  );
}

function indentOf(line: string): number {
  let width = 0;
  for (const character of line)
    if (character === " ") width++;
    else if (character === "\t") width += 4 - (width % 4);
    else break;
  return width;
}

/** A line that may begin a block of HTML, in which Markdown such as code has no meaning. */
const HTML_LINE = /^(?:[ \t>*+-]|\d+[.)])*[<\uE000\uE001]/;

/**
 * Replaces code by a character that nothing searches for. Only where it is certainly code: if the
 * paragraph has anything that could change where code begins and ends, nothing is replaced.
 */
function maskCode(paragraph: string): string {
  const lines = paragraph.split("\n");
  if (
    paragraph.includes(COMMENT_WITH_EMPTY_LINE) ||
    /\\`/.test(paragraph) ||
    lines.some((line) => HTML_LINE.test(line))
  )
    return paragraph;
  const masked: string[] = [];
  for (const line of lines) {
    const text = line.replaceAll(
      /(?<!`)(`+)(?!`)(.*?)(?<!`)\1(?!`)/g,
      (code: string, _marks, content: string) =>
        // In a table, this ends the cell and not the code.
        content.includes("|") ? code : CODE.repeat(code.length),
    );
    if (text.includes("`")) return paragraph;
    masked.push(text);
  }
  return masked.join("\n");
}

const LIST_OR_QUOTE = String.raw`(?:[ \t>*+-]|\d+[.)])*`;
const TAGS =
  "details|summary|br|hr|kbd|sub|sup|b|i|strong|em|ins|del|h[1-6]|p|ul|ol|li|blockquote";
const HIDING: [pattern: RegExp, reason: string][] = [
  [
    new RegExp(
      String.raw`<(?=[a-z/!?])(?!/?(?:${TAGS})[ \t]*/?>)(?!(?:https?://|mailto:)[^\s<>${"`"}]*>)`,
      "gi",
    ),
    "has HTML that GitHub may not show; if it is code, put it in backticks",
  ],
  [
    new RegExp(
      String.raw`(?<=^|\n)${LIST_OR_QUOTE}\[(?:[^\[\]\\]|\\[\s\S])*\]:`,
      "g",
    ),
    "has a link definition or footnote that GitHub may not show; write the link or note into the text",
  ],
  [
    // An address may contain brackets in pairs; if they are nested, this takes no chances.
    /\]\(\s*(?:(?:\\\S|[^\s()\\]|\((?:\\\S|[^\s()\\])*\))+\s+["'(]|[^\s()]*\([^\s()]*\()/g,
    "has a link with a title, which GitHub does not show",
  ],
  [/\]\(\s*</g, "has a link whose address is in angle brackets"],
  [/(?<!!)\[\s*\]\(/g, "has a link without a text, which GitHub does not show"],
  [/!\[(?!\uE003*\])/g, "has an image whose text cannot be removed reliably"],
];

type Problem = { index: number; reason: string };

const DEFINITION = new RegExp(
  String.raw`^\[(?!\^)([^\[\]\\]+)\]:[ \t]+(\S+)([ \t]+(?:"[^"]*"|'[^']*'|\([^()]*\)))?[ \t]*$`,
);

/** GitHub's tag for a pasted image, whose size and address are harmless. */
const PASTED_IMAGE =
  /<img(?:[ \t]+(?:(?:width|height)="\d+"|alt="[^"<>`]*"|src="https:\/\/[^"\s<>`]*"))+[ \t]*\/?>/g;

/** Returns nothing if GitHub shows nothing of the paragraph. */
function readProse(
  text: string,
  allProse: string,
  problems: Problem[],
): string | undefined {
  const lines = text.split("\n");
  if (lines.every((line) => DEFINITION.test(line))) {
    const used = lines.filter((line) => isUsed(line, allProse));
    if (used.every((line) => isPlainDefinition(line, allProse)))
      return used.length > 0 ? used.join("\n") : undefined;
  }

  // As long as the text, so that a place in one is the same place in the other.
  let searched = maskCode(text);
  const cuts: { start: number; end: number }[] = [];
  const mask = (start: number, end: number) => {
    searched =
      searched.slice(0, start) + CODE.repeat(end - start) + searched.slice(end);
  };
  for (const { index, 1: alt = "" } of searched.matchAll(
    /!\[([^[\]<]*)\]\(/g,
  )) {
    const start = index + "![".length;
    cuts.push({ start, end: start + alt.length });
    mask(start, start + alt.length);
  }
  for (const { index, 0: tag } of searched.matchAll(PASTED_IMAGE)) {
    for (const { index: at, 0: alt } of tag.matchAll(/[ \t]+alt="[^"]*"/g))
      cuts.push({ start: index + at, end: index + at + alt.length });
    mask(index, index + tag.length);
  }
  for (const [pattern, reason] of HIDING)
    for (const { index } of searched.matchAll(pattern))
      problems.push({ index, reason });

  let visible = text;
  for (const { start, end } of cuts.toSorted((a, b) => b.start - a.start))
    visible = visible.slice(0, start) + visible.slice(end);
  return visible;
}

function isUsed(definition: string, allProse: string): boolean {
  const label = DEFINITION.exec(definition)?.[1] ?? "";
  return allProse
    .toLowerCase()
    .split(`[${label.toLowerCase()}]`)
    .slice(1)
    .some((after) => !after.startsWith(":"));
}

/** Nothing about it is hidden: it has no title, and no other one takes its place. */
function isPlainDefinition(definition: string, allProse: string): boolean {
  const [, label = "", address = "", title] = DEFINITION.exec(definition) ?? [];
  const start = `[${label.toLowerCase()}]:`;
  return (
    !title &&
    /^https?:\/\//.test(address) &&
    allProse.toLowerCase().split(start).length === 2
  );
}
