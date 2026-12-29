export interface CreditDetail {
  readonly label: string;
  readonly value: string;
  readonly href?: string;
}

export interface CreditEntry {
  readonly title: string;
  readonly details: readonly CreditDetail[];
}

const DISPLAY_LABELS = new Set([
  "Kind",
  "Origin",
  "Author",
  "Added by",
  "Licence",
  "Credit",
  "Changes",
  "Source",
]);

/** Reverses the escaping in `scripts/assets/credits-file.ts`. */
function unescapeMarkdown(text: string): string {
  return text.replaceAll(/\\([\\`*_[\]<>&])/g, "$1");
}

function parseSourceUrl(raw: string): string | undefined {
  const candidate = raw.replace(/^<(.+)>$/, "$1").trim();
  if (!URL.canParse(candidate)) return undefined;
  const parsed = new URL(candidate);
  return parsed.protocol === "http:" || parsed.protocol === "https:"
    ? parsed.href
    : undefined;
}

function parseDetail(line: string): CreditDetail | undefined {
  const match = /^- ([^:]+): (.+)$/.exec(line);
  if (!match) return undefined;
  const [, label, rawValue] = match;
  if (!label || !rawValue || !DISPLAY_LABELS.has(label)) return undefined;
  if (label === "Source") {
    const href = parseSourceUrl(rawValue);
    return href
      ? { label, value: href, href }
      : { label, value: unescapeMarkdown(rawValue) };
  }
  return { label, value: unescapeMarkdown(rawValue) };
}

// Parses the Markdown produced by `scripts/assets/credits.ts` from each asset's `asset.json`.
function parseCredits(markdown: string): CreditEntry[] {
  const entries: CreditEntry[] = [];
  let current: { title: string; details: CreditDetail[] } | undefined;

  for (const line of markdown.replaceAll("\r\n", "\n").split("\n")) {
    if (line.startsWith("## ")) {
      current = { title: unescapeMarkdown(line.slice(3)), details: [] };
      entries.push(current);
      continue;
    }
    if (!current) continue;
    const detail = parseDetail(line);
    if (detail) current.details.push(detail);
  }
  return entries;
}

// `CREDITS.md` is built from `assets/*/asset.json` without prompts or settings, and `npm run assets:check`
// keeps it current. Globbing instead of a static import lets the build succeed even when no file exists yet.
const creditFiles = import.meta.glob<string>("/CREDITS.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

export function readCredits(): readonly CreditEntry[] {
  return parseCredits(Object.values(creditFiles)[0] ?? "");
}
