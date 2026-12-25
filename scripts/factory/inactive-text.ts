// Disables what GitHub acts on in text: mentions, which notify people, closing keywords, which close
// tickets when a PR is merged or a commit reaches `main`, and marks that skip the checks. An invisible character separates
// what GitHub looks for, so humans read the text unchanged.
//
// Keywords and forms of reference:
// https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue
// https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/autolinked-references-and-urls
// Marks that skip the checks:
// https://docs.github.com/en/actions/how-tos/manage-workflow-runs/skip-workflow-runs

const ZERO_WIDTH_SPACE = "\u200B";

/**
 * A URL, a complete email address, or any other `@`. GitHub sees no mention in an address, and
 * commit trailers such as `Co-Authored-By` need theirs.
 */
const AT_SIGNS =
  /(https?:\/\/\S+)|((?<![\w.+&;#%-])[a-z0-9](?:[\w.+-]*[a-z0-9])?@(?=[a-z0-9-]+\.[a-z0-9]))|@/gi;

const KEYWORD =
  /(?<![a-z0-9])(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)(?![a-z0-9])/giu;

/**
 * What can start a reference: `#1`, a link, a character reference such as `&num;`, `GH-1`, a URL or
 * `owner/repo#1`.
 */
const REFERENCE =
  /[#[&]|gh(?![a-z0-9])|https?:|www\.|[a-z0-9][\w.-]*\\?[/&]\S*#/iuy;

/** What may stand between a keyword and its reference: comments, tags, spaces and punctuation. */
const GAP = /<!--[\s\S]*?-->|<[^<>]*>|[^\p{L}\p{N}]/uy;

/** The start of `[skip ci]` and the like, and of the trailer `skip-checks: true`. */
const SKIP_MARK =
  /\[(?=\s*(?:(?:skip|no)\s+(?:ci|actions)|(?:ci|actions)\s+skip)\s*\])|\bskip(?=-checks\s*:)/gi;

/** Far more than GitHub allows between them. Text with a longer gap is treated as a reference. */
const MAX_GAP = 2000;

function isBeforeReference(text: string, start: number): boolean {
  const next = text.slice(start, start + MAX_GAP);
  let position = 0;
  while (position < next.length) {
    REFERENCE.lastIndex = position;
    if (REFERENCE.test(next)) return true;
    GAP.lastIndex = position;
    if (!GAP.test(next)) return false;
    position = GAP.lastIndex;
  }
  return next.length === MAX_GAP;
}

/** Character references in Markdown that stand for a letter, a digit or `@`. */
const CHARACTER_REFERENCE = /&(?:#(\d+)|#x([0-9a-f]+)|commat);?/gi;

/** Resolving one reference can complete another one. More rounds than this are no accident. */
const MAX_ROUNDS = 10;

/** Resolves character references that could hide a mention or keyword from `makeInactive`. */
function resolveCharacterReferences(markdown: string): string {
  let text = markdown;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const before = text;
    text = before.replaceAll(
      CHARACTER_REFERENCE,
      (reference, decimal?: string, hex?: string) => {
        const code =
          decimal !== undefined
            ? Number.parseInt(decimal, 10)
            : hex !== undefined
              ? Number.parseInt(hex, 16)
              : 0x40;
        const character = code < 128 ? String.fromCodePoint(code) : "";
        if (/[a-z0-9@]/i.test(character)) return character;
        // In HTML, the semicolon is optional. With it, the next character is clearly not part of it.
        return reference.endsWith(";") ? reference : `${reference};`;
      },
    );
    if (text === before) return text;
  }
  return text.replaceAll("&", "&amp;");
}

/** Disables mentions, closing keywords and skip marks in text that GitHub shows as it is. */
export function makeInactive(text: string): string {
  const withoutMentions = text
    .replaceAll(
      AT_SIGNS,
      (match, url?: string, address?: string) =>
        url?.replaceAll("@", "%40") ?? address ?? match + ZERO_WIDTH_SPACE,
    )
    .replaceAll(SKIP_MARK, (start) => start + ZERO_WIDTH_SPACE);
  return withoutMentions.replaceAll(KEYWORD, (keyword, offset: number) =>
    isBeforeReference(withoutMentions, offset + keyword.length)
      ? keyword.slice(0, 1) + ZERO_WIDTH_SPACE + keyword.slice(1)
      : keyword,
  );
}

/** Disables the same in Markdown. */
export function makeMarkdownInactive(markdown: string): string {
  return makeInactive(resolveCharacterReferences(markdown));
}
